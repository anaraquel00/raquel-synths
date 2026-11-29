import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXPECTED_ENGINEERING_CONFIG,
  readEngineeringConfig
} from '../lib/engineering/config.js';

import {
  requireEngineeringProduction
} from '../lib/engineering/environment-guard.js';

import {
  buildEngineeringAuthOptions,
  createEngineeringAuth
} from '../lib/engineering/google-auth.js';

import {
  probeEngineeringFirestore
} from '../lib/engineering/firestore.js';

const production = Object.freeze({
  ...EXPECTED_ENGINEERING_CONFIG,
  VERCEL: '1',
  VERCEL_ENV: 'production',
  VERCEL_TARGET_ENV: 'production'
});

test('accepts dedicated engineering configuration', () => {
  const config = readEngineeringConfig(production);

  assert.equal(
    config.projectId,
    'rqs-engineering-portfolio'
  );

  assert.equal(config.databaseId, '(default)');
  assert.equal(config.writesEnabled, false);
});

test('rejects creative project as database target', () => {
  assert.throws(
    () => readEngineeringConfig({
      ...production,
      ENGINEERING_GCP_PROJECT_ID:
        'raquel-synths-platform'
    }),
    /ENGINEERING_INVALID_CONFIG/
  );
});

test('rejects every missing required configuration', () => {
  for (const name of Object.keys(
    EXPECTED_ENGINEERING_CONFIG
  )) {
    const env = { ...production };

    delete env[name];

    assert.throws(
      () => readEngineeringConfig(env),
      /ENGINEERING_INVALID_CONFIG/
    );
  }
});

test('rejects write-enabled configuration', () => {
  assert.throws(
    () => readEngineeringConfig({
      ...production,
      ENGINEERING_WRITES_ENABLED: 'true'
    }),
    /ENGINEERING_INVALID_CONFIG/
  );
});

test('accepts authorized production environment', () => {
  assert.equal(
    requireEngineeringProduction(production).projectId,
    'rqs-engineering-portfolio'
  );
});

test('rejects Preview and Development', () => {
  for (const environment of [
    'preview',
    'development'
  ]) {
    assert.throws(
      () => requireEngineeringProduction({
        ...production,
        VERCEL_ENV: environment
      }),
      /ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED/
    );
  }
});

test('rejects mismatched target environment', () => {
  assert.throws(
    () => requireEngineeringProduction({
      ...production,
      VERCEL_TARGET_ENV: 'preview'
    }),
    /ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED/
  );
});

test('rejects execution outside Vercel', () => {
  assert.throws(
    () => requireEngineeringProduction({
      ...production,
      VERCEL: '0'
    }),
    /ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED/
  );
});

test('does not fall back to creative credentials', () => {
  assert.throws(
    () => readEngineeringConfig({
      GOOGLE_CLOUD_PROJECT:
        'raquel-synths-platform',
      FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON:
        'mock-creative-credential'
    }),
    /ENGINEERING_INVALID_CONFIG/
  );
});

test('uses exact workload identity audience', () => {
  const options =
    buildEngineeringAuthOptions(production);

  assert.equal(
    options.audience,
    '//iam.googleapis.com/projects/335727712709' +
    '/locations/global/workloadIdentityPools/' +
    'vercel-engineering/providers/vercel-production'
  );

  assert.equal(
    options.token_url,
    'https://sts.googleapis.com/v1/token'
  );

  assert.deepEqual(options.scopes, [
    'https://www.googleapis.com/auth/datastore'
  ]);
});

test('uses only the dedicated service account', () => {
  const options =
    buildEngineeringAuthOptions(production);

  assert.equal(
    options.service_account_impersonation_url,
    'https://iamcredentials.googleapis.com/v1/' +
    'projects/-/serviceAccounts/' +
    'rqs-engineering-backend@' +
    'rqs-engineering-portfolio.iam.gserviceaccount.com' +
    ':generateAccessToken'
  );
});

test('OIDC supplier is lazy', async () => {
  let calls = 0;

  const options = buildEngineeringAuthOptions(
    production,
    async () => {
      calls++;
      return 'mock-oidc-token';
    }
  );

  assert.equal(calls, 0);

  assert.equal(
    await options.subject_token_supplier
      .getSubjectToken(),
    'mock-oidc-token'
  );

  assert.equal(calls, 1);
});

test('rejects missing OIDC token', async () => {
  const options = buildEngineeringAuthOptions(
    production,
    async () => ''
  );

  await assert.rejects(
    options.subject_token_supplier.getSubjectToken(),
    /ENGINEERING_OIDC_TOKEN_UNAVAILABLE/
  );
});

test('redacts sensitive supplier errors', async () => {
  const options = buildEngineeringAuthOptions(
    production,
    async () => {
      throw new Error('mock-sensitive-value');
    }
  );

  await assert.rejects(
    options.subject_token_supplier.getSubjectToken(),
    error =>
      error.message ===
      'ENGINEERING_OIDC_TOKEN_UNAVAILABLE'
  );
});

test('constructs Google auth client without network', () => {
  const client = createEngineeringAuth(production);

  assert.equal(typeof client.request, 'function');
});

test('probe requests only dedicated Firestore', async () => {
  const calls = [];

  const result = await probeEngineeringFirestore(
    production,
    () => ({
      async request(options) {
        calls.push(options);
        return {
          status: 200,
          data: {}
        };
      }
    })
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');

  assert.equal(
    calls[0].url,
    'https://firestore.googleapis.com/v1/' +
    'projects/rqs-engineering-portfolio/' +
    'databases/(default)/documents/' +
    'portfolio-projects?pageSize=1'
  );

  assert.equal(result.reachable, true);
  assert.equal(result.mode, 'READ_ONLY');
});

test('preview fails before authentication', async () => {
  let called = false;

  await assert.rejects(
    probeEngineeringFirestore({
      ...production,
      VERCEL_ENV: 'preview'
    }, () => {
      called = true;
    }),
    /ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED/
  );

  assert.equal(called, false);
});

test('Firestore failure never exposes raw errors', async () => {
  await assert.rejects(
    probeEngineeringFirestore(
      production,
      () => ({
        async request() {
          throw new Error('mock-sensitive-value');
        }
      })
    ),
    error =>
      error.message ===
      'ENGINEERING_FIRESTORE_READ_FAILED'
  );
});
