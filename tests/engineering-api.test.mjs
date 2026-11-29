import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import systemLogsHandler
  from '../api/admin/system-logs.js';

import {
  createEngineeringHandler
} from '../api/admin/engineering-portfolio.js';

import {
  EXPECTED_ENGINEERING_CONFIG
} from '../lib/engineering/config.js';

const TEST_KEY =
  'local-test-only-not-a-real-admin-credential';

const previousKey = process.env.RQS_ADMIN_TOKEN;

const production = Object.freeze({
  ...EXPECTED_ENGINEERING_CONFIG,
  VERCEL: '1',
  VERCEL_ENV: 'production',
  VERCEL_TARGET_ENV: 'production'
});

const origin = 'https://raquelsynths.com';

let cookie;
let csrf;

function response() {
  return {
    statusCode: 200,
    headers: {},
    payload: undefined,

    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(payload) {
      this.payload = payload;
      return this;
    }
  };
}

function request() {
  return {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
      cookie,
      'x-rqs-csrf': csrf
    },
    body: {
      action: 'diagnostics'
    }
  };
}

before(async () => {
  process.env.RQS_ADMIN_TOKEN = TEST_KEY;

  const res = response();

  await systemLogsHandler({
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin'
    },
    body: {
      action: 'login',
      credential: TEST_KEY
    }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.authenticated, true);

  cookie = String(
    res.headers['set-cookie']
  ).split(';')[0];

  csrf = res.payload.csrfToken;
});

after(() => {
  if (previousKey === undefined) {
    delete process.env.RQS_ADMIN_TOKEN;
  } else {
    process.env.RQS_ADMIN_TOKEN = previousKey;
  }
});

async function invoke(
  req,
  env = production,
  customProbe
) {
  let calls = 0;

  const res = response();

  const handler = createEngineeringHandler({
    env,
    probe: async () => {
      calls++;

      if (customProbe) {
        return customProbe();
      }

      return {
        reachable: true,
        projectId: 'rqs-engineering-portfolio',
        databaseId: '(default)',
        mode: 'READ_ONLY'
      };
    }
  });

  await handler(req, res);

  return { res, calls };
}

test('GET is rejected', async () => {
  const req = request();
  req.method = 'GET';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 405);
  assert.equal(calls, 0);
});

test('invalid content type is rejected', async () => {
  const req = request();

  req.headers['content-type'] = 'text/plain';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 415);
  assert.equal(calls, 0);
});

test('foreign origin is rejected', async () => {
  const req = request();

  req.headers.origin = 'https://example.org';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 403);
  assert.equal(calls, 0);
});

test('cross-site request is rejected', async () => {
  const req = request();

  req.headers['sec-fetch-site'] = 'cross-site';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 403);
  assert.equal(calls, 0);
});

test('missing admin session is rejected', async () => {
  const req = request();

  delete req.headers.cookie;

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 401);
  assert.equal(calls, 0);
});

test('invalid CSRF token is rejected', async () => {
  const req = request();

  req.headers['x-rqs-csrf'] = 'invalid';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 403);
  assert.equal(calls, 0);
});

test('unsupported actions never invoke Firestore', async () => {
  for (const action of [
    'create', 'update', 'delete', 'publish'
  ]) {
    const req = request();

    req.body.action = action;

    const { res, calls } = await invoke(req);

    assert.equal(res.statusCode, 400);
    assert.equal(calls, 0);
  }
});

test('client cannot override the project target', async () => {
  const req = request();

  req.body.projectId = 'raquel-synths-platform';

  const { res, calls } = await invoke(req);

  assert.equal(res.statusCode, 400);
  assert.equal(calls, 0);
});

test('preview is blocked before Firestore access', async () => {
  const { res, calls } = await invoke(
    request(),
    {
      ...production,
      VERCEL_ENV: 'preview',
      VERCEL_TARGET_ENV: 'preview'
    }
  );

  assert.equal(res.statusCode, 403);
  assert.equal(calls, 0);
});

test('missing configuration fails closed', async () => {
  const env = { ...production };

  delete env.ENGINEERING_GCP_PROJECT_ID;

  const { res, calls } = await invoke(
    request(),
    env
  );

  assert.equal(res.statusCode, 503);
  assert.equal(calls, 0);
});

test('authenticated diagnostics returns limited data', async () => {
  const { res, calls } = await invoke(request());

  assert.equal(res.statusCode, 200);
  assert.equal(calls, 1);

  assert.deepEqual(res.payload, {
    authenticated: true,
    environment: 'production',
    engineeringFirestore: {
      reachable: true,
      projectId: 'rqs-engineering-portfolio',
      databaseId: '(default)',
      mode: 'READ_ONLY'
    }
  });

  assert.equal(
    res.headers['cache-control'],
    'no-store'
  );

  assert.equal(
    res.headers['x-robots-tag'],
    'noindex, nofollow, noarchive'
  );
});

test('raw backend errors are never exposed', async () => {
  const { res } = await invoke(
    request(),
    production,
    async () => {
      throw new Error('mock-sensitive-value');
    }
  );

  assert.equal(res.statusCode, 503);

  assert.deepEqual(res.payload, {
    code: 'ENGINEERING_DIAGNOSTICS_UNAVAILABLE'
  });
});

test('unexpected database target is rejected', async () => {
  const { res } = await invoke(
    request(),
    production,
    async () => ({
      reachable: true,
      projectId: 'raquel-synths-platform',
      databaseId: '(default)',
      mode: 'READ_ONLY'
    })
  );

  assert.equal(res.statusCode, 503);
});
