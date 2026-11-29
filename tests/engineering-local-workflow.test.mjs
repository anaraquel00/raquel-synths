import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createEngineeringArticleDraft } from '../lib/engineering/article-schema.js';
import { renderEngineeringArticlePreview } from '../lib/engineering/article-preview.js';
import { getEngineeringProject } from '../lib/engineering/project-registry.js';
import { resolvePublicPortfolio } from '../lib/engineering/public-portfolio-projection.js';
import { createLocalEngineeringWorkflow, createLocalFileStore,
  createMemoryEngineeringStore } from '../lib/engineering/local-workflow.js';

const sha = 'a'.repeat(40);
const project = getEngineeringProject('web-audio');
let evidenceCalls = 0;
const observeEvidence = async () => {
  evidenceCalls++;
  return { projectId: project.id, repositoryId: project.repositoryId,
    repositoryFullName: project.repositoryFullName, archived: false, licenseMatches: true,
    verifiedAt: '2026-11-27T10:00:00.000Z',
    evidenceCandidate: { repositoryFullName: project.repositoryFullName,
      commitSha: sha, releaseTag: null, verifiedAt: '2026-11-27T10:00:00.000Z' } };
};
function filled() {
  const article = createEngineeringArticleDraft(project.id);
  for (const lang of ['pt', 'en']) {
    article.editorial[lang] = { title: lang === 'pt' ? 'Título' : 'Title',
      summary: lang === 'pt' ? 'Resumo' : 'Summary', markdown: '## Test\n\nContent' };
  }
  return article;
}
function workflow(store = createMemoryEngineeringStore(), observe = observeEvidence) {
  return createLocalEngineeringWorkflow({ store, observeEvidence: observe,
    now: () => '2026-11-27T10:00:00.000Z' });
}

test('persists article revisions and rejects stale concurrent updates', async () => {
  const service = workflow();
  const draft = createEngineeringArticleDraft(project.id);
  await service.create(draft);
  await assert.rejects(service.create(draft), /ENGINEERING_ARTICLE_WRITE_CONFLICT/);
  const sourceDigest = renderEngineeringArticlePreview(draft).sourceDigest;
  const edited = filled();
  edited.articleId = draft.articleId;
  edited.revision = 2;
  edited.evidenceReference = { commitSha: sha, releaseTag: null };
  const [first, second] = await Promise.allSettled([
    service.update(edited, 1, sourceDigest), service.update(edited, 1, sourceDigest)
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.match(second.reason.message, /ENGINEERING_ARTICLE_REVISION_CONFLICT/);
  const saved = await service.read(draft.articleId);
  assert.equal(saved.article.revision, 2);
  assert.equal(saved.revisions.length, 2);
  assert.equal((await service.list(project.id)).length, 1);
  assert.equal((await service.list('angular-qa')).length, 0);
});

test('approval binds exact revision and digest after fresh server evidence', async () => {
  evidenceCalls = 0;
  const service = workflow();
  const draft = createEngineeringArticleDraft(project.id);
  await service.create(draft);
  const article = filled();
  article.articleId = draft.articleId;
  article.revision = 2;
  article.evidenceReference = { commitSha: sha, releaseTag: null };
  await service.update(article, 1, renderEngineeringArticlePreview(draft).sourceDigest);
  const digest = renderEngineeringArticlePreview(article).sourceDigest;
  await assert.rejects(service.approve(article.articleId, 2, digest, 'wrong'),
    /ENGINEERING_APPROVAL_STATEMENT_REQUIRED/);
  await assert.rejects(service.approve(article.articleId, 2, '0'.repeat(64), 'APPROVE_CURRENT_REVISION'),
    /ENGINEERING_ARTICLE_REVISION_CONFLICT/);
  const approval = await service.approve(article.articleId, 2, digest, 'APPROVE_CURRENT_REVISION');
  assert.equal(approval.sourceDigest, digest);
  assert.equal(approval.revision, 2);
  assert.equal(approval.state, 'APPROVED_LOCAL_SIMULATION');
  assert.equal(evidenceCalls, 1);
  const changed = { ...article, revision: 3,
    editorial: { ...article.editorial, pt: { ...article.editorial.pt, title: 'Revised' } } };
  await service.update(changed, 2, digest);
  await assert.rejects(service.publishSnapshot(article.articleId, 3,
    renderEngineeringArticlePreview(changed).sourceDigest), /ENGINEERING_APPROVAL_STALE/);
  assert.equal((await service.read(article.articleId)).approval, null);
});

test('rejects mismatched evidence and preserves approval boundary', async () => {
  const service = workflow(undefined, async () => ({ ...await observeEvidence(),
    evidenceCandidate: { repositoryFullName: project.repositoryFullName,
      commitSha: 'b'.repeat(40), releaseTag: null } }));
  const draft = createEngineeringArticleDraft(project.id);
  await service.create(draft);
  const article = filled(); article.articleId = draft.articleId; article.revision = 2;
  article.evidenceReference = { commitSha: sha, releaseTag: null };
  await service.update(article, 1, renderEngineeringArticlePreview(draft).sourceDigest);
  await assert.rejects(service.approve(article.articleId, 2,
    renderEngineeringArticlePreview(article).sourceDigest, 'APPROVE_CURRENT_REVISION'),
    /ENGINEERING_EVIDENCE_VERIFICATION_FAILED/);
});

test('preparation history, approved snapshots, projection and rollback survive file reload', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'rqs-gate09c-workflow-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalFileStore(join(directory, 'state.json'));
  const service = workflow(store);
  const draft = createEngineeringArticleDraft(project.id);
  await service.create(draft);
  const article = filled(); article.articleId = draft.articleId; article.revision = 2;
  article.evidenceReference = { commitSha: sha, releaseTag: null };
  await service.update(article, 1, renderEngineeringArticlePreview(draft).sourceDigest);
  const digest = renderEngineeringArticlePreview(article).sourceDigest;
  const packageOne = await service.prepare(article.articleId, 2, digest, 'linkedin-post', 'pt');
  assert.equal(packageOne.publication, 'NOT_PERFORMED');
  await service.approve(article.articleId, 2, digest, 'APPROVE_CURRENT_REVISION');
  const first = await service.publishSnapshot(article.articleId, 2, digest);
  const second = await service.publishSnapshot(article.articleId, 2, digest, 'maintained');
  assert.notEqual(first.snapshotId, second.snapshotId);
  await service.rollbackSnapshot(project.id, first.snapshotId);
  const reopened = workflow(store);
  assert.equal((await reopened.preparationHistory(article.articleId)).length, 1);
  assert.equal((await reopened.snapshotHistory(project.id)).activeSnapshotId, first.snapshotId);
  assert.equal((await reopened.snapshotHistory(project.id)).events.at(-1).type,
    'SNAPSHOT_ROLLBACK_LOCAL_SIMULATION');
  const entries = await reopened.publicSnapshots();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].snapshot.snapshotId, first.snapshotId);
  const cards = resolvePublicPortfolio([{ id: project.id, title: 'Static', desc: 'Static' }], entries, 'pt');
  assert.equal(cards[0].title, 'Título');
  await assert.rejects(reopened.rollbackSnapshot('angular-qa', first.snapshotId),
    /ENGINEERING_SNAPSHOT_TARGET_REJECTED/);
});

test('saved revision digests match server previews and path traversal is rejected', async () => {
  const service = workflow();
  const draft = createEngineeringArticleDraft(project.id);
  const created = await service.create(draft);
  assert.equal(created.sourceDigest,renderEngineeringArticlePreview(draft).sourceDigest);
  const edited = {...draft,revision:2,editorial:{...draft.editorial,pt:{...draft.editorial.pt,title:'New title'}}};
  const updated = await service.update(edited,1,created.sourceDigest);
  assert.equal(updated.sourceDigest,renderEngineeringArticlePreview(edited).sourceDigest);
  assert.equal((await service.read(draft.articleId)).sourceDigest,updated.sourceDigest);
  await assert.rejects(service.read('constructor'), /ENGINEERING_ARTICLE_RESOURCE_NOT_FOUND/);
  assert.throws(()=>createLocalFileStore('/tmp/../outside.json'), /ENGINEERING_LOCAL_PATH_REJECTED/);
});
