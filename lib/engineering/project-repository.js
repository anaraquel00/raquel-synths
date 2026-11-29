import {
  ENGINEERING_COLLECTIONS,
  ENGINEERING_PROJECTS,
  getEngineeringProject
} from './project-registry.js';

import {
  validateEngineeringProject
} from './project-schema.js';

import {
  createEngineeringAuth,
  buildEngineeringAuthOptions
} from './google-auth.js';

const PROJECT_ID = 'rqs-engineering-portfolio';
const DATABASE_ID = '(default)';

const COLLECTION_PATH =
  `projects/${PROJECT_ID}/databases/${DATABASE_ID}` +
  `/documents/${ENGINEERING_COLLECTIONS.projects}`;

const COLLECTION_URL =
  `https://firestore.googleapis.com/v1/${COLLECTION_PATH}`;

const MAX_PAGES = 5;

function reject(code) {
  throw new Error(code);
}

function isRecord(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (
      Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null
    )
  );
}

function decodeFields(fields, depth = 0) {
  if (
    !isRecord(fields) ||
    depth > 8 ||
    Object.keys(fields).length > 32
  ) {
    reject('ENGINEERING_INVALID_FIRESTORE_FIELDS');
  }

  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(key)) {
        reject('ENGINEERING_INVALID_FIRESTORE_FIELD_NAME');
      }

      return [
        key,
        decodeValue(value, depth)
      ];
    })
  );
}

function decodeValue(value, depth) {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 1
  ) {
    reject('ENGINEERING_INVALID_FIRESTORE_VALUE');
  }

  if (Object.hasOwn(value, 'stringValue')) {
    if (
      typeof value.stringValue !== 'string' ||
      value.stringValue.length > 4096
    ) {
      reject('ENGINEERING_INVALID_FIRESTORE_STRING');
    }

    return value.stringValue;
  }

  if (Object.hasOwn(value, 'integerValue')) {
    if (
      typeof value.integerValue !== 'string' ||
      !/^-?(0|[1-9][0-9]*)$/.test(value.integerValue)
    ) {
      reject('ENGINEERING_INVALID_FIRESTORE_INTEGER');
    }

    const number = Number(value.integerValue);

    if (!Number.isSafeInteger(number)) {
      reject('ENGINEERING_INVALID_FIRESTORE_INTEGER');
    }

    return number;
  }

  if (Object.hasOwn(value, 'nullValue')) {
    if (value.nullValue !== null) {
      reject('ENGINEERING_INVALID_FIRESTORE_NULL');
    }

    return null;
  }

  if (Object.hasOwn(value, 'mapValue')) {
    const map = value.mapValue;

    if (
      !isRecord(map) ||
      Object.keys(map).some(key => key !== 'fields')
    ) {
      reject('ENGINEERING_INVALID_FIRESTORE_MAP');
    }

    return decodeFields(
      map.fields ?? {},
      depth + 1
    );
  }

  reject('ENGINEERING_UNSUPPORTED_FIRESTORE_VALUE');
}

export function decodeEngineeringProjectDocument(document) {
  if (
    !isRecord(document) ||
    typeof document.name !== 'string' ||
    !document.name.startsWith(
      `${COLLECTION_PATH}/`
    )
  ) {
    reject('ENGINEERING_DOCUMENT_TARGET_MISMATCH');
  }

  const projectId = document.name.slice(
    COLLECTION_PATH.length + 1
  );

  const project = getEngineeringProject(projectId);

  const record = validateEngineeringProject(
    decodeFields(document.fields),
    project.id
  );

  const updateTime = document.updateTime;

  if (
    typeof updateTime !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(updateTime) ||
    !Number.isFinite(Date.parse(updateTime))
  ) {
    reject('ENGINEERING_INVALID_DOCUMENT_UPDATE_TIME');
  }

  return {
    record,
    updateTime
  };
}

export async function listEngineeringProjects(
  env = process.env,
  authFactory = createEngineeringAuth
) {
  // Preserve the production-only OIDC boundary.
  if (
    env.VERCEL !== '1' ||
    env.VERCEL_ENV !== 'production' ||
    (
      env.VERCEL_TARGET_ENV !== undefined &&
      env.VERCEL_TARGET_ENV !== 'production'
    )
  ) {
    reject('ENGINEERING_REGISTRY_ENVIRONMENT_REJECTED');
  }

  // Validate the existing OIDC configuration before
  // constructing any authenticated transport.
  try {
    buildEngineeringAuthOptions(env);
  } catch {
    reject('ENGINEERING_REGISTRY_CONFIGURATION_REJECTED');
  }

  let auth;

  try {
    auth = await authFactory(env);
  } catch {
    reject('ENGINEERING_REGISTRY_UNAVAILABLE');
  }

  const stored = new Map();
  const seenTokens = new Set();

  let pageToken = null;
  let completed = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(COLLECTION_URL);

    url.searchParams.set('pageSize', '5');

    if (pageToken) {
      url.searchParams.set(
        'pageToken',
        pageToken
      );
    }

    let response;

    try {
      response = await auth.request({
        url: url.toString(),
        method: 'GET',
        timeout: 10000,
        retry: false
      });
    } catch {
      // Never expose credentials, upstream response
      // bodies, request headers or access tokens.
      reject('ENGINEERING_REGISTRY_UNAVAILABLE');
    }

    const data = response?.data;

    if (
      !isRecord(data) ||
      Object.keys(data).some(key =>
        !['documents', 'nextPageToken'].includes(key)
      )
    ) {
      reject('ENGINEERING_INVALID_REGISTRY_RESPONSE');
    }

    const documents = Object.hasOwn(data, 'documents')
      ? data.documents
      : [];

    if (
      !Array.isArray(documents) ||
      documents.length > ENGINEERING_PROJECTS.length
    ) {
      reject('ENGINEERING_INVALID_REGISTRY_RESPONSE');
    }

    for (const document of documents) {
      const decoded =
        decodeEngineeringProjectDocument(document);

      const id = decoded.record.projectId;

      if (stored.has(id)) {
        reject('ENGINEERING_DUPLICATE_PROJECT_DOCUMENT');
      }

      stored.set(id, decoded);
    }

    const next = data.nextPageToken;

    if (next === undefined || next === '') {
      completed = true;
      break;
    }

    if (
      typeof next !== 'string' ||
      next.length > 4096 ||
      seenTokens.has(next)
    ) {
      reject('ENGINEERING_INVALID_REGISTRY_PAGINATION');
    }

    seenTokens.add(next);

    pageToken = next;
  }

  if (!completed) {
    reject('ENGINEERING_REGISTRY_PAGINATION_LIMIT');
  }

  return ENGINEERING_PROJECTS.map(project => {
    const document = stored.get(project.id);

    return {
      project,

      storageStatus:
        document ? 'STORED' : 'NOT_INITIALIZED',

      record: document?.record ?? null,

      updateTime: document?.updateTime ?? null
    };
  });
}
