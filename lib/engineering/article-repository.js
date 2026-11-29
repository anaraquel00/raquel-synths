import {
  validateEngineeringArticleDraft
} from './article-schema.js';

import {
  ENGINEERING_COLLECTIONS
} from './project-registry.js';

const DATABASE =
  'projects/rqs-engineering-portfolio/databases/(default)';

const COLLECTION =
  `${DATABASE}/documents/${ENGINEERING_COLLECTIONS.articles}`;

const COMMIT_PATH =
  `/v1/${DATABASE}/documents:commit`;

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

function exactFields(value, fields, code) {
  if (
    !isRecord(value) ||
    Reflect.ownKeys(value).length !== fields.length ||
    !fields.every(key => Object.hasOwn(value, key))
  ) {
    reject(code);
  }
}

function documentName(articleId) {
  if (
    typeof articleId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(articleId)
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_ID');
  }

  return `${COLLECTION}/${articleId}`;
}

function validateUpdateTime(value) {
  const match = typeof value === 'string'
    ? value.match(
        /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{3}|\d{6}|\d{9}))?Z$/
      )
    : null;

  if (!match) {
    reject('ENGINEERING_INVALID_ARTICLE_UPDATE_TIME');
  }

  const [, whole, fraction = ''] = match;

  const date = new Date(`${whole}Z`);

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== `${whole}.000Z` ||
    (
      fraction.length === 9 &&
      !fraction.endsWith('000')
    )
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_UPDATE_TIME');
  }

  // Preserve Firestore precision.
  // Do not round through JavaScript Date.
  return value;
}

function encodeFields(value) {
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      encodeValue(field)
    ])
  );
}

function encodeValue(value) {
  if (value === null) {
    return { nullValue: null };
  }

  if (typeof value === 'string') {
    return { stringValue: value };
  }

  if (Number.isSafeInteger(value)) {
    return { integerValue: String(value) };
  }

  if (isRecord(value)) {
    return {
      mapValue: {
        fields: encodeFields(value)
      }
    };
  }

  reject('ENGINEERING_UNSUPPORTED_ARTICLE_FIELD');
}

function decodeFields(fields, depth = 0) {
  if (
    !isRecord(fields) ||
    depth > 8 ||
    Object.keys(fields).length > 32
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_FIELDS');
  }

  return Object.fromEntries(
    Object.entries(fields).map(([key, field]) => {
      if (
        !/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) ||
        ['constructor', 'prototype'].includes(key)
      ) {
        reject('ENGINEERING_INVALID_ARTICLE_FIELD_NAME');
      }

      return [
        key,
        decodeValue(field, depth)
      ];
    })
  );
}

function decodeValue(value, depth) {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 1
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_FIELD_VALUE');
  }

  if (Object.hasOwn(value, 'stringValue')) {
    if (
      typeof value.stringValue !== 'string' ||
      value.stringValue.length > 50000
    ) {
      reject('ENGINEERING_INVALID_ARTICLE_STRING');
    }

    return value.stringValue;
  }

  if (Object.hasOwn(value, 'integerValue')) {
    if (
      typeof value.integerValue !== 'string' ||
      !/^-?(0|[1-9][0-9]*)$/.test(value.integerValue)
    ) {
      reject('ENGINEERING_INVALID_ARTICLE_INTEGER');
    }

    const number = Number(value.integerValue);

    if (!Number.isSafeInteger(number)) {
      reject('ENGINEERING_INVALID_ARTICLE_INTEGER');
    }

    return number;
  }

  if (Object.hasOwn(value, 'nullValue')) {
    if (value.nullValue !== null) {
      reject('ENGINEERING_INVALID_ARTICLE_NULL');
    }

    return null;
  }

  if (Object.hasOwn(value, 'mapValue')) {
    exactFields(
      value.mapValue,
      ['fields'],
      'ENGINEERING_INVALID_ARTICLE_MAP'
    );

    return decodeFields(
      value.mapValue.fields,
      depth + 1
    );
  }

  reject('ENGINEERING_UNSUPPORTED_ARTICLE_FIELD');
}

export function encodeArticleDocument(value) {
  const article =
    validateEngineeringArticleDraft(value);

  return {
    name: documentName(article.articleId),

    fields: encodeFields(article)
  };
}

export function decodeArticleDocument(
  document,
  expectedArticleId
) {
  if (
    !isRecord(document) ||
    document.name !== documentName(expectedArticleId)
  ) {
    reject('ENGINEERING_ARTICLE_TARGET_MISMATCH');
  }

  const record = validateEngineeringArticleDraft(
    decodeFields(document.fields),
    expectedArticleId
  );

  return {
    record,

    updateTime:
      validateUpdateTime(document.updateTime)
  };
}

export function prepareArticleCreate(value) {
  const article =
    validateEngineeringArticleDraft(value);

  if (
    article.revision !== 1 ||
    article.evidenceReference !== null
  ) {
    reject('ENGINEERING_INVALID_INITIAL_ARTICLE');
  }

  return {
    method: 'POST',
    path: COMMIT_PATH,

    body: {
      writes: [
        {
          update: encodeArticleDocument(article),

          currentDocument: {
            exists: false
          }
        }
      ]
    }
  };
}

export function prepareArticleUpdate(
  current,
  expected,
  changes
) {
  exactFields(
    current,
    ['record', 'updateTime'],
    'ENGINEERING_INVALID_CURRENT_ARTICLE'
  );

  exactFields(
    expected,
    ['revision', 'updateTime'],
    'ENGINEERING_INVALID_ARTICLE_PRECONDITION'
  );

  exactFields(
    changes,
    ['contentType', 'editorial'],
    'ENGINEERING_INVALID_ARTICLE_CHANGES'
  );

  const previous =
    validateEngineeringArticleDraft(current.record);

  const updateTime =
    validateUpdateTime(current.updateTime);

  validateUpdateTime(expected.updateTime);

  if (
    !Number.isSafeInteger(expected.revision) ||
    expected.revision !== previous.revision ||
    expected.updateTime !== updateTime
  ) {
    reject('ENGINEERING_ARTICLE_REVISION_CONFLICT');
  }

  if (
    previous.revision >= Number.MAX_SAFE_INTEGER
  ) {
    reject('ENGINEERING_ARTICLE_REVISION_LIMIT');
  }

  const record = validateEngineeringArticleDraft({
    ...previous,

    revision: previous.revision + 1,

    contentType: changes.contentType,
    editorial: changes.editorial
  });

  return {
    record,

    request: {
      method: 'POST',
      path: COMMIT_PATH,

      body: {
        writes: [
          {
            update: encodeArticleDocument(record),

            updateMask: {
              fieldPaths: [
                'revision',
                'contentType',
                'editorial'
              ]
            },

            currentDocument: {
              updateTime
            }
          }
        ]
      }
    }
  };
}

// No default fetch, Google credentials,
// OIDC client or production transport.
//
// Only a caller-injected transport is accepted.
// Gate 06C uses an in-memory transport exclusively.
export function createEngineeringArticleRepository({
  transport
} = {}) {
  if (typeof transport !== 'function') {
    reject('ENGINEERING_ARTICLE_TRANSPORT_REQUIRED');
  }

  async function read(articleId) {
    const name = documentName(articleId);

    let response;

    try {
      response = await transport({
        method: 'GET',
        path: `/v1/${name}`
      });
    } catch {
      reject('ENGINEERING_ARTICLE_READ_UNAVAILABLE');
    }

    if (response?.status === 404) {
      reject('ENGINEERING_ARTICLE_RESOURCE_NOT_FOUND');
    }

    if (response?.status !== 200) {
      reject('ENGINEERING_ARTICLE_READ_UNAVAILABLE');
    }

    return decodeArticleDocument(
      response.data,
      articleId
    );
  }

  async function commit(request, article) {
    let response;

    try {
      response = await transport(request);
    } catch {
      reject('ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN');
    }

    const status = response?.status;
    const upstreamCode = response?.data?.error?.status;

    if (
      [400, 409, 412].includes(status) &&
      [
        'ALREADY_EXISTS',
        'FAILED_PRECONDITION',
        'ABORTED'
      ].includes(upstreamCode)
    ) {
      reject('ENGINEERING_ARTICLE_WRITE_CONFLICT');
    }

    if ([400, 401, 403, 404, 429].includes(status)) {
      reject('ENGINEERING_ARTICLE_WRITE_REJECTED');
    }

    if (status !== 200) {
      reject('ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN');
    }

    const results = response.data?.writeResults;

    if (
      !Array.isArray(results) ||
      results.length !== 1
    ) {
      reject('ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN');
    }

    let updateTime;

    try {
      updateTime = validateUpdateTime(
        results[0]?.updateTime
      );
    } catch {
      reject('ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN');
    }

    return {
      record: article,
      updateTime
    };
  }

  return Object.freeze({
    read,

    async create(value) {
      const article =
        validateEngineeringArticleDraft(value);

      return commit(
        prepareArticleCreate(article),
        article
      );
    },

    async update(
      articleId,
      expected,
      changes
    ) {
      const current = await read(articleId);

      const prepared = prepareArticleUpdate(
        current,
        expected,
        changes
      );

      return commit(
        prepared.request,
        prepared.record
      );
    }
  });
}
