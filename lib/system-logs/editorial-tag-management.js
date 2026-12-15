import { createHmac, timingSafeEqual } from 'node:crypto';
import { normalizeEditorialTagArray, validateEditorialTagArray } from '../../shared/editorial-tags.js';

const PROJECTION = ['date', 'published', 'isArchiveLink', 'tags', 'pt.title', 'en.title'];
const TTL = 10 * 60 * 1000;
export const TAG_ACTIONS = Object.freeze(['tags-load', 'tags-dry-run', 'tags-update']);

export class TagManagementError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => { throw new TagManagementError(status, code, message); };
const invalid = () => fail(400, 'INVALID_TAG_REQUEST', 'Solicitação de tags inválida.');
const conflict = () => fail(409, 'TAG_REVISION_CONFLICT', 'O registro mudou. Carregue novamente e refaça o DRY RUN.');
const invalidToken = () => fail(409, 'TAG_DRY_RUN_REQUIRED', 'Execute um novo DRY RUN de tags.');

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validRevision(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) && Number.isFinite(Date.parse(value));
}
function tagArray(value) {
  if (!Array.isArray(value)) invalid();
  // Explicit clearing is an editorial decision. Unlike an omitted import field,
  // [] deliberately suppresses the legacy fallback.
  if (value.length === 0) return [];
  try { return validateEditorialTagArray(value); }
  catch { return fail(400, 'SYSTEM_LOG_INVALID_TAGS', 'Use somente a taxonomia editorial RQS.'); }
}
function onlyKeys(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !keys.includes(key)) ||
      keys.some(key => !Object.hasOwn(input, key))) invalid();
}
function tagState(fields) {
  if (!Object.hasOwn(fields, 'tags')) return { tags: [], tagsStatus: 'MISSING' };
  const value = fields.tags;
  if (!value || typeof value.arrayValue !== 'object' || value.arrayValue === null) {
    return { tags: [], tagsStatus: 'INVALID' };
  }
  const values = value.arrayValue.values ?? [];
  if (!Array.isArray(values)) return { tags: [], tagsStatus: 'INVALID' };
  const raw = values.map(item => item?.stringValue);
  const tags = normalizeEditorialTagArray(raw);
  // Flag noncanonical/duplicate/mixed content as requiring explicit review.
  return { tags, tagsStatus: raw.length === 0 ? 'EMPTY' :
    JSON.stringify(raw) === JSON.stringify(tags) ? 'CLASSIFIED' : 'INVALID' };
}
function projectRecord(raw, date, releaseDate) {
  if (!raw || raw.name?.split('/').pop() !== date + '-log' || !validRevision(raw.updateTime)) {
    return fail(502, 'TAG_RECORD_INVALID', 'Resposta Firestore inválida.');
  }
  const fields = raw.fields ?? {};
  if (fields.date?.stringValue !== date || fields.isArchiveLink?.booleanValue === true ||
      (Object.hasOwn(fields, 'published') && fields.published?.booleanValue !== true)) {
    return fail(409, 'TAG_RECORD_INELIGIBLE', 'O registro não é um Log publicado ou agendado elegível.');
  }
  const title = value => typeof value?.mapValue?.fields?.title?.stringValue === 'string'
    ? value.mapValue.fields.title.stringValue.trim().slice(0, 300) : '';
  const ptTitle = title(fields.pt);
  const enTitle = title(fields.en);
  if (!ptTitle && !enTitle) return fail(409, 'TAG_RECORD_INELIGIBLE', 'Log sem título editorial.');
  return { documentId: date + '-log', date, scheduleStatus: releaseDate(date),
    title: ptTitle || enTitle, revision: raw.updateTime, ...tagState(fields) };
}

export function tagManagementValidationOnly(env = process.env) {
  return env.RQS_SYSTEM_LOGS_VALIDATION_ONLY === 'true' ||
    env.VERCEL !== '1' || env.VERCEL_ENV !== 'production' ||
    (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production');
}
function requireWrite(env) {
  if (tagManagementValidationOnly(env)) fail(403, 'VALIDATION_ONLY', 'Atualização de tags bloqueada neste ambiente.');
}

// Firestore's update mask preserves every other field; its updateTime
// precondition prevents creation, overwrites after concurrent updates and replay.
export function createFirestoreTagStore({ projectId, authorize, fetchImpl = fetch, env = process.env }) {
  function url(date) {
    if (!validDate(date)) invalid();
    const address = new URL('https://firestore.googleapis.com/v1/projects/' +
      encodeURIComponent(projectId) + '/databases/(default)/documents/logs/' + date + '-log');
    for (const field of PROJECTION) address.searchParams.append('mask.fieldPaths', field);
    return address;
  }
  async function request(address, options) {
    const token = await authorize();
    const response = await fetchImpl(address, { ...options, headers: {
      Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'
    }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      if (options.method === 'PATCH') {
        if ([404, 409, 412].includes(response.status)) conflict();
        if (response.status === 400) {
          const failure = await response.json().catch(() => ({}));
          if (failure?.error?.status === 'FAILED_PRECONDITION') conflict();
        }
      }
      if (response.status === 404) fail(404, 'TAG_RECORD_NOT_FOUND', 'Log inexistente no Firestore. Não será criado.');
      fail(502, 'TAG_FIRESTORE_FAILED', 'Não foi possível confirmar a operação Firestore. Recarregue o registro.');
    }
    return response.json();
  }
  return {
    read: date => request(url(date), { method: 'GET' }),
    async patch(date, revision, tags) {
      requireWrite(env);
      if (!validRevision(revision)) invalid();
      const address = url(date);
      address.searchParams.set('updateMask.fieldPaths', 'tags');
      address.searchParams.set('currentDocument.updateTime', revision);
      return request(address, { method: 'PATCH', body: JSON.stringify({
        fields: { tags: { arrayValue: { values: tagArray(tags).map(stringValue => ({ stringValue })) } } }
      }) });
    }
  };
}

function sign(data, key) {
  return createHmac('sha256', key).update('system-log-tags:v1:' + data).digest('base64url');
}
function issueToken(claims, key) {
  const data = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return data + '.' + sign(data, key);
}
function verifyToken(token, key, nonce, now) {
  if (typeof token !== 'string' || token.length > 4096) invalidToken();
  const [data, signature, ...rest] = token.split('.');
  if (!data || !signature || rest.length) invalidToken();
  const expected = Buffer.from(sign(data, key));
  const provided = Buffer.from(signature);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) invalidToken();
  let claims;
  try { claims = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); }
  catch { invalidToken(); }
  if (claims?.nonce !== nonce || !nonce || !Number.isFinite(claims.expiresAt) ||
      claims.expiresAt <= now || !validDate(claims.date) || !validRevision(claims.revision)) invalidToken();
  return claims;
}

export function createTagManagement({ store, releaseDate, env = process.env, now = Date.now }) {
  return async (input, { key, session }) => {
    const validationOnly = tagManagementValidationOnly(env);
    if (input.action === 'tags-load') {
      onlyKeys(input, ['action', 'date']);
      if (!validDate(input.date)) invalid();
      return { record: projectRecord(await store.read(input.date), input.date, releaseDate), validationOnly };
    }
    if (input.action === 'tags-dry-run') {
      onlyKeys(input, ['action', 'date', 'revision', 'tags']);
      if (!validDate(input.date) || !validRevision(input.revision)) invalid();
      const tags = tagArray(input.tags);
      const record = projectRecord(await store.read(input.date), input.date, releaseDate);
      if (record.revision !== input.revision) conflict();
      const unchanged = ['CLASSIFIED', 'EMPTY'].includes(record.tagsStatus) &&
        JSON.stringify(record.tags) === JSON.stringify(tags);
      const claims = { date: input.date, revision: record.revision, tags,
        nonce: session.nonce, expiresAt: now() + TTL };
      return { record, tags, validationOnly, firestore: unchanged ? 'NO CHANGE' : 'WOULD UPDATE TAGS',
        dryRunToken: validationOnly || unchanged ? null : issueToken(claims, key) };
    }
    if (input.action === 'tags-update') {
      requireWrite(env);
      onlyKeys(input, ['action', 'dryRunToken']);
      const claims = verifyToken(input.dryRunToken, key, session.nonce, now());
      const tags = tagArray(claims.tags);
      const record = projectRecord(await store.read(claims.date), claims.date, releaseDate);
      if (record.revision !== claims.revision) conflict();
      const updated = projectRecord(await store.patch(claims.date, claims.revision, tags), claims.date, releaseDate);
      if (updated.revision === claims.revision ||
          !['CLASSIFIED', 'EMPTY'].includes(updated.tagsStatus) ||
          JSON.stringify(updated.tags) !== JSON.stringify(tags)) {
        fail(502, 'TAG_WRITE_UNCONFIRMED', 'Atualização não confirmada. Recarregue o Log antes de tentar novamente.');
      }
      return { record: updated, firestore: 'TAGS UPDATED', validationOnly };
    }
    invalid();
  };
}
