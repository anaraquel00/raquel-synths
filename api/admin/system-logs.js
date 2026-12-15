import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual
} from 'node:crypto';
import { google } from 'googleapis';
import {
  sanitizeEditorialHtml,
  sanitizeSystemLogField
} from '../../lib/system-logs/editorial-html.js';
import { isPublicationEligible } from '../../shared/editorial-publication.js';
import { parseEditorialTagSection, validateEditorialTagArray } from '../../shared/editorial-tags.js';
import {
  TAG_ACTIONS, TagManagementError, createFirestoreTagStore, createTagManagement
} from '../../lib/system-logs/editorial-tag-management.js';

import {
  structuredImportEnabled,
  readStructuredGoogleDoc,
  parseStructuredSystemLogImport
} from '../../lib/editorial/system-log-import.js';

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || 'raquel-synths-platform';
const COLLECTION = 'logs';
const SESSION_COOKIE = '__Host-rqs_admin_session';
const LEGACY_SESSION_COOKIE = '__Host-rqs_sc_importer_session';
const SESSION_TTL = 20 * 60 * 1000;
const DRY_RUN_TTL = 10 * 60 * 1000;
const DRIVE_FOLDER_ID = process.env.RQS_SYSTEM_LOGS_DRIVE_FOLDER_ID || '';
const HEADERS = [
  'DATE',
  'IMAGE',

  // TYPE/CATEGORY: metadata only; TAGS: validated and persisted when supplied.
  'TYPE',
  'CATEGORY',
  'TAGS',

  'PT TITLE',
  'PT DESCRIPTION',
  'PT TECH CONTENT',
  'PT JONAH COMMENT',

  'EN TITLE',
  'EN DESCRIPTION',
  'EN TECH CONTENT',
  'EN JONAH COMMENT',

  // Metadados SEO/editoriais reconhecidos, mas não persistidos.
  'PT SEO DESCRIPTION',
  'EN SEO DESCRIPTION',
  'SLUG PT',
  'SLUG EN'
];

class SystemLogsError extends Error {
  constructor(status, code, message, details) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a)); const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}
function secret() {
  const value = process.env.RQS_ADMIN_TOKEN;
  if (!value || Buffer.byteLength(value) < 32) throw new SystemLogsError(500, 'MISSING_ADMIN_CONFIGURATION', 'A credencial administrativa não está configurada com segurança.');
  return value;
}
function origin(value) {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`).origin; } catch { return ''; }
}
function allowedOrigins() {
  const values = new Set(['https://raquelsynths.com', 'https://www.raquelsynths.com']);
  if (process.env.VERCEL_ENV === 'preview') for (const value of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) if (value) values.add(origin(value));
  if (process.env.NODE_ENV !== 'production') { values.add('http://localhost:4200'); values.add('http://127.0.0.1:4200'); }
  return values;
}
function requireOrigin(req) {
  if (!allowedOrigins().has(origin(req.headers.origin || '')) || req.headers['sec-fetch-site'] === 'cross-site') throw new SystemLogsError(403, 'ORIGIN_NOT_ALLOWED', 'A origem não está autorizada.');
}
function cookies(req) { return Object.fromEntries(String(req.headers.cookie || '').split(';').map(v => v.trim()).filter(Boolean).map(v => { const i = v.indexOf('='); return [v.slice(0, i), v.slice(i + 1)]; })); }
function signSession(payload, key) { return createHmac('sha256', key).update(`admin-session:${payload}`).digest('base64url'); }
function signedSession(value, key) {
  const payload = Buffer
    .from(JSON.stringify(value))
    .toString('base64url');

  return {
    csrfToken: value.csrfToken,
    expiresAt: value.expiresAt,
    token: `${payload}.${signSession(payload, key)}`
  };
}

function newSession(key) {
  return signedSession(
    {
      version: 1,
      csrfToken: randomBytes(32).toString('base64url'),
      expiresAt: Date.now() + SESSION_TTL,
      issuedAt: Date.now(),
      nonce: randomUUID()
    },
    key
  );
}

function renewSession(session, key) {
  return signedSession(
    {
      version: 1,
      csrfToken: session.csrfToken,
      expiresAt: Date.now() + SESSION_TTL,
      issuedAt: Date.now(),
      nonce: session.nonce
    },
    key
  );
}
function cookie(token, maxAge = SESSION_TTL) { return [`${SESSION_COOKIE}=${token}`, `Max-Age=${Math.floor(maxAge / 1000)}`, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict'].join('; '); }
function expiredCookies() { return [cookie('', 0), `${LEGACY_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`]; }
function readSession(req, key) {
  const [payload, signature, ...extra] = String(cookies(req)[SESSION_COOKIE] || '').split('.'); if (!payload || !signature || extra.length || !safeEqual(signature, signSession(payload, key))) return null;
  try { const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); return value.version === 1 && value.csrfToken && value.nonce && Number(value.issuedAt) <= Date.now() && Number(value.expiresAt) > Date.now() ? value : null; } catch { return null; }
}
function requireSession(req, key) { const session = readSession(req, key); if (!session) throw new SystemLogsError(401, 'ADMIN_SESSION_REQUIRED', 'A sessão administrativa expirou ou não existe.'); return session; }
function requireCsrf(req, session) { if (!safeEqual(req.headers['x-rqs-csrf'] || '', session.csrfToken)) throw new SystemLogsError(403, 'CSRF_VALIDATION_FAILED', 'A proteção CSRF recusou a operação.'); }
function body(req) { if (!req.body) return {}; if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { throw new SystemLogsError(400, 'INVALID_JSON', 'JSON inválido.'); } } return req.body; }

function driveAuth() {
  const raw = process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON;
  let credentials;
  if (!raw) throw new SystemLogsError(500, 'MISSING_DRIVE_CONFIGURATION', 'Credencial Drive não configurada.');
  try { credentials = JSON.parse(raw); if (credentials.private_key) credentials.private_key = credentials.private_key.replace(/\\n/g, '\n'); } catch { throw new SystemLogsError(500, 'INVALID_DRIVE_CONFIGURATION', 'Credencial Google inválida.'); }
  return new google.auth.GoogleAuth({ credentials, projectId: credentials?.project_id || PROJECT_ID, scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/documents.readonly'] });
}
function firestoreAuth() {
  const raw = process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new SystemLogsError(500, 'MISSING_FIRESTORE_CONFIGURATION', 'Credencial Firestore não configurada.');
  let credentials;
  try { credentials = JSON.parse(raw); if (credentials.private_key) credentials.private_key = credentials.private_key.replace(/\\n/g, '\n'); } catch { throw new SystemLogsError(500, 'INVALID_FIRESTORE_CONFIGURATION', 'Credencial Firestore inválida.'); }
  return new google.auth.GoogleAuth({ credentials, projectId: credentials.project_id || PROJECT_ID, scopes: ['https://www.googleapis.com/auth/datastore'] });
}
async function driveClient() { if (!DRIVE_FOLDER_ID) throw new SystemLogsError(500, 'MISSING_DRIVE_FOLDER_CONFIGURATION', 'RQS_SYSTEM_LOGS_DRIVE_FOLDER_ID não está configurada.'); return { drive: google.drive({ version: 'v3', auth: await driveAuth().getClient() }), docs: google.docs({ version: 'v1', auth: await driveAuth().getClient() }) }; }
async function listDocuments() {
  const { drive } = await driveClient(); const result = await drive.files.list({ q: `'${DRIVE_FOLDER_ID}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.document'`, fields: 'files(id,name,modifiedTime,mimeType,webViewLink)', orderBy: 'modifiedTime desc', pageSize: 100, spaces: 'drive' });
  return (result.data.files || []).map(file => ({ documentId: file.id, name: file.name, modifiedTime: file.modifiedTime, webViewLink: file.webViewLink }));
}
async function documentText(documentId, structured = false) {
  const { drive, docs } = await driveClient(); const metadata = await drive.files.get({ fileId: documentId, fields: 'id,parents,mimeType,modifiedTime' });
  if (metadata.data.mimeType !== 'application/vnd.google-apps.document' || !(metadata.data.parents || []).includes(DRIVE_FOLDER_ID)) throw new SystemLogsError(404, 'DOCUMENT_NOT_IN_SYSTEM_LOGS_FOLDER', 'Documento não pertence à pasta System Logs.');
  if (structured) {
    const modifiedTime = metadata.data.modifiedTime;

    if (!modifiedTime) {
      throw new SystemLogsError(
        409,
        'SOURCE_REVISION_UNAVAILABLE',
        'Não foi possível verificar a revisão do documento.'
      );
    }

    let document;

    try {
      document = await readStructuredGoogleDoc(
        docs,
        documentId
      );
    } catch (error) {
      if (error.message === 'DOCS_SINGLE_TAB_REQUIRED') {
        throw new SystemLogsError(
          400,
          'DOCS_SINGLE_TAB_REQUIRED',
          'Utilize um documento com uma única aba.'
        );
      }

      if (error.message === 'DOCS_INVALID_CONTENT') {
        throw new SystemLogsError(
          400,
          'DOCS_INVALID_CONTENT',
          'Estrutura do documento inválida.'
        );
      }

      throw error;
    }

    const latest = await drive.files.get({
      fileId: documentId,
      fields: 'id,parents,mimeType,modifiedTime'
    });

    if (
      latest.data.modifiedTime !== modifiedTime ||
      latest.data.mimeType !==
        'application/vnd.google-apps.document' ||
      !(latest.data.parents || []).includes(DRIVE_FOLDER_ID)
    ) {
      throw new SystemLogsError(
        409,
        'SOURCE_CHANGED_DURING_IMPORT',
        'O documento foi alterado durante a importação.'
      );
    }

    return { document, modifiedTime };
  }

  const result = await docs.documents.get({ documentId });
  return { text: (result.data.body?.content || []).map(block => (block.paragraph?.elements || []).map(element => element.textRun?.content || '').join('')).join(''), modifiedTime: metadata.data.modifiedTime || '' };
}
function isDate(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const d = new Date(`${value}T00:00:00.000Z`); return d.toISOString().slice(0, 10) === value; }
function tagInput(value, section = false) {
  try {
    return section ? parseEditorialTagSection(value) : validateEditorialTagArray(value);
  } catch {
    throw new SystemLogsError(400, 'SYSTEM_LOG_INVALID_TAGS',
      'TAGS inválidas. Use a taxonomia editorial RQS; separe por vírgula, espaço ou nova linha.');
  }
}
function parseSystemLogDocument(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u000b/g, '\n')
    .split('\n');

  const sections = Object.fromEntries(
    HEADERS.map(header => [header, ''])
  );

  const seen = new Set();
  let current = null;

  for (const line of lines) {
    const header = line.trim();

    // Separadores editoriais não fazem parte do conteúdo.
    if (header === '---') {
      continue;
    }

    if (HEADERS.includes(header)) {
      if (current) {
        sections[current] = sections[current].trim();
      }

      if (seen.has(header)) {
        throw new SystemLogsError(
          400,
          'DUPLICATE_HEADER',
          `Header duplicado: ${header}`
        );
      }

      seen.add(header);
      current = header;
      continue;
    }

    if (current) {
      sections[current] += `${line}\n`;
    } else if (line.trim()) {
      throw new SystemLogsError(
        400,
        'CONTENT_BEFORE_HEADER',
        'Conteúdo encontrado antes do primeiro header.'
      );
    }
  }

  if (current) {
    sections[current] = sections[current].trim();
  }

  const required = [
    'DATE',
    'IMAGE',
    'PT TITLE',
    'PT DESCRIPTION',
    'PT TECH CONTENT',
    'EN TITLE',
    'EN DESCRIPTION',
    'EN TECH CONTENT'
  ];

  const missing = required.filter(
    header => !sections[header]
  );

  if (missing.length || !isDate(sections.DATE)) {
    throw new SystemLogsError(
      400,
      'INVALID_DOCUMENT_FORMAT',
      'O documento não atende ao contrato de System Logs.',
      { missing }
    );
  }

  if (!/^https?:\/\//i.test(sections.IMAGE)) {
    throw new SystemLogsError(
      400,
      'INVALID_IMAGE_URL',
      'IMAGE deve ser uma URL http(s).'
    );
  }

  const ptTechContent =
    validateTechContent(sections['PT TECH CONTENT']);

  const enTechContent =
    validateTechContent(sections['EN TECH CONTENT']);

  const tags = tagInput(sections.TAGS, true);
  return {
    ...(tags === undefined ? {} : { tags }),
    date: sections.DATE,
    image: sections.IMAGE,

    pt: {
      title: sanitizeSystemLogField(sections['PT TITLE'], 'title'),
      description: sanitizeSystemLogField(
        sections['PT DESCRIPTION'],
        'description'
      ),
      techContent: ptTechContent.content,
      techContentDiagnostic: ptTechContent.diagnostic,
      jonahComment: sanitizeSystemLogField(
        sections['PT JONAH COMMENT'],
        'jonahComment'
      )
    },

    en: {
      title: sanitizeSystemLogField(sections['EN TITLE'], 'title'),
      description: sanitizeSystemLogField(
        sections['EN DESCRIPTION'],
        'description'
      ),
      techContent: enTechContent.content,
      techContentDiagnostic: enTechContent.diagnostic,
      jonahComment: sanitizeSystemLogField(
        sections['EN JONAH COMMENT'],
        'jonahComment'
      )
    }
  };
}
function validateTechContent(value) {
  return sanitizeEditorialHtml(value);
}
function techContentDiagnostic(language) {
  const validated = validateTechContent(language?.techContent);
  const declared = language?.techContentDiagnostic;

  if (validated.diagnostic.publishAllowed === 'NO') {
    return validated.diagnostic;
  }

  const source = String(language?.techContent || '')
    .replace(/\r\n?/g, '\n')
    .trim();
  const declaredChanges = Number(declared?.securityChanges);
  const declaredDetails = Array.isArray(declared?.securityChangeDetails)
    ? declared.securityChangeDetails
      .filter(detail => typeof detail === 'string')
      .slice(0, 20)
      .map(detail => detail.slice(0, 160))
    : [];

  if (
    validated.content === source &&
    declared?.sourceFormat === 'HTML' &&
    declared?.sanitization === 'PASS WITH CHANGES' &&
    declared?.editorialContent === 'PASS' &&
    declared?.renderableContent === 'PASS' &&
    declared?.publishAllowed === 'YES' &&
    Number.isInteger(declaredChanges) &&
    declaredChanges > 0
  ) {
    return {
      ...validated.diagnostic,
      sanitization: 'PASS WITH CHANGES',
      securityChanges: declaredChanges,
      securityChangeDetails: declaredDetails
    };
  }

  return validated.diagnostic;
}
function releaseDate(value) {
  return isPublicationEligible({ published: true, releaseDate: value })
    ? 'PUBLIC'
    : 'SCHEDULED';
}
function docId(value) { return `${value}-log`; }
function normalizeLanguagePayload(language) {
  return {
    title: sanitizeSystemLogField(language?.title, 'title'),
    description: sanitizeSystemLogField(
      language?.description,
      'description'
    ),
    techContent: validateTechContent(language?.techContent).content,
    jonahComment: sanitizeSystemLogField(
      language?.jonahComment,
      'jonahComment'
    )
  };
}
function normalizePayload(payload) {
  const tags = tagInput(payload?.tags);
  return {
    ...(tags === undefined ? {} : { tags }),
    date: String(payload?.date || '').trim(),
    image: String(payload?.image || '').trim(),
    pt: normalizeLanguagePayload(payload?.pt),
    en: normalizeLanguagePayload(payload?.en)
  };
}
async function verifyStructuredSource(
  payload,
  source,
  readDocument
) {
  if (
    typeof source?.documentId !== 'string' ||
    !source.documentId ||
    typeof source.modifiedTime !== 'string' ||
    !source.modifiedTime
  ) {
    throw new SystemLogsError(
      400,
      'INVALID_SOURCE',
      'Fonte editorial inválida.'
    );
  }

  const current = await readDocument(
    source.documentId,
    true
  );

  if (current.modifiedTime !== source.modifiedTime) {
    throw new SystemLogsError(
      409,
      'DRY_RUN_REQUIRED',
      'O documento foi alterado. Carregue-o novamente.'
    );
  }

  let parsed;

  try {
    parsed = parseStructuredSystemLogImport(
      current.document
    ).parsed;
  } catch {
    throw new SystemLogsError(
      409,
      'SOURCE_VALIDATION_FAILED',
      'A fonte editorial não é mais válida.'
    );
  }

  const expected = normalizePayload(parsed);

  if (JSON.stringify(expected) !== JSON.stringify(payload)) {
    throw new SystemLogsError(
      409,
      'SOURCE_PAYLOAD_MISMATCH',
      'O conteúdo diverge da fonte. Carregue-o novamente.'
    );
  }

  return parsed;
}

export function systemLogsValidationOnly(
  env = process.env
) {
  return (
    env.VERCEL_ENV === 'preview' ||
    env.RQS_SYSTEM_LOGS_VALIDATION_ONLY === 'true'
  );
}

function requireSystemLogsWriteAllowed() {
  if (systemLogsValidationOnly()) {
    throw new SystemLogsError(
      403,
      'VALIDATION_ONLY',
      'Publicação bloqueada no ambiente de homologação.'
    );
  }
}

function digest(payload) { return createHmac('sha256', secret()).update(JSON.stringify(payload)).digest('base64url'); }
function makeDryRunToken(payload, source, structured) { const data = Buffer.from(JSON.stringify({ digest: digest(payload), source, structured, expiresAt: Date.now() + DRY_RUN_TTL, nonce: randomUUID() })).toString('base64url'); return `${data}.${createHmac('sha256', secret()).update(`system-logs:${data}`).digest('base64url')}`; }
function verifyToken(token, payload, source, structured) { const [data, sig, ...extra] = String(token || '').split('.'); if (!data || !sig || extra.length || !safeEqual(sig, createHmac('sha256', secret()).update(`system-logs:${data}`).digest('base64url'))) return false; try { const value = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); return value.structured === structured && Number(value.expiresAt) > Date.now() && value.digest === digest(payload) && JSON.stringify(value.source) === JSON.stringify(source); } catch { return false; } }
function firestoreFields(payload) {
  const string = value => ({ stringValue: value });
  const map = value => ({ mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, string(item)])) } });
  const tags = tagInput(payload.tags);
  return { published: { booleanValue: true }, date: string(payload.date), image: string(payload.image),
    pt: map(payload.pt), en: map(payload.en),
    ...(tags === undefined ? {} : { tags: { arrayValue: { values: tags.map(string) } } }) };
}
function verifyLegacyTags(payload, current, source) {
  if (current.modifiedTime !== source.modifiedTime) {
    throw new SystemLogsError(409, 'DRY_RUN_REQUIRED', 'O Google Doc foi alterado. Carregue-o novamente.');
  }
  const actual = parseSystemLogDocument(current.text).tags;
  if (JSON.stringify(actual) !== JSON.stringify(payload.tags)) {
    throw new SystemLogsError(409, 'SOURCE_PAYLOAD_MISMATCH', 'As tags divergem da fonte. Carregue-a novamente.');
  }
}
async function firestoreCreate(payload) {
  requireSystemLogsWriteAllowed();
  const auth = await firestoreAuth().getClient(); const token = await auth.getAccessToken(); const url = new URL(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/${COLLECTION}`); url.searchParams.set('documentId', docId(payload.date));
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${typeof token === 'string' ? token : token.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: firestoreFields(payload) }) });
  if (response.status === 409) throw new SystemLogsError(409, 'DOCUMENT_ALREADY_EXISTS', 'O documentId já existe.', { FIRESTORE_HTTP_STATUS: 409 });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const firestoreError = body?.error || {};
    throw new SystemLogsError(502, 'FIRESTORE_CREATE_FAILED', 'O Firestore recusou a criação.', {
      FIRESTORE_HTTP_STATUS: response.status,
      FIRESTORE_ERROR_CODE: firestoreError.status || firestoreError.code || null,
      FIRESTORE_ERROR_MESSAGE: typeof firestoreError.message === 'string' ? firestoreError.message : null
    });
  }
}

export { parseSystemLogDocument, releaseDate, docId, firestoreFields, validateTechContent, secret, requireOrigin, requireSession, requireCsrf, body };
export function createSystemLogsHandler({
  readDocument = documentText,
  writeDocument = firestoreCreate,
  isStructured = structuredImportEnabled,
  tagStore = createFirestoreTagStore({
    projectId: PROJECT_ID,
    authorize: async () => {
      const auth = await firestoreAuth().getClient();
      const token = await auth.getAccessToken();
      return typeof token === 'string' ? token : token.token;
    }
  })
} = {}) {
  const manageTags = createTagManagement({ store: tagStore, releaseDate });
  return async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Vary', 'Origin, Sec-Fetch-Site'); res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (req.method !== 'POST') throw new SystemLogsError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw new SystemLogsError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.');
    requireOrigin(req); const input = body(req); const action = input.action; const key = secret();
    if (action === 'login') { if (!input.credential || !safeEqual(input.credential, key)) throw new SystemLogsError(401, 'INVALID_ADMIN_CREDENTIAL', 'Credencial inválida.'); const session = newSession(key); res.setHeader('Set-Cookie', cookie(session.token)); return res.status(200).json({ authenticated: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt }); }
    if (action === 'session') {
      const current = readSession(req, key);

      if (!current) {
        res.setHeader('Set-Cookie', expiredCookies());

        return res.status(200).json({
          authenticated: false
        });
      }

      const session = renewSession(current, key);

      res.setHeader(
        'Set-Cookie',
        cookie(session.token)
      );

      return res.status(200).json({
        authenticated: true,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt
      });
    }
    const session = requireSession(req, key); requireCsrf(req, session);
    if (TAG_ACTIONS.includes(action)) {
      return res.status(200).json(await manageTags(input, { key, session }));
    }
    if (action === 'logout') { res.setHeader('Set-Cookie', expiredCookies()); return res.status(200).json({ authenticated: false }); }
    if (action === 'list') return res.status(200).json({ documents: await listDocuments() });
    if (action === 'load') {
      const structured = isStructured();

      const source = await readDocument(
        input.documentId,
        structured
      );

      let parsed;
      let importFormats;

      if (structured) {
        try {
          const imported = parseStructuredSystemLogImport(
            source.document
          );

          parsed = imported.parsed;
          importFormats = imported.importFormats;
        } catch (error) {
          const reason = String(error.message || '')
            .split(':')[0];

          throw new SystemLogsError(
            400,
            'STRUCTURED_IMPORT_REJECTED',
            'Revise a estrutura editorial do documento.',
            {
              reason: /^[A-Z][A-Z0-9_]{1,79}$/.test(reason)
                ? reason
                : 'EDITORIAL_VALIDATION_FAILED'
            }
          );
        }
      } else {
        parsed = parseSystemLogDocument(source.text);
      }

      return res.status(200).json({
        documentId: input.documentId,
        modifiedTime: source.modifiedTime,
        ...(importFormats ? { importFormats } : {}),
        parsed
      });
    }
    if (action === 'dry-run') {
      const finalPayload = normalizePayload(input.payload);
      const source = {
        documentId: input.sourceDocumentId || '',
        modifiedTime: input.sourceModifiedTime || ''
      };

      if (!finalPayload?.date || !isDate(finalPayload.date) || !source.documentId || !source.modifiedTime) {
        throw new SystemLogsError(400, 'INVALID_PAYLOAD', 'Payload ou fonte do Drive inválida.');
      }

      const structured = isStructured();

      const verified = structured
        ? await verifyStructuredSource(
            finalPayload,
            source,
            readDocument
          )
        : input.payload;

      if (!structured && finalPayload.tags !== undefined) {
        verifyLegacyTags(finalPayload, await readDocument(source.documentId, false), source);
      }
      const ptTechContent = techContentDiagnostic(verified?.pt);
      const enTechContent = techContentDiagnostic(verified?.en);
      const checks = {
        documentId: docId(finalPayload.date),
        sourceDocument: input.sourceDocument || '',
        date: finalPayload.date,
        scheduleStatus: releaseDate(finalPayload.date),
        image: finalPayload.image ? 'FOUND' : 'MISSING',
        tags: finalPayload.tags ?? [],
        tagsStatus: finalPayload.tags?.length ? 'FOUND' : 'UNCLASSIFIED',
        pt: {
          title: finalPayload.pt?.title ? 'FOUND' : 'MISSING',
          description: finalPayload.pt?.description ? 'FOUND' : 'MISSING',
          techContent: ptTechContent,
          jonahComment: finalPayload.pt?.jonahComment ? 'FOUND' : 'EMPTY'
        },
        en: {
          title: finalPayload.en?.title ? 'FOUND' : 'MISSING',
          description: finalPayload.en?.description ? 'FOUND' : 'MISSING',
          techContent: enTechContent,
          jonahComment: finalPayload.en?.jonahComment ? 'FOUND' : 'EMPTY'
        }
      };
      const missing = [
        checks.image === 'MISSING' ? 'image' : '',
        checks.pt.title === 'MISSING' ? 'pt.title' : '',
        checks.pt.description === 'MISSING' ? 'pt.description' : '',
        checks.pt.techContent.publishAllowed === 'NO' ? 'pt.techContent' : '',
        checks.en.title === 'MISSING' ? 'en.title' : '',
        checks.en.description === 'MISSING' ? 'en.description' : '',
        checks.en.techContent.publishAllowed === 'NO' ? 'en.techContent' : ''
      ].filter(Boolean);
      const firestore = missing.length ? 'BLOCKED' : 'WOULD CREATE';

      return res.status(200).json({
        checks,
        firestore,
        validationOnly: systemLogsValidationOnly(),
        dryRunToken:
          firestore === 'WOULD CREATE' &&
          !systemLogsValidationOnly()
            ? makeDryRunToken(finalPayload, source, structured)
            : null,
        preview: {
          pt: finalPayload.pt.techContent,
          en: finalPayload.en.techContent
        },
        payload: finalPayload,
        source
      });
    }
    if (action === 'create') {
      requireSystemLogsWriteAllowed();

      const payload = input.payload;
      const source = input.source;
      const structured = isStructured();

      if (!verifyToken(
        input.dryRunToken,
        payload,
        source,
        structured
      )) {
        throw new SystemLogsError(
          409,
          'DRY_RUN_REQUIRED',
          'Execute o DRY RUN novamente.'
        );
      }

      if (structured) {
        await verifyStructuredSource(
          payload,
          source,
          readDocument
        );
      } else {
        const current = await readDocument(
          source.documentId,
          false
        );

        verifyLegacyTags(payload, current, source);
      }

      await writeDocument(payload);

      return res.status(201).json({
        documentId: docId(payload.date),
        firestore: 'CREATED'
      });
    }
    throw new SystemLogsError(400, 'INVALID_ACTION', 'Ação inválida.');
  } catch (error) { const failure = (error instanceof SystemLogsError || error instanceof TagManagementError) ? error : new SystemLogsError(500, 'INTERNAL_ERROR', 'Falha interna no módulo System Logs.'); return res.status(failure.status).json({ error: failure.code, message: failure.message, ...(failure.details || {}) }); }
}

}

export default createSystemLogsHandler();
