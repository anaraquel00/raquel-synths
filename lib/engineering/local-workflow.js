import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, unlink, lstat, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { validateEngineeringArticleDraft } from './article-schema.js';
import { renderEngineeringArticlePreview } from './article-preview.js';
import { preparePublicationPackage } from './publication-package.js';
import { getEngineeringProject } from './project-registry.js';
import { projectPublishedPortfolio } from './public-portfolio-projection.js';

function fail(code) { throw new Error(code); }
function copy(value) { return structuredClone(value); }
function emptyState() {
  return { schemaVersion: 1, articles: {}, revisions: {}, approvals: {},
    preparations: [], snapshots: {}, active: {}, events: [] };
}
function validState(value) {
  if (!value || value.schemaVersion !== 1 || !value.articles || !value.revisions ||
      !value.approvals || !Array.isArray(value.preparations) || !value.snapshots ||
      !value.active || !Array.isArray(value.events)) fail('ENGINEERING_LOCAL_STATE_REJECTED');
  return value;
}

// The caller must explicitly inject this local-only store. No production handler
// constructs it, and it never creates a Google or Firestore transport.
export function createLocalFileStore(path) {
  if (typeof path !== 'string' || !path.startsWith('/tmp/') || dirname(path) === '/tmp' || resolve(path) !== path || !path.endsWith('.json')) {
    fail('ENGINEERING_LOCAL_PATH_REJECTED');
  }
  async function privateDirectory() {
    const directory=dirname(path);
    await mkdir(directory,{recursive:true,mode:0o700});
    const info=await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory)!==directory ||
        (info.mode & 0o077)!==0 || (typeof process.getuid==='function' && info.uid!==process.getuid())) fail('ENGINEERING_LOCAL_PATH_REJECTED');
  }
  return Object.freeze({
    async load() {
      await privateDirectory();
      try {
        const info=await lstat(path);
        if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077)!==0) fail('ENGINEERING_LOCAL_PATH_REJECTED');
        return validState(JSON.parse(await readFile(path, 'utf8')));
      }
      catch (error) {
        if (error?.code === 'ENOENT') return emptyState();
        throw error;
      }
    },
    async save(state) {
      validState(state);
      await privateDirectory();
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
    }
  });
}

export function createMemoryEngineeringStore() {
  let state = emptyState();
  return Object.freeze({
    async load() { return copy(state); },
    async save(next) { state = copy(validState(next)); }
  });
}

export function createLocalEngineeringWorkflow({ store, observeEvidence, now = () => new Date().toISOString() } = {}) {
  if (typeof store?.load !== 'function' || typeof store?.save !== 'function' ||
      typeof observeEvidence !== 'function') fail('ENGINEERING_LOCAL_DEPENDENCY_REQUIRED');
  let tail = Promise.resolve();
  function transaction(operation, writes = false) {
    const run = async () => {
      const state = validState(await store.load());
      const result = await operation(state);
      if (writes) await store.save(state);
      return copy(result);
    };
    const pending = tail.then(run, run);
    tail = pending.catch(() => {});
    return pending;
  }
  function current(state, articleId) {
    if (typeof articleId !== 'string' || !Object.hasOwn(state.articles, articleId)) fail('ENGINEERING_ARTICLE_RESOURCE_NOT_FOUND');
    const article = state.articles[articleId];
    if (!article) fail('ENGINEERING_ARTICLE_RESOURCE_NOT_FOUND');
    return validateEngineeringArticleDraft(article);
  }
  function assertSource(article, expectedRevision, sourceDigest) {
    const preview = renderEngineeringArticlePreview(article);
    if (article.revision !== expectedRevision || preview.sourceDigest !== sourceDigest) {
      fail('ENGINEERING_ARTICLE_REVISION_CONFLICT');
    }
    return preview;
  }
  function eligible(preview) {
    if (!preview.completeness.bilingualComplete || !preview.rendering.bilingualRendered ||
        !preview.completeness.evidenceReferencePresent) fail('ENGINEERING_EDITORIAL_REVIEW_BLOCKED');
  }
  function publicEntries(state) {
    return Object.entries(state.active).map(([projectId, snapshotId]) => ({
      projectId, activeSnapshotId: snapshotId, snapshot: state.snapshots[snapshotId]
    }));
  }
  return Object.freeze({
    create(value) {
      return transaction(state => {
        const article = validateEngineeringArticleDraft(value);
        if (article.revision !== 1 || article.evidenceReference !== null) fail('ENGINEERING_INVALID_INITIAL_ARTICLE');
        if (state.articles[article.articleId]) fail('ENGINEERING_ARTICLE_WRITE_CONFLICT');
        state.articles[article.articleId] = article;
        state.revisions[article.articleId] = [{ article, sourceDigest: renderEngineeringArticlePreview(article).sourceDigest, savedAt: now() }];
        return { article, revisionCount: 1, sourceDigest: state.revisions[article.articleId][0].sourceDigest };
      }, true);
    },
    read(articleId) {
      return transaction(state => {
        const article = current(state, articleId);
        return { article, sourceDigest: renderEngineeringArticlePreview(article).sourceDigest,
          revisions: state.revisions[articleId] ?? [], approval: state.approvals[articleId] ?? null };
      });
    },
    list(projectId) {
      return transaction(state => {
        if (projectId !== undefined) getEngineeringProject(projectId);
        return Object.values(state.articles).filter(article => projectId === undefined || article.projectId === projectId)
          .map(article => ({ articleId: article.articleId, projectId: article.projectId,
            revision: article.revision, title: article.editorial.pt.title,
            sourceDigest: renderEngineeringArticlePreview(article).sourceDigest }));
      });
    },
    update(value, expectedRevision, sourceDigest) {
      return transaction(state => {
        const proposed = validateEngineeringArticleDraft(value);
        const prior = current(state, proposed.articleId);
        assertSource(prior, expectedRevision, sourceDigest);
        if (proposed.projectId !== prior.projectId || proposed.revision !== prior.revision + 1) {
          fail('ENGINEERING_ARTICLE_REVISION_CONFLICT');
        }
        state.articles[proposed.articleId] = proposed;
        delete state.approvals[proposed.articleId];
        state.revisions[proposed.articleId].push({ article: proposed,
          sourceDigest: renderEngineeringArticlePreview(proposed).sourceDigest, savedAt: now() });
        return { article: proposed, revisionCount: state.revisions[proposed.articleId].length,
          sourceDigest: state.revisions[proposed.articleId].at(-1).sourceDigest };
      }, true);
    },
    approve(articleId, expectedRevision, sourceDigest, approvalStatement) {
      return transaction(async state => {
        if (approvalStatement !== 'APPROVE_CURRENT_REVISION') fail('ENGINEERING_APPROVAL_STATEMENT_REQUIRED');
        const article = current(state, articleId);
        const preview = assertSource(article, expectedRevision, sourceDigest);
        eligible(preview);
        const project = getEngineeringProject(article.projectId);
        const observation = await observeEvidence(project.id);
        const candidate = observation?.evidenceCandidate;
        if (observation?.projectId !== project.id || observation.repositoryId !== project.repositoryId ||
            observation.repositoryFullName !== project.repositoryFullName || observation.archived !== false ||
            observation.licenseMatches !== true || !candidate ||
            candidate.commitSha !== article.evidenceReference.commitSha ||
            candidate.releaseTag !== article.evidenceReference.releaseTag ||
            candidate.repositoryFullName !== project.repositoryFullName ||
            typeof candidate.verifiedAt !== 'string' || !Number.isFinite(Date.parse(candidate.verifiedAt)) ||
            new Date(candidate.verifiedAt).toISOString() !== candidate.verifiedAt) {
          fail('ENGINEERING_EVIDENCE_VERIFICATION_FAILED');
        }
        const approval = { articleId, projectId: project.id, revision: article.revision,
          sourceDigest: preview.sourceDigest, evidenceCommitSha: candidate.commitSha,
          evidenceReleaseTag: candidate.releaseTag, verifiedAt: candidate.verifiedAt,
          approvedAt: now(), state: 'APPROVED_LOCAL_SIMULATION' };
        state.approvals[articleId] = approval;
        state.events.push({ type:'ARTICLE_APPROVED_LOCAL_SIMULATION', ...approval });
        return approval;
      }, true);
    },
    prepare(articleId, expectedRevision, sourceDigest, target, language) {
      return transaction(state => {
        const article = current(state, articleId);
        assertSource(article, expectedRevision, sourceDigest);
        const publicationPackage = preparePublicationPackage(article, {
          target, language, sourceDigest, previewVersion: 1
        });
        state.preparations.push({ ...publicationPackage, preparationId: randomUUID() });
        return publicationPackage;
      }, true);
    },
    preparationHistory(articleId) {
      return transaction(state => { current(state, articleId);
        return state.preparations.filter(item => item.articleId === articleId); });
    },
    publishSnapshot(articleId, expectedRevision, sourceDigest, maturity = 'foundation') {
      return transaction(state => {
        const article = current(state, articleId);
        assertSource(article, expectedRevision, sourceDigest);
        const approval = state.approvals[articleId];
        if (!approval || approval.revision !== article.revision || approval.sourceDigest !== sourceDigest) {
          fail('ENGINEERING_APPROVAL_STALE');
        }
        const project = getEngineeringProject(article.projectId);
        const snapshotId = randomUUID();
        const snapshot = { schemaVersion: 1, snapshotId, projectId: project.id,
          repositoryId: project.repositoryId, sourceRevision: article.revision,
          state: 'published', maturity,
          editorial: { pt: { title: article.editorial.pt.title, description: article.editorial.pt.summary },
            en: { title: article.editorial.en.title, description: article.editorial.en.summary } },
          commitSha: article.evidenceReference.commitSha, publishedAt: now() };
        projectPublishedPortfolio([{ projectId: project.id, activeSnapshotId: snapshotId, snapshot }]);
        state.snapshots[snapshotId] = snapshot;
        state.active[project.id] = snapshotId;
        state.events.push({ type: 'SNAPSHOT_ACTIVATED_LOCAL_SIMULATION', projectId: project.id, snapshotId, articleId, revision:article.revision, sourceDigest, evidenceCommitSha:approval.evidenceCommitSha, at: now() });
        return snapshot;
      }, true);
    },
    rollbackSnapshot(projectId, snapshotId) {
      return transaction(state => {
        const project = getEngineeringProject(projectId);
        const snapshot = state.snapshots[snapshotId];
        if (!snapshot || snapshot.projectId !== project.id) fail('ENGINEERING_SNAPSHOT_TARGET_REJECTED');
        projectPublishedPortfolio([{ projectId: project.id, activeSnapshotId: snapshotId, snapshot }]);
        state.active[project.id] = snapshotId;
        state.events.push({ type: 'SNAPSHOT_ROLLBACK_LOCAL_SIMULATION', projectId: project.id, snapshotId, at: now() });
        return { projectId: project.id, activeSnapshotId: snapshotId };
      }, true);
    },
    publicSnapshots() {
      return transaction(state => {
        const entries = publicEntries(state);
        projectPublishedPortfolio(entries);
        return entries;
      });
    },
    snapshotHistory(projectId) {
      return transaction(state => {
        getEngineeringProject(projectId);
        return { activeSnapshotId: state.active[projectId] ?? null,
          snapshots: Object.values(state.snapshots).filter(item => item.projectId === projectId),
          events: state.events.filter(item => item.projectId === projectId && item.type.startsWith('SNAPSHOT_')) };
      });
    }
  });
}
