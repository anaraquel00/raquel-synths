import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEngineeringArticleDraft
} from '../lib/engineering/article-schema.js';

import {
  encodeArticleDocument,
  decodeArticleDocument,
  prepareArticleCreate,
  prepareArticleUpdate,
  createEngineeringArticleRepository
} from '../lib/engineering/article-repository.js';

const DATABASE =
  'projects/rqs-engineering-portfolio/databases/(default)';

const COLLECTION =
  `${DATABASE}/documents/engineering-articles`;

const TIME =
  '2026-11-27T15:00:00.123456Z';

function draft() {
  return createEngineeringArticleDraft(
    'web-audio'
  );
}

function changes(article) {
  return {
    contentType: article.contentType,

    editorial: {
      ...structuredClone(article.editorial),

      pt: {
        title: 'Web Audio Playground',
        summary: 'Experimento técnico.',
        markdown: '## Arquitetura\n\n**Web Audio**'
      }
    }
  };
}

function simulator() {
  const documents = new Map();
  const calls = [];

  let counter = 0;
  let beforeCommit = null;

  const transport = async request => {
    calls.push(structuredClone(request));

    if (request.method === 'GET') {
      const name = request.path.slice(4);

      assert.ok(
        name.startsWith(`${COLLECTION}/`)
      );

      const document = documents.get(name);

      return document
        ? {
            status: 200,
            data: structuredClone(document)
          }
        : { status: 404 };
    }

    assert.equal(request.method, 'POST');

    assert.equal(
      request.path,
      `/v1/${DATABASE}/documents:commit`
    );

    assert.equal(request.body.writes.length, 1);

    const write = request.body.writes[0];

    if (beforeCommit) {
      const callback = beforeCommit;
      beforeCommit = null;
      callback(write);
    }

    const name = write.update.name;

    assert.ok(
      name.startsWith(`${COLLECTION}/`)
    );

    const existing = documents.get(name);
    const condition = write.currentDocument;

    if (
      condition.exists === false &&
      existing
    ) {
      return {
        status: 409,

        data: {
          error: {
            status: 'ALREADY_EXISTS'
          }
        }
      };
    }

    if (
      Object.hasOwn(condition, 'updateTime') &&
      existing?.updateTime !== condition.updateTime
    ) {
      return {
        status: 400,

        data: {
          error: {
            status: 'FAILED_PRECONDITION'
          }
        }
      };
    }

    counter++;

    const updateTime =
      '2026-11-27T15:00:00.' +
      String(counter).padStart(6, '0') +
      'Z';

    let fields = structuredClone(
      write.update.fields
    );

    if (write.updateMask) {
      fields = structuredClone(existing.fields);

      for (const field of write.updateMask.fieldPaths) {
        fields[field] = structuredClone(
          write.update.fields[field]
        );
      }
    }

    documents.set(name, {
      name,
      fields,
      updateTime
    });

    return {
      status: 200,

      data: {
        writeResults: [
          { updateTime }
        ]
      }
    };
  };

  return {
    documents,
    calls,
    transport,

    onBeforeCommit(callback) {
      beforeCommit = callback;
    },

    repository:
      createEngineeringArticleRepository({
        transport
      })
  };
}

test('requires explicit transport injection', () => {
  assert.throws(
    () => createEngineeringArticleRepository(),
    /ENGINEERING_ARTICLE_TRANSPORT_REQUIRED/
  );
});

test('round-trips a Firestore article document', () => {
  const article = draft();

  const encoded = encodeArticleDocument(article);

  const decoded = decodeArticleDocument({
    ...encoded,
    updateTime: TIME
  }, article.articleId);

  assert.deepEqual(decoded.record, article);
  assert.equal(decoded.updateTime, TIME);
});

test('supports full size bilingual Markdown documents', () => {
  const article = draft();

  article.editorial.pt.markdown = 'á'.repeat(50000);
  article.editorial.en.markdown = 'a'.repeat(50000);

  const decoded = decodeArticleDocument({
    ...encodeArticleDocument(article),
    updateTime: TIME
  }, article.articleId);

  assert.deepEqual(decoded.record, article);
});

test('rejects documents from the creative project', () => {
  const article = draft();

  const document = encodeArticleDocument(article);

  document.name = document.name.replace(
    'rqs-engineering-portfolio',
    'raquel-synths-platform'
  );

  assert.throws(
    () => decodeArticleDocument({
      ...document,
      updateTime: TIME
    }, article.articleId),
    /ENGINEERING_ARTICLE_TARGET_MISMATCH/
  );
});

test('rejects stored identity mismatch', () => {
  const article = draft();

  const document = encodeArticleDocument(article);

  document.fields.articleId = {
    stringValue: draft().articleId
  };

  assert.throws(
    () => decodeArticleDocument({
      ...document,
      updateTime: TIME
    }, article.articleId),
    /ENGINEERING_ARTICLE_ID_MISMATCH/
  );
});

test('preserves exact Firestore timestamp precision', () => {
  const article = draft();

  const result = prepareArticleUpdate({
    record: article,
    updateTime: TIME
  }, {
    revision: 1,
    updateTime: TIME
  }, changes(article));

  assert.deepEqual(
    result.request.body.writes[0].currentDocument,
    { updateTime: TIME }
  );
});

test('rejects invalid timestamp values', () => {
  const article = draft();

  for (const updateTime of [
    'invalid',
    '2026-02-30T10:00:00Z',
    '2026-11-27T15:00:00.123456789Z'
  ]) {
    assert.throws(
      () => decodeArticleDocument({
        ...encodeArticleDocument(article),
        updateTime
      }, article.articleId),
      /ENGINEERING_INVALID_ARTICLE_UPDATE_TIME/
    );
  }
});

test('creates only initial drafts without unverified evidence', () => {
  const article = draft();

  const request = prepareArticleCreate(article);

  assert.deepEqual(
    request.body.writes[0].currentDocument,
    { exists: false }
  );

  assert.throws(
    () => prepareArticleCreate({
      ...article,
      revision: 2
    }),
    /ENGINEERING_INVALID_INITIAL_ARTICLE/
  );

  assert.throws(
    () => prepareArticleCreate({
      ...article,

      evidenceReference: {
        commitSha: 'a'.repeat(40),
        releaseTag: null
      }
    }),
    /ENGINEERING_INVALID_INITIAL_ARTICLE/
  );
});

test('simulates explicit create and read operations', async () => {
  const mock = simulator();

  const article = draft();

  const created =
    await mock.repository.create(article);

  const stored =
    await mock.repository.read(article.articleId);

  assert.deepEqual(stored, created);
  assert.deepEqual(stored.record, article);
  assert.equal(mock.documents.size, 1);
});

test('duplicate creation never overwrites existing data', async () => {
  const mock = simulator();

  const article = draft();

  const created =
    await mock.repository.create(article);

  await assert.rejects(
    () => mock.repository.create({
      ...article,
      contentType: 'technical-article'
    }),
    /ENGINEERING_ARTICLE_WRITE_CONFLICT/
  );

  assert.deepEqual(
    await mock.repository.read(article.articleId),
    created
  );
});

test('updates editorial content and increments revision', async () => {
  const mock = simulator();

  const article = draft();

  const created =
    await mock.repository.create(article);

  const updated =
    await mock.repository.update(
      article.articleId,
      {
        revision: 1,
        updateTime: created.updateTime
      },
      changes(article)
    );

  assert.equal(updated.record.revision, 2);

  assert.equal(
    updated.record.projectId,
    article.projectId
  );

  assert.equal(
    updated.record.articleId,
    article.articleId
  );

  assert.equal(updated.record.status, 'draft');

  assert.equal(
    updated.record.editorial.pt.title,
    'Web Audio Playground'
  );

  assert.deepEqual(
    await mock.repository.read(article.articleId),
    updated
  );
});

test('uses a restricted update mask', () => {
  const article = draft();

  const prepared = prepareArticleUpdate({
    record: article,
    updateTime: TIME
  }, {
    revision: 1,
    updateTime: TIME
  }, changes(article));

  assert.deepEqual(
    prepared.request.body.writes[0].updateMask.fieldPaths,
    ['revision', 'contentType', 'editorial']
  );
});

test('rejects identity and approval field changes', () => {
  const article = draft();

  for (const extra of [
    { projectId: 'angular-qa' },
    { articleId: draft().articleId },
    { status: 'approved' },
    { revision: 99 },
    { evidenceReference: null }
  ]) {
    assert.throws(
      () => prepareArticleUpdate({
        record: article,
        updateTime: TIME
      }, {
        revision: 1,
        updateTime: TIME
      }, {
        ...changes(article),
        ...extra
      }),
      /ENGINEERING_INVALID_ARTICLE_CHANGES/
    );
  }
});

test('preserves existing evidence during editorial update', () => {
  const article = draft();

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: null
  };

  const result = prepareArticleUpdate({
    record: article,
    updateTime: TIME
  }, {
    revision: 1,
    updateTime: TIME
  }, changes(article));

  assert.deepEqual(
    result.record.evidenceReference,
    article.evidenceReference
  );
});

test('rejects stale revision before sending commit', async () => {
  const mock = simulator();

  const article = draft();

  const created =
    await mock.repository.create(article);

  await mock.repository.update(
    article.articleId,
    {
      revision: 1,
      updateTime: created.updateTime
    },
    changes(article)
  );

  const before = mock.calls.filter(
    call => call.method === 'POST'
  ).length;

  await assert.rejects(
    () => mock.repository.update(
      article.articleId,
      {
        revision: 1,
        updateTime: created.updateTime
      },
      changes(article)
    ),
    /ENGINEERING_ARTICLE_REVISION_CONFLICT/
  );

  assert.equal(
    mock.calls.filter(
      call => call.method === 'POST'
    ).length,
    before
  );
});

test('rejects stale updateTime even when revision matches', () => {
  const article = draft();

  assert.throws(
    () => prepareArticleUpdate({
      record: article,
      updateTime: TIME
    }, {
      revision: 1,
      updateTime: '2026-11-27T15:00:00.123455Z'
    }, changes(article)),
    /ENGINEERING_ARTICLE_REVISION_CONFLICT/
  );
});

test('detects a write between read and commit', async () => {
  const mock = simulator();

  const article = draft();

  const created =
    await mock.repository.create(article);

  mock.onBeforeCommit(write => {
    const current = mock.documents.get(
      write.update.name
    );

    current.fields.revision = {
      integerValue: '2'
    };

    current.updateTime = TIME;
  });

  await assert.rejects(
    () => mock.repository.update(
      article.articleId,
      {
        revision: 1,
        updateTime: created.updateTime
      },
      changes(article)
    ),
    /ENGINEERING_ARTICLE_WRITE_CONFLICT/
  );

  const stored =
    await mock.repository.read(article.articleId);

  assert.equal(stored.record.revision, 2);

  assert.equal(
    stored.record.editorial.pt.title,
    ''
  );
});

test('missing resource never triggers implicit creation', async () => {
  const mock = simulator();

  await assert.rejects(
    () => mock.repository.read(draft().articleId),
    /ENGINEERING_ARTICLE_RESOURCE_NOT_FOUND/
  );

  assert.equal(mock.documents.size, 0);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].method, 'GET');
});

test('ambiguous write failures are not retried automatically', async () => {
  let requests = 0;

  const repository =
    createEngineeringArticleRepository({
      transport: async () => {
        requests++;

        throw new Error(
          'PRIVATE_UPSTREAM_TEST_DETAIL'
        );
      }
    });

  await assert.rejects(
    () => repository.create(draft()),
    error =>
      error.message ===
      'ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN'
  );

  assert.equal(requests, 1);
});

test('rejects malformed commit success responses', async () => {
  const repository =
    createEngineeringArticleRepository({
      transport: async () => ({
        status: 200,
        data: { writeResults: [] }
      })
    });

  await assert.rejects(
    () => repository.create(draft()),
    /ENGINEERING_ARTICLE_WRITE_OUTCOME_UNKNOWN/
  );
});

test('permission denial does not become successful persistence', async () => {
  const repository =
    createEngineeringArticleRepository({
      transport: async () => ({
        status: 403
      })
    });

  await assert.rejects(
    () => repository.create(draft()),
    /ENGINEERING_ARTICLE_WRITE_REJECTED/
  );
});

test('does not expose delete or publication operations', () => {
  const mock = simulator();

  assert.deepEqual(
    Object.keys(mock.repository).sort(),
    ['create', 'read', 'update']
  );
});
