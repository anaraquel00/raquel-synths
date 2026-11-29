import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEngineeringProjectDraft
} from '../lib/engineering/project-registry.js';

import {
  decodeEngineeringProjectDocument,
  listEngineeringProjects
} from '../lib/engineering/project-repository.js';

const ENV = Object.freeze({
  VERCEL: '1',
  VERCEL_ENV: 'production',
  VERCEL_TARGET_ENV: 'production',

  ENGINEERING_GCP_PROJECT_ID:
    'rqs-engineering-portfolio',

  ENGINEERING_GCP_PROJECT_NUMBER:
    '335727712709',

  ENGINEERING_FIRESTORE_DATABASE_ID:
    '(default)',

  ENGINEERING_WIF_POOL_ID:
    'vercel-engineering',

  ENGINEERING_WIF_PROVIDER_ID:
    'vercel-production',

  ENGINEERING_GCP_SERVICE_ACCOUNT_EMAIL:
    'rqs-engineering-backend@rqs-engineering-portfolio.iam.gserviceaccount.com',

  ENGINEERING_WRITES_ENABLED: 'false'
});

const PREFIX =
  'projects/rqs-engineering-portfolio' +
  '/databases/(default)/documents/portfolio-projects';

const UPDATE_TIME =
  '2026-11-27T10:00:00.123456Z';

function encode(value) {
  if (value === null) {
    return { nullValue: null };
  }

  if (typeof value === 'string') {
    return { stringValue: value };
  }

  if (Number.isSafeInteger(value)) {
    return {
      integerValue: String(value)
    };
  }

  if (value && typeof value === 'object') {
    return {
      mapValue: {
        fields: encodeFields(value)
      }
    };
  }

  throw new Error('INVALID_TEST_FIXTURE');
}

function encodeFields(value) {
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      encode(field)
    ])
  );
}

function document(id = 'web-audio') {
  return {
    name: `${PREFIX}/${id}`,
    fields: encodeFields(
      createEngineeringProjectDraft(id)
    ),
    updateTime: UPDATE_TIME
  };
}

function harness(...pages) {
  const calls = [];
  let authCalls = 0;

  const authFactory = async () => {
    authCalls++;

    return {
      async request(options) {
        calls.push(options);

        if (pages.length === 0) {
          throw new Error('UNEXPECTED_REQUEST');
        }

        const next = pages.shift();

        if (next instanceof Error) {
          throw next;
        }

        return {
          data: next
        };
      }
    };
  };

  return {
    calls,
    authFactory,
    authCalls: () => authCalls
  };
}

test('decodes a valid Firestore project document', () => {
  const result =
    decodeEngineeringProjectDocument(document());

  assert.deepEqual(
    result.record,
    createEngineeringProjectDraft('web-audio')
  );

  assert.equal(
    result.updateTime,
    UPDATE_TIME
  );
});

test('rejects documents from another GCP project', () => {
  const value = document();

  value.name = value.name.replace(
    'rqs-engineering-portfolio',
    'raquel-synths-platform'
  );

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_DOCUMENT_TARGET_MISMATCH/
  );
});

test('rejects unregistered document identities', () => {
  const value = document();

  value.name = `${PREFIX}/unregistered`;

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_PROJECT_NOT_ALLOWED/
  );
});

test('rejects identity mismatch inside document fields', () => {
  const value = document();

  value.fields.projectId = {
    stringValue: 'angular-qa'
  };

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_PROJECT_ID_MISMATCH/
  );
});

test('rejects unsafe integer values', () => {
  const value = document();

  value.fields.revision = {
    integerValue: '9007199254740993'
  };

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_INVALID_FIRESTORE_INTEGER/
  );
});

test('rejects unsupported Firestore value types', () => {
  const value = document();

  value.fields.revision = {
    doubleValue: 1
  };

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_UNSUPPORTED_FIRESTORE_VALUE/
  );
});

test('rejects ambiguous Firestore value representations', () => {
  const value = document();

  value.fields.revision = {
    integerValue: '1',
    stringValue: '1'
  };

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_INVALID_FIRESTORE_VALUE/
  );
});

test('rejects unknown stored project fields', () => {
  const value = document();

  value.fields.repositoryUrl = {
    stringValue: 'https://example.com'
  };

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_INVALID_PROJECT_SCHEMA/
  );
});

test('requires Firestore updateTime metadata', () => {
  const value = document();

  delete value.updateTime;

  assert.throws(
    () => decodeEngineeringProjectDocument(value),
    /ENGINEERING_INVALID_DOCUMENT_UPDATE_TIME/
  );
});

test('empty collection returns four uninitialized projects', async () => {
  const mock = harness({});

  const result = await listEngineeringProjects(
    ENV,
    mock.authFactory
  );

  assert.equal(result.length, 4);

  for (const item of result) {
    assert.equal(
      item.storageStatus,
      'NOT_INITIALIZED'
    );

    assert.equal(item.record, null);
    assert.equal(item.updateTime, null);
  }

  assert.equal(mock.calls.length, 1);
});

test('distinguishes stored and uninitialized projects', async () => {
  const mock = harness({
    documents: [
      document('web-audio')
    ]
  });

  const result = await listEngineeringProjects(
    ENV,
    mock.authFactory
  );

  const stored = result.filter(
    item => item.storageStatus === 'STORED'
  );

  assert.equal(stored.length, 1);
  assert.equal(stored[0].project.id, 'web-audio');

  assert.equal(
    stored[0].record.projectId,
    'web-audio'
  );

  assert.equal(
    result.filter(item =>
      item.storageStatus === 'NOT_INITIALIZED'
    ).length,
    3
  );
});

test('uses only the fixed engineering GET endpoint', async () => {
  const mock = harness({});

  await listEngineeringProjects(
    ENV,
    mock.authFactory
  );

  const request = mock.calls[0];

  const url = new URL(request.url);

  assert.equal(request.method, 'GET');

  assert.equal(
    url.origin,
    'https://firestore.googleapis.com'
  );

  assert.equal(
    url.pathname,
    `/v1/${PREFIX}`
  );

  assert.equal(
    url.searchParams.get('pageSize'),
    '5'
  );

  assert.equal(request.timeout, 10000);
  assert.equal(request.retry, false);

  assert.equal(
    Object.hasOwn(request, 'data'),
    false
  );
});

test('preserves canonical registry ordering across pages', async () => {
  const mock = harness(
    {
      documents: [
        document('web-audio')
      ],
      nextPageToken: 'page-2'
    },
    {
      documents: [
        document('ai-evaluation')
      ]
    }
  );

  const result = await listEngineeringProjects(
    ENV,
    mock.authFactory
  );

  assert.deepEqual(
    result.map(item => item.project.id),
    [
      'ai-evaluation',
      'angular-qa',
      'web-audio',
      'case-studies'
    ]
  );

  assert.equal(
    new URL(mock.calls[1].url)
      .searchParams.get('pageToken'),
    'page-2'
  );

  assert.equal(mock.authCalls(), 1);
});

test('rejects duplicate documents across pages', async () => {
  const mock = harness(
    {
      documents: [document()],
      nextPageToken: 'page-2'
    },
    {
      documents: [document()]
    }
  );

  await assert.rejects(
    () => listEngineeringProjects(
      ENV,
      mock.authFactory
    ),
    /ENGINEERING_DUPLICATE_PROJECT_DOCUMENT/
  );
});

test('rejects repeated pagination tokens', async () => {
  const mock = harness(
    { nextPageToken: 'repeat' },
    { nextPageToken: 'repeat' }
  );

  await assert.rejects(
    () => listEngineeringProjects(
      ENV,
      mock.authFactory
    ),
    /ENGINEERING_INVALID_REGISTRY_PAGINATION/
  );
});

test('enforces bounded pagination', async () => {
  const mock = harness(
    ...Array.from(
      { length: 5 },
      (_, index) => ({
        nextPageToken: `page-${index + 2}`
      })
    )
  );

  await assert.rejects(
    () => listEngineeringProjects(
      ENV,
      mock.authFactory
    ),
    /ENGINEERING_REGISTRY_PAGINATION_LIMIT/
  );

  assert.equal(mock.calls.length, 5);
});

test('rejects malformed collection responses', async () => {
  const mock = harness({
    documents: null
  });

  await assert.rejects(
    () => listEngineeringProjects(
      ENV,
      mock.authFactory
    ),
    /ENGINEERING_INVALID_REGISTRY_RESPONSE/
  );
});

test('redacts upstream errors instead of reporting an empty database', async () => {
  const mock = harness(
    new Error('PRIVATE_UPSTREAM_TEST_DETAIL')
  );

  await assert.rejects(
    () => listEngineeringProjects(
      ENV,
      mock.authFactory
    ),
    error =>
      error.message ===
      'ENGINEERING_REGISTRY_UNAVAILABLE'
  );
});

test('preview cannot construct authenticated transport', async () => {
  const mock = harness({});

  await assert.rejects(
    () => listEngineeringProjects({
      ...ENV,
      VERCEL_ENV: 'preview'
    }, mock.authFactory),
    /ENGINEERING_REGISTRY_ENVIRONMENT_REJECTED/
  );

  assert.equal(mock.authCalls(), 0);
  assert.equal(mock.calls.length, 0);
});

test('rejects configuration targeting the creative database', async () => {
  const mock = harness({});

  await assert.rejects(
    () => listEngineeringProjects({
      ...ENV,
      ENGINEERING_GCP_PROJECT_ID:
        'raquel-synths-platform'
    }, mock.authFactory),
    /ENGINEERING_REGISTRY_CONFIGURATION_REJECTED/
  );

  assert.equal(mock.authCalls(), 0);
  assert.equal(mock.calls.length, 0);
});

test('rejects configuration attempting to enable writes', async () => {
  const mock = harness({});

  await assert.rejects(
    () => listEngineeringProjects({
      ...ENV,
      ENGINEERING_WRITES_ENABLED: 'true'
    }, mock.authFactory),
    /ENGINEERING_REGISTRY_CONFIGURATION_REJECTED/
  );

  assert.equal(mock.authCalls(), 0);
  assert.equal(mock.calls.length, 0);
});
