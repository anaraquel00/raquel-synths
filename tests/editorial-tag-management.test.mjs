import test from 'node:test';
import assert from 'node:assert/strict';
import { createTagManagement, createFirestoreTagStore, tagManagementValidationOnly } from '../lib/system-logs/editorial-tag-management.js';

const date = '2026-12-14';
const revision = '2026-12-14T00:00:00.123456Z';
const newer = '2026-12-15T00:00:00.123456Z';
const key = 'local-only-test-key-not-a-production-credential';
const context = { key, session: { nonce: 'session-A' } };
const production = { VERCEL: '1', VERCEL_ENV: 'production' };
const raw = () => ({
  name: 'projects/test/databases/(default)/documents/logs/' + date + '-log',
  updateTime: revision,
  fields: {
    date: { stringValue: date }, published: { booleanValue: true },
    pt: { mapValue: { fields: { title: { stringValue: 'RQS Family' }, techContent: { stringValue: '<p>Original</p>' } } } },
    en: { mapValue: { fields: { title: { stringValue: 'Family' }, jonahComment: { stringValue: 'Original' } } } },
    image: { stringValue: 'original.webp' },
    unknown: { integerValue: '42' }
  }
});
const clone = structuredClone;
function harness(env = production) {
  let doc = raw();
  let time = 1000;
  const writes = [];
  const reads = [];
  const manage = createTagManagement({
    env, now: () => time, releaseDate: () => 'PUBLIC',
    store: {
      async read(d) { reads.push(d); return clone(doc); },
      async patch(d, rev, tags) {
        writes.push({ d, rev, tags });
        assert.equal(rev, doc.updateTime);
        doc = { ...doc, updateTime: newer, fields: { ...doc.fields,
          tags: { arrayValue: { values: tags.map(stringValue => ({ stringValue })) } } } };
        return clone(doc);
      }
    }
  });
  return { run: (input, ctx = context) => manage(input, ctx), writes, reads,
    get doc() { return doc; }, advance() { time += 600001; } };
}
const dryInput = (tags = ['lore', 'fofocas']) => ({ action: 'tags-dry-run', date, revision, tags });
const update = token => ({ action: 'tags-update', dryRunToken: token });

test('load projects missing tags and never returns content or writes', async () => {
  const h = harness();
  const result = await h.run({ action: 'tags-load', date });
  assert.deepEqual(result.record, { documentId: date + '-log', date, scheduleStatus: 'PUBLIC',
    title: 'RQS Family', revision, tags: [], tagsStatus: 'MISSING' });
  assert.equal(h.writes.length, 0);
  assert.ok(!JSON.stringify(result).includes('Original'));
});
test('dry run normalizes and binds tags; update changes only tags; replay conflicts', async () => {
  const h = harness();
  const before = clone(h.doc.fields);
  const dry = await h.run(dryInput(['#Lore', '#fofocas', 'lore']));
  assert.deepEqual(dry.tags, ['lore', 'fofocas']);
  assert.equal(dry.firestore, 'WOULD UPDATE TAGS');
  assert.equal(h.writes.length, 0);
  const result = await h.run(update(dry.dryRunToken));
  assert.equal(result.firestore, 'TAGS UPDATED');
  assert.deepEqual(h.doc.fields, { ...before, tags: { arrayValue: { values: [
    { stringValue: 'lore' }, { stringValue: 'fofocas' }
  ] } } });
  await assert.rejects(h.run(update(dry.dryRunToken)), { code: 'TAG_REVISION_CONFLICT' });
  assert.equal(h.writes.length, 1);
});
test('validation only in preview, local, nonproduction, and explicit override', async () => {
  for (const env of [{}, { VERCEL_ENV: 'preview', VERCEL: '1' }, { ...production, VERCEL_TARGET_ENV: 'preview' },
    { ...production, RQS_SYSTEM_LOGS_VALIDATION_ONLY: 'true' }]) {
    assert.equal(tagManagementValidationOnly(env), true);
    const h = harness(env);
    const dry = await h.run(dryInput());
    assert.equal(dry.validationOnly, true);
    assert.equal(dry.dryRunToken, null);
    await assert.rejects(h.run(update('anything')), { code: 'VALIDATION_ONLY' });
    assert.equal(h.writes.length, 0);
  }
});
test('invalid taxonomy, invalid date, unknown fields, and invalid revision fail closed', async () => {
  const h = harness();
  for (const tags of [undefined, null, 'lore', ['blueprint'], ['bloodprint'], ['constructor'], [7]]) {
    await assert.rejects(h.run(dryInput(tags === undefined ? null : tags)), { status: 400 });
  }
  await assert.rejects(h.run({ ...dryInput(), date: '2026-02-30' }), { status: 400 });
  await assert.rejects(h.run({ ...dryInput(), published: false }), { status: 400 });
  await assert.rejects(h.run({ ...dryInput(), revision: 'arbitrary' }), { status: 400 });
  assert.equal(h.reads.length, 0);
  assert.equal(h.writes.length, 0);
});
test('expired, cross-session, tampered tokens and concurrent changes never write', async () => {
  for (const mode of ['expired', 'other-session', 'tampered', 'concurrent', 'extra-fields']) {
    const h = harness();
    const dry = await h.run(dryInput());
    if (mode === 'expired') h.advance();
    if (mode === 'concurrent') h.doc.updateTime = newer;
    const body = update(mode === 'tampered' ? dry.dryRunToken + 'x' : dry.dryRunToken);
    if (mode === 'extra-fields') body.tags = ['sagas'];
    await assert.rejects(h.run(body, mode === 'other-session'
      ? { ...context, session: { nonce: 'session-B' } } : context),
      mode === 'concurrent' ? { code: 'TAG_REVISION_CONFLICT' } : { status: mode === 'extra-fields' ? 400 : 409 });
    assert.equal(h.writes.length, 0);
  }
});
test('explicit empty array suppresses fallback, unchanged explicit arrays do not write', async () => {
  const h = harness();
  const dry = await h.run(dryInput([]));
  await h.run(update(dry.dryRunToken));
  assert.deepEqual(h.doc.fields.tags, { arrayValue: { values: [] } });
  const unchanged = await h.run({ ...dryInput([]), revision: newer });
  assert.equal(unchanged.firestore, 'NO CHANGE');
  assert.equal(unchanged.dryRunToken, null);
});
test('invalid stored tags are signaled separately from explicit empty and missing', async () => {
  const h = harness();
  h.doc.fields.tags = { arrayValue: { values: [{ stringValue: 'lore' }, { stringValue: 'blueprint' }] } };
  const result = await h.run({ action: 'tags-load', date });
  assert.deepEqual(result.record.tags, ['lore']);
  assert.equal(result.record.tagsStatus, 'INVALID');
  const dry = await h.run(dryInput(['lore']));
  assert.equal(dry.firestore, 'WOULD UPDATE TAGS');
});
test('drafts, archive bridges and mismatched dates rejected', async () => {
  for (const fields of [{ published: { booleanValue: false } },
    { isArchiveLink: { booleanValue: true } }, { date: { stringValue: '2026-12-21' } }]) {
    const h = harness();
    Object.assign(h.doc.fields, fields);
    await assert.rejects(h.run({ action: 'tags-load', date }), { code: 'TAG_RECORD_INELIGIBLE' });
  }
});
test('REST adapter sends exact field mask and revision precondition, never creates', async () => {
  const requests = [];
  const store = createFirestoreTagStore({
    projectId: 'fixture-project', env: production, authorize: async () => 'fixture-only',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => raw() };
    }
  });
  await store.read(date);
  await store.patch(date, revision, ['lore']);
  const [read, write] = requests;
  assert.equal(read.options.method, 'GET');
  assert.equal(write.options.method, 'PATCH');
  assert.equal(write.url.pathname, '/v1/projects/fixture-project/databases/(default)/documents/logs/' + date + '-log');
  assert.deepEqual(write.url.searchParams.getAll('updateMask.fieldPaths'), ['tags']);
  assert.equal(write.url.searchParams.get('currentDocument.updateTime'), revision);
  assert.equal(write.url.searchParams.has('currentDocument.exists'), false);
  assert.deepEqual(JSON.parse(write.options.body), { fields: { tags: { arrayValue: { values: [{ stringValue: 'lore' }] } } } });
  assert.equal(read.url.searchParams.getAll('mask.fieldPaths').includes('pt.techContent'), false);
});
test('REST adapter blocks nonproduction write without authorizing or fetching', async () => {
  const store = createFirestoreTagStore({ projectId: 'fixture-project', env: {},
    authorize: async () => assert.fail('unexpected authorization'),
    fetchImpl: async () => assert.fail('unexpected network') });
  await assert.rejects(store.patch(date, revision, ['lore']), { code: 'VALIDATION_ONLY' });
});
test('REST adapter never creates on missing or conflicting records', async () => {
  for (const status of [404, 409, 412]) {
    const store = createFirestoreTagStore({
      projectId: 'fixture-project', env: production, authorize: async () => 'fixture-only',
      fetchImpl: async () => ({ ok: false, status })
    });
    await assert.rejects(store.patch(date, revision, ['lore']), { code: 'TAG_REVISION_CONFLICT' });
  }
});

test('Firestore FAILED_PRECONDITION at HTTP 400 is also a conflict', async () => {
  const store = createFirestoreTagStore({
    projectId: 'fixture-project', env: production, authorize: async () => 'fixture-only',
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { status: 'FAILED_PRECONDITION' } }) })
  });
  await assert.rejects(store.patch(date, revision, ['lore']), { code: 'TAG_REVISION_CONFLICT' });
});
