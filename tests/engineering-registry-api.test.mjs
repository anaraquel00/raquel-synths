import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  createEngineeringHandler
} from '../api/admin/engineering-portfolio.js';

import systemLogsHandler
  from '../api/admin/system-logs.js';

import {
  ENGINEERING_PROJECTS
} from '../lib/engineering/project-registry.js';

const TEST_KEY =
  'engineering-registry-local-test-key-only';

const previousKey = process.env.RQS_ADMIN_TOKEN;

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

async function call(handler, input, options = {}) {
  const res = response();

  await handler({
    method: options.method ?? 'POST',

    headers: {
      origin:
        options.origin ?? 'https://raquelsynths.com',

      'content-type':
        options.contentType ?? 'application/json',

      'sec-fetch-site':
        options.fetchSite ?? 'same-origin',

      ...(options.authenticated === false
        ? {}
        : {
            cookie,
            'x-rqs-csrf': options.csrf ?? csrf
          })
    },

    body: input
  }, res);

  return res;
}

before(async () => {
  process.env.RQS_ADMIN_TOKEN = TEST_KEY;

  const login = await call(
    systemLogsHandler,
    {
      action: 'login',
      credential: TEST_KEY
    },
    {
      authenticated: false
    }
  );

  assert.equal(login.statusCode, 200);

  cookie = String(
    login.headers['set-cookie']
  ).split(';')[0];

  csrf = login.payload.csrfToken;

  assert.ok(cookie);
  assert.ok(csrf);
});

after(() => {
  if (previousKey === undefined) {
    delete process.env.RQS_ADMIN_TOKEN;
  } else {
    process.env.RQS_ADMIN_TOKEN = previousKey;
  }
});

function fixture() {
  return ENGINEERING_PROJECTS.map(project => ({
    project,
    storageStatus: 'NOT_INITIALIZED',
    record: null,
    updateTime: null
  }));
}

function harness(env = ENV, fail = false) {
  let reads = 0;
  let probes = 0;

  const handler = createEngineeringHandler({
    env,

    probe: async () => {
      probes++;
      throw new Error('UNEXPECTED_DIAGNOSTIC');
    },

    listProjects: async () => {
      reads++;

      if (fail) {
        throw new Error('PRIVATE_UPSTREAM_TEST_DETAIL');
      }

      return fixture();
    }
  });

  return {
    handler,
    reads: () => reads,
    probes: () => probes
  };
}

test('registry returns exactly the four authorized projects', async () => {
  const mock = harness();

  const res = await call(mock.handler, {
    action: 'registry'
  });

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.payload.source,
    'STATIC_REGISTRY'
  );

  assert.equal(
    res.payload.persistence,
    'NOT_QUERIED'
  );

  assert.deepEqual(
    res.payload.projects,
    ENGINEERING_PROJECTS
  );

  assert.equal(res.payload.writesEnabled, false);
  assert.equal(mock.reads(), 0);
  assert.equal(mock.probes(), 0);
});

test('static registry works without OIDC configuration', async () => {
  const mock = harness({});

  const res = await call(mock.handler, {
    action: 'registry'
  });

  assert.equal(res.statusCode, 200);
  assert.equal(mock.reads(), 0);
});

test('static registry is available in authenticated preview', async () => {
  const mock = harness({
    VERCEL: '1',
    VERCEL_ENV: 'preview'
  });

  const res = await call(mock.handler, {
    action: 'registry'
  });

  assert.equal(res.statusCode, 200);
  assert.equal(mock.reads(), 0);
});

test('production list-projects returns repository results', async () => {
  const mock = harness();

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 200);

  assert.equal(res.payload.source, 'FIRESTORE');
  assert.equal(res.payload.persistence, 'QUERIED');

  assert.equal(
    res.payload.projectId,
    'rqs-engineering-portfolio'
  );

  assert.equal(res.payload.databaseId, '(default)');
  assert.equal(res.payload.writesEnabled, false);

  assert.deepEqual(
    res.payload.projects,
    fixture()
  );

  assert.equal(mock.reads(), 1);
  assert.equal(mock.probes(), 0);
});

test('preview cannot query the engineering database', async () => {
  const mock = harness({
    ...ENV,
    VERCEL_ENV: 'preview'
  });

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 403);

  assert.equal(
    res.payload.error,
    'ENGINEERING_REGISTRY_ENVIRONMENT_REJECTED'
  );

  assert.equal(mock.reads(), 0);
});

test('local environment cannot query the remote database', async () => {
  const mock = harness({});

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 403);
  assert.equal(mock.reads(), 0);
});

test('rejects a custom target environment', async () => {
  const mock = harness({
    ...ENV,
    VERCEL_TARGET_ENV: 'staging'
  });

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 403);
  assert.equal(mock.reads(), 0);
});

test('rejects creative database configuration', async () => {
  const mock = harness({
    ...ENV,

    ENGINEERING_GCP_PROJECT_ID:
      'raquel-synths-platform'
  });

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 503);
  assert.equal(mock.reads(), 0);
});

test('rejects enabled write configuration', async () => {
  const mock = harness({
    ...ENV,
    ENGINEERING_WRITES_ENABLED: 'true'
  });

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 503);
  assert.equal(mock.reads(), 0);
});

test('both actions require an administrative session', async () => {
  const mock = harness();

  for (const action of [
    'registry',
    'list-projects'
  ]) {
    const res = await call(
      mock.handler,
      { action },
      { authenticated: false }
    );

    assert.equal(res.statusCode, 401);
  }

  assert.equal(mock.reads(), 0);
});

test('both actions require a valid CSRF token', async () => {
  const mock = harness();

  for (const action of [
    'registry',
    'list-projects'
  ]) {
    const res = await call(
      mock.handler,
      { action },
      { csrf: 'invalid-csrf' }
    );

    assert.equal(res.statusCode, 403);
  }

  assert.equal(mock.reads(), 0);
});

test('rejects unauthorized and cross-site origins', async () => {
  const mock = harness();

  for (const options of [
    {
      origin: 'https://example.com'
    },
    {
      fetchSite: 'cross-site'
    }
  ]) {
    const res = await call(
      mock.handler,
      { action: 'registry' },
      options
    );

    assert.equal(res.statusCode, 403);
  }

  assert.equal(mock.reads(), 0);
});

test('requires POST and JSON content type', async () => {
  const mock = harness();

  const get = await call(
    mock.handler,
    { action: 'registry' },
    { method: 'GET' }
  );

  assert.equal(get.statusCode, 405);

  const text = await call(
    mock.handler,
    { action: 'registry' },
    { contentType: 'text/plain' }
  );

  assert.equal(text.statusCode, 415);
  assert.equal(mock.reads(), 0);
});

test('rejects unexpected request parameters', async () => {
  const mock = harness();

  for (const action of [
    'registry',
    'list-projects'
  ]) {
    const res = await call(mock.handler, {
      action,
      projectId: 'raquel-synths-platform'
    });

    assert.equal(res.statusCode, 400);
  }

  assert.equal(mock.reads(), 0);
});

test('does not expose upstream errors or report false empty data', async () => {
  const mock = harness(ENV, true);

  const res = await call(mock.handler, {
    action: 'list-projects'
  });

  assert.equal(res.statusCode, 503);

  assert.deepEqual(res.payload, {
    error: 'ENGINEERING_REGISTRY_UNAVAILABLE'
  });

  assert.equal(mock.reads(), 1);

  assert.doesNotMatch(
    JSON.stringify(res.payload),
    /PRIVATE_UPSTREAM_TEST_DETAIL/
  );
});

test('administrative responses are not cached or indexed', async () => {
  const mock = harness();

  const res = await call(mock.handler, {
    action: 'registry'
  });

  assert.equal(
    res.headers['cache-control'],
    'no-store'
  );

  assert.match(
    res.headers['x-robots-tag'],
    /noindex/
  );

  assert.equal(
    res.headers['x-content-type-options'],
    'nosniff'
  );
});

test('registry API does not accept mutation actions', async () => {
  const mock = harness();

  for (const action of [
    'create-project',
    'update-project',
    'delete-project',
    'publish-project'
  ]) {
    const res = await call(mock.handler, {
      action
    });

    assert.ok(res.statusCode >= 400);
  }

  assert.equal(mock.reads(), 0);
  assert.equal(mock.probes(), 0);
});

function evidenceFixture(overrides = {}) {
  return {
    projectId: 'web-audio',
    repositoryId: 1473390654,

    repositoryFullName:
      'anaraquel00/web-audio-playground',

    commitSha: 'a'.repeat(40),

    licenseMatches: true,

    releaseStatus: 'LATEST_RELEASE_NOT_FOUND',

    release: null,

    evidenceCandidate: {
      repositoryFullName:
        'anaraquel00/web-audio-playground',

      commitSha: 'a'.repeat(40),

      releaseTag: null,

      verifiedAt: '2026-11-27T10:00:00.000Z'
    },

    ...overrides
  };
}

function evidenceHarness({
  env = {},
  observation = evidenceFixture(),
  failure = null
} = {}) {
  const observed = [];

  let databaseCalls = 0;

  const handler = createEngineeringHandler({
    env,

    probe: async () => {
      databaseCalls++;
      throw new Error('UNEXPECTED_DATABASE_PROBE');
    },

    listProjects: async () => {
      databaseCalls++;
      throw new Error('UNEXPECTED_DATABASE_READ');
    },

    observeEvidence: async projectId => {
      observed.push(projectId);

      if (failure) throw failure;

      return observation;
    }
  });

  return {
    handler,
    observed,
    databaseCalls: () => databaseCalls
  };
}

const evidenceRequest = {
  action: 'observe-evidence',
  projectId: 'web-audio'
};

test('evidence action returns an observation without OIDC', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.source, 'GITHUB_PUBLIC_API');
  assert.equal(res.payload.persistence, 'NOT_WRITTEN');
  assert.equal(res.payload.publication, 'UNCHANGED');
  assert.equal(res.payload.writesEnabled, false);

  assert.deepEqual(
    res.payload.observation,
    evidenceFixture()
  );

  assert.deepEqual(mock.observed, ['web-audio']);
  assert.equal(mock.databaseCalls(), 0);
});

test('evidence observation is permitted in preview', async () => {
  const mock = evidenceHarness({
    env: {
      VERCEL: '1',
      VERCEL_ENV: 'preview'
    }
  });

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 200);
  assert.equal(mock.databaseCalls(), 0);
});

test('evidence action requires administrative authentication', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    evidenceRequest,
    { authenticated: false }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(mock.observed.length, 0);
});

test('evidence action requires valid CSRF', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    evidenceRequest,
    { csrf: 'invalid' }
  );

  assert.equal(res.statusCode, 403);
  assert.equal(mock.observed.length, 0);
});

test('evidence action rejects cross-site requests', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    evidenceRequest,
    { fetchSite: 'cross-site' }
  );

  assert.equal(res.statusCode, 403);
  assert.equal(mock.observed.length, 0);
});

test('evidence action rejects arbitrary repository identifiers', async () => {
  const mock = evidenceHarness();

  for (const projectId of [
    'rqs-studio',
    'raquel-synths',
    '../external',
    'https://example.com/'
  ]) {
    const res = await call(
      mock.handler,
      {
        action: 'observe-evidence',
        projectId
      }
    );

    assert.equal(res.statusCode, 400);
  }

  assert.equal(mock.observed.length, 0);
});

test('evidence action rejects caller supplied URLs and tokens', async () => {
  const mock = evidenceHarness();

  for (const extra of [
    { url: 'https://example.com/' },
    { repository: 'another-owner/project' },
    { token: 'mock-token' }
  ]) {
    const res = await call(
      mock.handler,
      { ...evidenceRequest, ...extra }
    );

    assert.equal(res.statusCode, 400);
  }

  assert.equal(mock.observed.length, 0);
});

test('evidence action rejects a changed numeric repository identity', async () => {
  const mock = evidenceHarness({
    observation: evidenceFixture({
      repositoryId: 999999
    })
  });

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 409);

  assert.equal(
    res.payload.error,
    'ENGINEERING_GITHUB_REPOSITORY_MISMATCH'
  );
});

test('license mismatch remains an observation without approval', async () => {
  const mock = evidenceHarness({
    observation: evidenceFixture({
      licenseMatches: false,
      evidenceCandidate: null
    })
  });

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.observation.licenseMatches, false);
  assert.equal(res.payload.observation.evidenceCandidate, null);
  assert.equal(res.payload.publication, 'UNCHANGED');
});

test('rate limiting returns HTTP 429', async () => {
  const mock = evidenceHarness({
    failure: new Error(
      'ENGINEERING_GITHUB_RATE_LIMITED'
    )
  });

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 429);
  assert.equal(mock.observed.length, 1);
  assert.equal(mock.databaseCalls(), 0);
});

test('unexpected GitHub errors are redacted', async () => {
  const mock = evidenceHarness({
    failure: new Error(
      'PRIVATE_UPSTREAM_TEST_DETAIL'
    )
  });

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(res.statusCode, 502);

  assert.deepEqual(res.payload, {
    error: 'ENGINEERING_EVIDENCE_VERIFICATION_FAILED'
  });
});

test('evidence responses are not cached or indexed', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    evidenceRequest
  );

  assert.equal(
    res.headers['cache-control'],
    'no-store'
  );

  assert.match(
    res.headers['x-robots-tag'],
    /noindex/
  );
});

test('observation never enables evidence persistence actions', async () => {
  const mock = evidenceHarness();

  for (const action of [
    'save-evidence',
    'approve-evidence',
    'publish-evidence'
  ]) {
    const res = await call(
      mock.handler,
      { action, projectId: 'web-audio' }
    );

    assert.ok(res.statusCode >= 400);
  }

  assert.equal(mock.observed.length, 0);
  assert.equal(mock.databaseCalls(), 0);
});

test('numeric repository identities match the approved inventory', () => {
  assert.deepEqual(
    ENGINEERING_PROJECTS.map(
      project => project.repositoryId
    ),
    [
      1473390489,
      1473390576,
      1473390654,
      1473390771
    ]
  );
});

const articleRequest = {
  action: 'new-article-draft',
  projectId: 'web-audio',
  contentType: 'technical-article'
};

async function createTransientArticle(mock) {
  const res = await call(
    mock.handler,
    articleRequest
  );

  assert.equal(res.statusCode, 200);

  return res.payload.article;
}

test('creates a transient article draft', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    articleRequest
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.source, 'LOCAL_DRAFT');
  assert.equal(res.payload.persistence, 'NOT_WRITTEN');
  assert.equal(res.payload.publication, 'UNCHANGED');
  assert.equal(res.payload.writesEnabled, false);

  const article = res.payload.article;

  assert.equal(article.projectId, 'web-audio');
  assert.equal(article.revision, 1);
  assert.equal(article.status, 'draft');
  assert.equal(article.evidenceReference, null);

  assert.match(
    article.articleId,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
  );

  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
});

test('generates a unique identity for each transient article', async () => {
  const mock = evidenceHarness();

  const first = await createTransientArticle(mock);
  const second = await createTransientArticle(mock);

  assert.notEqual(
    first.articleId,
    second.articleId
  );
});

test('rejects article creation for unauthorized projects', async () => {
  const mock = evidenceHarness();

  const res = await call(mock.handler, {
    ...articleRequest,
    projectId: 'rqs-daw-frontend'
  });

  assert.equal(res.statusCode, 400);

  assert.equal(
    res.payload.error,
    'ENGINEERING_PROJECT_NOT_ALLOWED'
  );
});

test('rejects invalid article types', async () => {
  const mock = evidenceHarness();

  const res = await call(mock.handler, {
    ...articleRequest,
    contentType: 'unknown'
  });

  assert.equal(res.statusCode, 400);
});

test('renders bilingual Markdown using the actual editorial engine', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.editorial.pt.markdown =
    '## Arquitetura\n\n**Web Audio**';

  article.editorial.en.markdown =
    '## Architecture\n\n**Browser audio**';

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.payload.source,
    'EDITORIAL_PREVIEW'
  );

  const preview = res.payload.preview;

  assert.equal(
    preview.articleId,
    article.articleId
  );

  assert.equal(preview.revision, 1);

  assert.equal(
    preview.languages.pt.status,
    'RENDERED'
  );

  assert.equal(
    preview.languages.en.status,
    'RENDERED'
  );

  assert.match(
    preview.languages.pt.html,
    /<strong>Web Audio<\/strong>/
  );

  assert.match(
    preview.sourceDigest,
    /^[a-f0-9]{64}$/
  );

  assert.equal(res.payload.persistence, 'NOT_WRITTEN');
  assert.equal(res.payload.publication, 'UNCHANGED');

  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
});

test('allows preview of an empty draft', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.payload.preview.languages.pt.status,
    'EMPTY'
  );

  assert.equal(
    res.payload.preview.languages.en.status,
    'EMPTY'
  );
});

test('reports editorial rendering rejection without publishing', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.editorial.pt.markdown =
    '![Image](https://example.com/image.png)';

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.payload.preview.languages.pt.status,
    'REJECTED'
  );

  assert.equal(
    res.payload.preview.languages.pt.html,
    null
  );

  assert.equal(res.payload.publication, 'UNCHANGED');
});

test('rejects approval through the preview action', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.status = 'approved';

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 400);

  assert.equal(
    res.payload.error,
    'ENGINEERING_ARTICLE_SCHEMA_REJECTED'
  );
});

test('rejects client supplied HTML in article drafts', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.editorial.pt.html =
    '<script>alert(1)</script>';

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 400);
});

test('rejects oversized article content', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.editorial.pt.markdown =
    'a'.repeat(50001);

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 400);
});

test('enforces the article request byte limit', async () => {
  const mock = evidenceHarness();

  const article =
    await createTransientArticle(mock);

  article.editorial.pt.markdown =
    'a'.repeat(800000);

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 413);

  assert.equal(
    res.payload.error,
    'ENGINEERING_ARTICLE_REQUEST_TOO_LARGE'
  );
});

test('article actions require an administrative session', async () => {
  const mock = evidenceHarness();

  for (const input of [
    articleRequest,
    {
      action: 'preview-article',
      article: {}
    }
  ]) {
    const res = await call(
      mock.handler,
      input,
      { authenticated: false }
    );

    assert.equal(res.statusCode, 401);
  }

  assert.equal(mock.databaseCalls(), 0);
});

test('article actions require valid CSRF', async () => {
  const mock = evidenceHarness();

  for (const input of [
    articleRequest,
    {
      action: 'preview-article',
      article: {}
    }
  ]) {
    const res = await call(
      mock.handler,
      input,
      { csrf: 'invalid' }
    );

    assert.equal(res.statusCode, 403);
  }
});

test('article actions reject cross-site requests', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    articleRequest,
    { fetchSite: 'cross-site' }
  );

  assert.equal(res.statusCode, 403);
});

test('article actions reject unexpected request parameters', async () => {
  const mock = evidenceHarness();

  for (const extra of [
    { databaseId: 'external' },
    { project: 'raquel-synths-platform' },
    { persist: true },
    { publish: true }
  ]) {
    const res = await call(mock.handler, {
      ...articleRequest,
      ...extra
    });

    assert.equal(res.statusCode, 400);
  }
});

test('article preview works without OIDC configuration', async () => {
  const mock = evidenceHarness({
    env: {}
  });

  const article =
    await createTransientArticle(mock);

  const res = await call(mock.handler, {
    action: 'preview-article',
    article
  });

  assert.equal(res.statusCode, 200);
  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
});

test('article responses are not cached or indexed', async () => {
  const mock = evidenceHarness();

  const res = await call(
    mock.handler,
    articleRequest
  );

  assert.equal(
    res.headers['cache-control'],
    'no-store'
  );

  assert.match(
    res.headers['x-robots-tag'],
    /noindex/
  );
});

test('article persistence and publication remain unavailable', async () => {
  const mock = evidenceHarness();

  for (const action of [
    'save-article',
    'create-article',
    'update-article',
    'delete-article',
    'approve-article',
    'publish-article'
  ]) {
    const res = await call(mock.handler, {
      action
    });

    assert.ok(res.statusCode >= 400);
  }

  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
});



test('content review blocks incomplete drafts and never grants approval', async () => {
  const mock = evidenceHarness();
  const article = await createTransientArticle(mock);
  const preview = (await call(mock.handler, { action: 'preview-article', article })).payload.preview;
  const res = await call(mock.handler, { action: 'review-article', article, sourceDigest: preview.sourceDigest, previewVersion: preview.previewVersion });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.review.status, 'BLOCKED');
  assert.ok(res.payload.review.issues.includes('EVIDENCE_REFERENCE_MISSING'));
  assert.equal(res.payload.review.approval, 'NOT_GRANTED');
  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
});

test('content review is bound to exact source and preview version', async () => {
  const mock = evidenceHarness();
  const article = await createTransientArticle(mock);
  const preview = (await call(mock.handler, { action: 'preview-article', article })).payload.preview;
  article.editorial.pt.markdown = 'Changed';
  for (const input of [
    { sourceDigest: preview.sourceDigest, previewVersion: preview.previewVersion },
    { sourceDigest: preview.sourceDigest, previewVersion: 99 }
  ]) {
    const res = await call(mock.handler, { action: 'review-article', article, ...input });
    assert.equal(res.statusCode, 409);
  }
});

test('complete content review only permits manual review, not approval', async () => {
  const mock = evidenceHarness();
  const article = await createTransientArticle(mock);
  for (const lang of ['pt','en']) article.editorial[lang] = { title: 'Technical note', summary: 'Summary', markdown: '## Technical note\n\nContent.' };
  article.evidenceReference = { commitSha: 'a'.repeat(40), releaseTag: null };
  const preview = (await call(mock.handler, { action: 'preview-article', article })).payload.preview;
  const input = { action: 'review-article', article, sourceDigest: preview.sourceDigest, previewVersion: preview.previewVersion };
  const res = await call(mock.handler, input);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.review.status, 'READY_FOR_MANUAL_REVIEW');
  assert.deepEqual(res.payload.review.issues, []);
  assert.equal(res.payload.review.evidenceVerification, 'NOT_PERFORMED');
  assert.equal(res.payload.review.approval, 'NOT_GRANTED');
  assert.equal(res.payload.writesEnabled, false);
  assert.equal(mock.databaseCalls(), 0);
  assert.equal(mock.observed.length, 0);
  assert.equal((await call(mock.handler, input, { authenticated: false })).statusCode, 401);
  assert.equal((await call(mock.handler, input, { csrf: 'invalid' })).statusCode, 403);
  assert.equal((await call(mock.handler, { ...input, approve: true })).statusCode, 400);
});



test('prepares only local publication packages from a complete exact draft', async () => {
  const mock=evidenceHarness(); const article=await createTransientArticle(mock);
  for (const lang of ['pt','en']) article.editorial[lang]={title:'Technical note',summary:'Summary',markdown:'## Note\n\nTechnical content.'};
  article.evidenceReference={commitSha:'a'.repeat(40),releaseTag:null};
  const preview=(await call(mock.handler,{action:'preview-article',article})).payload.preview;
  const input={action:'prepare-publication',article,sourceDigest:preview.sourceDigest,previewVersion:preview.previewVersion,target:'linkedin-post',language:'en'};
  for (const target of ['linkedin-post','linkedin-article','aws-builder-center']) {
    const res=await call(mock.handler,{...input,target}); assert.equal(res.statusCode,200);
    const p=res.payload.publicationPackage; assert.equal(p.target,target);assert.equal(p.state,'PREPARED_LOCAL');assert.equal(p.approval,'NOT_GRANTED');assert.equal(p.publication,'NOT_PERFORMED');assert.equal(p.evidenceVerification,'NOT_PERFORMED');assert.match(p.textDigest,/^[a-f0-9]{64}$/);assert.match(p.text,/github\.com\/anaraquel00\/web-audio-playground\/commit\//);
  }
  assert.equal((await call(mock.handler,input,{authenticated:false})).statusCode,401);
  assert.equal((await call(mock.handler,input,{csrf:'invalid'})).statusCode,403);
  assert.equal((await call(mock.handler,{...input,target:'arbitrary'})).statusCode,400);
  assert.equal((await call(mock.handler,{...input,sourceDigest:'b'.repeat(64)})).statusCode,409);
  assert.equal((await call(mock.handler,{...input,approve:true})).statusCode,400);
  article.editorial.en.markdown='';
  const incomplete=(await call(mock.handler,{action:'preview-article',article})).payload.preview;
  assert.equal((await call(mock.handler,{...input,sourceDigest:incomplete.sourceDigest})).statusCode,409);
  assert.equal(mock.databaseCalls(),0);assert.equal(mock.observed.length,0);
});

// Gate 09C: use the existing real authentication controls, and only injected local storage.
test('workflow capability is authenticated, explicit, and never available on Vercel', async () => {
  let calls = 0;
  const workflow = { list: async () => { calls++; return []; } };
  const local = createEngineeringHandler({ env: {}, workflow });
  const remote = createEngineeringHandler({ env: ENV, workflow });
  const absent = createEngineeringHandler({ env: {} });
  for (const handler of [remote, absent]) {
    const status = await call(handler,{action:'workflow-status'});
    assert.equal(status.statusCode,200);
    assert.equal(status.payload.localSimulationEnabled,false);
    assert.equal(status.payload.remoteWritesEnabled,false);
    assert.equal((await call(handler,{action:'list-articles',projectId:'web-audio'})).statusCode,403);
  }
  assert.equal((await call(local,{action:'workflow-status'},{authenticated:false})).statusCode,401);
  assert.equal((await call(local,{action:'workflow-status'},{csrf:'invalid'})).statusCode,403);
  assert.equal((await call(local,{action:'workflow-status'})).payload.localSimulationEnabled,true);
  assert.equal((await call(local,{action:'read-article',articleId:{}})).statusCode,400);
  assert.equal((await call(local,{action:'list-articles',projectId:'web-audio'})).statusCode,200);
  assert.equal(calls,1);
});

// Complete integration through the real authenticated API factories, in memory only.
test('local simulation supports saved revision, approval, preparation, projection and rollback across handlers', async()=>{
  const {createLocalEngineeringWorkflow,createMemoryEngineeringStore}=await import('../lib/engineering/local-workflow.js');
  const {createPublicPortfolioHandler}=await import('../api/engineering-portfolio.js');
  const {createEngineeringArticleDraft}=await import('../lib/engineering/article-schema.js');
  const project=ENGINEERING_PROJECTS.find(p=>p.id==='web-audio');
  const sha='a'.repeat(40);
  const workflow=createLocalEngineeringWorkflow({store:createMemoryEngineeringStore(),observeEvidence:async()=>({projectId:project.id,repositoryId:project.repositoryId,repositoryFullName:project.repositoryFullName,archived:false,licenseMatches:true,verifiedAt:'2026-11-27T10:00:00.000Z',evidenceCandidate:{repositoryFullName:project.repositoryFullName,commitSha:sha,releaseTag:null,verifiedAt:'2026-11-27T10:00:00.000Z'}})});
  const handler=createEngineeringHandler({env:{},workflow});
  const publicHandler=createPublicPortfolioHandler({env:{},workflow});
  const get=async()=>{const res=response();await publicHandler({method:'GET',url:'/api/engineering-portfolio'},res);assert.equal(res.statusCode,200);return res.payload;};
  const action=async input=>{const res=await call(handler,input);assert.equal(res.statusCode,200,JSON.stringify(res.payload));return res.payload.result;};
  const draft=createEngineeringArticleDraft(project.id);
  const created=await action({action:'create-article',article:draft});
  const article={...draft,revision:2,editorial:{pt:{title:'Título',summary:'Resumo',markdown:'## Teste\n\nConteúdo'},en:{title:'Title',summary:'Summary',markdown:'## Test\n\nContent'}},evidenceReference:{commitSha:sha,releaseTag:null}};
  const saved=await action({action:'update-article',article,expectedRevision:1,sourceDigest:created.sourceDigest});
  const identity={articleId:article.articleId,expectedRevision:2,sourceDigest:saved.sourceDigest};
  assert.deepEqual((await get()).entries,[]);
  assert.equal((await call(handler,{action:'publish-snapshot',...identity,maturity:'foundation'})).statusCode,409);
  const approval=await action({action:'approve-article',...identity,approvalStatement:'APPROVE_CURRENT_REVISION'});
  assert.equal(approval.state,'APPROVED_LOCAL_SIMULATION');
  await action({action:'prepare-persisted-publication',...identity,target:'linkedin-post',language:'pt'});
  assert.equal((await action({action:'list-preparation-history',articleId:article.articleId})).length,1);
  const first=await action({action:'publish-snapshot',...identity,maturity:'foundation'});
  await action({action:'publish-snapshot',...identity,maturity:'maintained'});
  await action({action:'rollback-snapshot',projectId:project.id,snapshotId:first.snapshotId});
  const visible=await get();assert.equal(visible.entries[0].activeSnapshotId,first.snapshotId);assert.equal(visible.projection.pt[0].title,'Título');
  assert.equal((await call(handler,{action:'update-article',article,expectedRevision:1,sourceDigest:created.sourceDigest})).statusCode,409);
  assert.equal((await action({action:'read-article',articleId:article.articleId})).revisions.length,2);
});


test('LinkedIn actions use existing admin origin/session/CSRF and deny local simulation', async () => {
  const handler=createEngineeringHandler({env:{}});
  const action={action:'linkedin-status'};
  assert.equal((await call(handler,action,{authenticated:false})).statusCode,401);
  assert.equal((await call(handler,action,{csrf:'invalid'})).statusCode,403);
  assert.equal((await call(handler,action,{origin:'https://invalid.example'})).statusCode,403);
  assert.equal((await call(handler,action)).payload.result.enabled,false);
  assert.equal((await call(handler,{action:'linkedin-publish'})).statusCode,403);
  const simulated=createEngineeringHandler({env:ENV,workflow:{}});
  assert.equal((await call(simulated,action)).statusCode,403);
});

test('OAuth connection actions retain admin auth and simulation gate', async () => {
  const handler=createEngineeringHandler({env:{}});
  const action={action:'linkedin-connect-status'};
  assert.equal((await call(handler,action,{authenticated:false})).statusCode,401);
  assert.equal((await call(handler,action,{csrf:'invalid'})).statusCode,403);
  assert.equal((await call(handler,action,{origin:'https://invalid.example'})).statusCode,403);
  assert.equal((await call(handler,action)).payload.result.state,'NOT_CONFIGURED');
  assert.equal((await call(handler,{action:'linkedin-connect-start'})).statusCode,403);
  assert.equal((await call(handler,{action:'linkedin-connect-start'},{origin:'https://www.raquelsynths.com'})).statusCode,403);
  assert.equal((await call(createEngineeringHandler({env:ENV,workflow:{}}),action)).statusCode,403);
});
test('disabled OAuth callback redirects to fixed URL without reflecting supplied data', async () => {
  const res=response(); res.end=()=>{};
  await createEngineeringHandler({env:{}})({method:'GET',url:'/api/admin/engineering-portfolio?code=synthetic-secret&state=synthetic-state',headers:{host:'raquelsynths.com'}},res);
  assert.equal(res.statusCode,303);
  assert.equal(res.headers.location,'https://raquelsynths.com/admin/engineering-portfolio?linkedin_connection=failed');
  assert.equal(res.headers['cache-control'],'no-store');
  assert.ok(!JSON.stringify(res.headers).includes('synthetic-secret'));
});
