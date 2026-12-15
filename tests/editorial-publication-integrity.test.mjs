import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  createSystemLogsHandler
} from '../api/admin/system-logs.js';

import {
  parseStructuredSystemLogDocument
} from '../lib/editorial/system-log-import.js';

const TEST_KEY =
  'local-publication-integrity-test-key-only';

const originalKey = process.env.RQS_ADMIN_TOKEN;

const origin = 'https://raquelsynths.com';

const revision =
  '2026-11-27T10:00:00.000Z';

let cookie;
let csrf;

function fixture() {
  return {
    lists: {},
    content: [
      'DATE',
      '2026-11-27',
      'IMAGE',
      'https://example.com/cover.png',
      'PT TITLE',
      'Novo protocolo',
      'PT DESCRIPTION',
      'Descrição editorial.',
      'PT TECH CONTENT',
      'FORMAT: MARKDOWN',
      '**GATE 03D:** PASS',
      'EN TITLE',
      'New protocol',
      'EN DESCRIPTION',
      'Editorial description.',
      'EN TECH CONTENT',
      '<p>Technical content.</p>'
    ].map(text => ({
      paragraph: {
        elements: [{
          textRun: {
            content: text + '\n'
          }
        }]
      }
    }))
  };
}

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

async function call(handler, body, authenticated = true) {
  const res = response();

  const headers = {
    origin,
    'content-type': 'application/json',
    'sec-fetch-site': 'same-origin'
  };

  if (authenticated) {
    headers.cookie = cookie;
    headers['x-rqs-csrf'] = csrf;
  }

  await handler({
    method: 'POST',
    headers,
    body
  }, res);

  return res;
}

before(async () => {
  process.env.RQS_ADMIN_TOKEN = TEST_KEY;

  const handler = createSystemLogsHandler({
    readDocument: async () => {
      throw new Error('UNEXPECTED_READ');
    },
    writeDocument: async () => {
      throw new Error('UNEXPECTED_WRITE');
    }
  });

  const res = await call(handler, {
    action: 'login',
    credential: TEST_KEY
  }, false);

  assert.equal(res.statusCode, 200);

  cookie = String(
    res.headers['set-cookie']
  ).split(';')[0];

  csrf = res.payload.csrfToken;
});

after(() => {
  if (originalKey === undefined) {
    delete process.env.RQS_ADMIN_TOKEN;
  } else {
    process.env.RQS_ADMIN_TOKEN = originalKey;
  }
});

function harness() {
  const state = {
    structured: true,
    modifiedTime: revision,
    document: fixture(),
    reads: [],
    writes: []
  };

  const handler = createSystemLogsHandler({
    isStructured: () => state.structured,

    readDocument: async (id, structured) => {
      state.reads.push({ id, structured });

      return {
        document: structuredClone(state.document),
        text: state.document.content.map(element => element.paragraph?.elements?.map(item => item.textRun?.content || '').join('') || '').join(''),
        modifiedTime: state.modifiedTime
      };
    },

    writeDocument: async payload => {
      state.writes.push(
        structuredClone(payload)
      );
    }
  });

  return { state, handler };
}

function dryRunBody() {
  return {
    action: 'dry-run',
    payload: parseStructuredSystemLogDocument(
      fixture()
    ),
    sourceDocument: 'Test document',
    sourceDocumentId: 'mock-document',
    sourceModifiedTime: revision
  };
}

async function prepare(handler) {
  const res = await call(
    handler,
    dryRunBody()
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.firestore, 'WOULD CREATE');
  assert.ok(res.payload.dryRunToken);

  return res.payload;
}

function createBody(result) {
  return {
    action: 'create',
    payload: result.payload,
    dryRunToken: result.dryRunToken,
    source: result.source
  };
}

test('dry run rereads source but never writes', async () => {
  const { handler, state } = harness();

  await prepare(handler);

  assert.deepEqual(state.reads, [{
    id: 'mock-document',
    structured: true
  }]);

  assert.equal(state.writes.length, 0);
});

test('rejects a changed source revision before dry run', async () => {
  const { handler, state } = harness();

  state.modifiedTime =
    '2026-11-27T11:00:00.000Z';

  const res = await call(
    handler,
    dryRunBody()
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.error, 'DRY_RUN_REQUIRED');
  assert.equal(state.writes.length, 0);
});

test('rejects payload diverging from source', async () => {
  const { handler, state } = harness();

  const input = dryRunBody();

  input.payload.pt.title =
    'Unexpected edited title';

  const res = await call(handler, input);

  assert.equal(res.statusCode, 409);
  assert.equal(
    res.payload.error,
    'SOURCE_PAYLOAD_MISMATCH'
  );

  assert.equal(state.writes.length, 0);
});

test('create revalidates source and writes the approved payload', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const res = await call(
    handler,
    createBody(result)
  );

  assert.equal(res.statusCode, 201);
  assert.equal(state.reads.length, 2);
  assert.equal(state.writes.length, 1);

  assert.deepEqual(
    state.writes[0],
    result.payload
  );
});

test('rejects source revision changed after dry run', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  state.modifiedTime =
    '2026-11-27T12:00:00.000Z';

  const res = await call(
    handler,
    createBody(result)
  );

  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('rejects source content changed with the same revision', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const title = state.document.content.find(
    element =>
      element.paragraph.elements[0]
        .textRun.content === 'Novo protocolo\n'
  );

  title.paragraph.elements[0].textRun.content =
    'Título modificado\n';

  const res = await call(
    handler,
    createBody(result)
  );

  assert.equal(res.statusCode, 409);
  assert.equal(
    res.payload.error,
    'SOURCE_PAYLOAD_MISMATCH'
  );

  assert.equal(state.writes.length, 0);
});

test('rejects payload modified after dry run', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);
  const input = createBody(result);

  input.payload.en.title = 'Modified title';

  const res = await call(handler, input);

  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('rejects token modified after dry run', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);
  const input = createBody(result);

  input.dryRunToken += 'invalid';

  const res = await call(handler, input);

  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('rejects token after import mode changes', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  state.structured = false;

  const res = await call(
    handler,
    createBody(result)
  );

  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('create without dry run is blocked', async () => {
  const { handler, state } = harness();

  const res = await call(handler, {
    action: 'create',
    payload: dryRunBody().payload
  });

  assert.equal(res.statusCode, 409);
  assert.equal(state.reads.length, 0);
  assert.equal(state.writes.length, 0);
});

test('legacy dry run remains available without source reread', async () => {
  const { handler, state } = harness();

  state.structured = false;

  await prepare(handler);

  assert.equal(state.reads.length, 0);
  assert.equal(state.writes.length, 0);
});

test('rejects expired dry run tokens', async t => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const now = Date.now();

  t.mock.method(
    Date,
    'now',
    () => now + 10 * 60 * 1000 + 1000
  );

  const res = await call(
    handler,
    createBody(result)
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.error, 'DRY_RUN_REQUIRED');
  assert.equal(state.writes.length, 0);
});

test('rejects a changed source document identifier', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const input = createBody(result);

  input.source.documentId = 'another-document';

  const res = await call(handler, input);

  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('unauthenticated publication performs no writes', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const res = await call(
    handler,
    createBody(result),
    false
  );

  assert.equal(res.statusCode, 401);
  assert.equal(state.writes.length, 0);
});

async function withValidationEnv(key, value, callback) {
  const previous = process.env[key];

  process.env[key] = value;

  try {
    await callback();
  } finally {
    if (previous === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = previous;
    }
  }
}

test('preview dry run never issues a publication token', async () => {
  const { handler, state } = harness();

  await withValidationEnv(
    'VERCEL_ENV',
    'preview',
    async () => {
      const res = await call(
        handler,
        dryRunBody()
      );

      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.validationOnly, true);
      assert.equal(res.payload.firestore, 'WOULD CREATE');
      assert.equal(res.payload.dryRunToken, null);
      assert.equal(state.writes.length, 0);
    }
  );
});

test('preview blocks create even with a valid token', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  const readsBefore = state.reads.length;

  await withValidationEnv(
    'VERCEL_ENV',
    'preview',
    async () => {
      const res = await call(
        handler,
        createBody(result)
      );

      assert.equal(res.statusCode, 403);
      assert.equal(res.payload.error, 'VALIDATION_ONLY');
      assert.equal(state.reads.length, readsBefore);
      assert.equal(state.writes.length, 0);
    }
  );
});

test('explicit validation mode prevents token issuance', async () => {
  const { handler, state } = harness();

  await withValidationEnv(
    'RQS_SYSTEM_LOGS_VALIDATION_ONLY',
    'true',
    async () => {
      const res = await call(
        handler,
        dryRunBody()
      );

      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.validationOnly, true);
      assert.equal(res.payload.dryRunToken, null);
      assert.equal(state.writes.length, 0);
    }
  );
});

test('explicit validation mode blocks existing tokens', async () => {
  const { handler, state } = harness();

  const result = await prepare(handler);

  await withValidationEnv(
    'RQS_SYSTEM_LOGS_VALIDATION_ONLY',
    'true',
    async () => {
      const res = await call(
        handler,
        createBody(result)
      );

      assert.equal(res.statusCode, 403);
      assert.equal(res.payload.error, 'VALIDATION_ONLY');
      assert.equal(state.writes.length, 0);
    }
  );
});

test('legacy importer cannot bypass preview write protection', async () => {
  const { handler, state } = harness();

  state.structured = false;

  const result = await prepare(handler);

  await withValidationEnv(
    'VERCEL_ENV',
    'preview',
    async () => {
      const dry = await call(
        handler,
        dryRunBody()
      );

      assert.equal(dry.statusCode, 200);
      assert.equal(dry.payload.dryRunToken, null);

      const res = await call(
        handler,
        createBody(result)
      );

      assert.equal(res.statusCode, 403);
      assert.equal(res.payload.error, 'VALIDATION_ONLY');
      assert.equal(state.writes.length, 0);
    }
  );
});

test('production retains the authorized publication workflow', async () => {
  const { handler, state } = harness();

  await withValidationEnv(
    'VERCEL_ENV',
    'production',
    async () => {
      const result = await prepare(handler);

      assert.equal(result.validationOnly, false);

      const res = await call(
        handler,
        createBody(result)
      );

      assert.equal(res.statusCode, 201);
      assert.equal(state.writes.length, 1);
    }
  );
});

test('tagged structured dry run binds source tags and create token', async () => {
  const { handler, state } = harness();
  const tagged = ['TAGS', '#Lore, bastidores'].map(text => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } }));
  state.document.content.splice(4, 0, ...tagged);
  const input = dryRunBody();
  input.payload = parseStructuredSystemLogDocument(state.document);
  const dry = await call(handler, input);
  assert.equal(dry.statusCode, 200);
  assert.deepEqual(dry.payload.checks.tags, ['lore','bastidores']);
  assert.deepEqual(dry.payload.payload.tags, ['lore','bastidores']);
  assert.equal(state.writes.length, 0);
  const changed = createBody(dry.payload);
  changed.payload = { ...changed.payload, tags: ['sagas'] };
  assert.equal((await call(handler, changed)).statusCode, 409);
  assert.equal(state.writes.length, 0);
  assert.equal((await call(handler, createBody(dry.payload))).statusCode, 201);
  assert.deepEqual(state.writes[0].tags, ['lore','bastidores']);
});
test('tagged source changed after dry run blocks create without writes', async () => {
  const { handler, state } = harness();
  state.document.content.splice(4, 0, ...['TAGS','lore'].map(text => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } })));
  const input = dryRunBody(); input.payload = parseStructuredSystemLogDocument(state.document);
  const dry = await call(handler, input);
  assert.equal(dry.statusCode, 200);
  state.document.content[5].paragraph.elements[0].textRun.content = 'sagas\n';
  assert.equal((await call(handler, createBody(dry.payload))).statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('legacy tagged source is bound to the approved tags before writing', async () => {
  const { handler, state } = harness();
  state.structured = false;
  const input = dryRunBody();
  const lines = ['DATE','2026-12-28','IMAGE','https://example.com/cover.png','TAGS','lore, bastidores','PT TITLE','Título','PT DESCRIPTION','Resumo','PT TECH CONTENT','<p>Texto</p>','EN TITLE','Title','EN DESCRIPTION','Summary','EN TECH CONTENT','<p>Text</p>'];
  state.document.content = lines.map(text => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } }));
  const loaded = await call(handler, { action: 'load', documentId: 'mock-document' });
  assert.equal(loaded.statusCode, 200);
  input.payload = loaded.payload.parsed;
  const dry = await call(handler, input);
  assert.equal(dry.statusCode, 200);
  assert.deepEqual(dry.payload.checks.tags, ['lore','bastidores']);
  assert.equal(state.writes.length, 0);
  state.document.content[5].paragraph.elements[0].textRun.content = 'sagas\n';
  assert.equal((await call(handler, createBody(dry.payload))).statusCode, 409);
  assert.equal(state.writes.length, 0);
  state.document.content[5].paragraph.elements[0].textRun.content = 'lore, bastidores\n';
  assert.equal((await call(handler, createBody(dry.payload))).statusCode, 201);
  assert.deepEqual(state.writes[0].tags, ['lore','bastidores']);
});
test('omitting structured tags from a tagged source cannot obtain a dry-run token', async () => {
  const { handler, state } = harness();
  state.document.content.splice(4, 0, ...['TAGS','lore'].map(text => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } })));
  const input = dryRunBody();
  const res = await call(handler, input);
  assert.equal(res.statusCode, 409);
  assert.equal(state.writes.length, 0);
});

test('tag editor uses existing admin session, origin and CSRF before Firestore reads', async () => {
  const calls = [];
  const handler = createSystemLogsHandler({
    tagStore: {
      read: async date => {
        calls.push(date);
        return {
          name: 'projects/fixture/databases/(default)/documents/logs/' + date + '-log',
          updateTime: '2026-12-14T00:00:00.000Z',
          fields: {
            date: { stringValue: date },
            published: { booleanValue: true },
            pt: { mapValue: { fields: { title: { stringValue: 'Fixture' } } } }
          }
        };
      },
      patch: async () => assert.fail('unexpected write')
    }
  });
  const input = { action: 'tags-load', date: '2026-12-14' };
  assert.equal((await call(handler, input, false)).statusCode, 401);
  for (const headers of [
    { origin, cookie, 'x-rqs-csrf': 'wrong' },
    { origin: 'https://untrusted.example', cookie, 'x-rqs-csrf': csrf }
  ]) {
    const res = response();
    await handler({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: input }, res);
    assert.equal(res.statusCode, 403);
  }
  assert.deepEqual(calls, []);
  const loaded = await call(handler, input);
  assert.equal(loaded.statusCode, 200);
  assert.equal(loaded.payload.record.tagsStatus, 'MISSING');
  assert.deepEqual(calls, ['2026-12-14']);
  const invalid = await call(handler, { action: 'tags-dry-run', date: '2026-12-14',
    revision: loaded.payload.record.revision, tags: ['blueprint'] });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.payload.error, 'SYSTEM_LOG_INVALID_TAGS');
  assert.equal(calls.length, 1);
});
