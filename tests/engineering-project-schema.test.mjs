import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINEERING_PROJECTS,
  createEngineeringProjectDraft
} from '../lib/engineering/project-registry.js';

import {
  PROJECT_LIMITS,
  validateEngineeringProject
} from '../lib/engineering/project-schema.js';

function draft() {
  return createEngineeringProjectDraft(
    'web-audio'
  );
}

function evidence() {
  return {
    repositoryFullName:
      'anaraquel00/web-audio-playground',

    // Synthetic SHA for local tests only.
    commitSha: 'a'.repeat(40),

    releaseTag: null,

    verifiedAt: '2026-11-27T10:00:00.000Z'
  };
}

function approved() {
  const value = draft();

  value.editorial.pt.description =
    'Experimentos de áudio no navegador.';

  value.editorial.en.description =
    'Browser audio experiments.';

  value.evidence = evidence();

  value.publicationStatus = 'approved';

  value.approvedRevision = value.revision;

  return value;
}

test('validates all four initial project drafts', () => {
  for (const project of ENGINEERING_PROJECTS) {
    const value = createEngineeringProjectDraft(
      project.id
    );

    assert.equal(value.revision, 1);

    assert.deepEqual(
      validateEngineeringProject(value),
      value
    );
  }
});

test('rejects unsupported schema versions', () => {
  const value = draft();

  value.schemaVersion = 99;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_UNSUPPORTED_SCHEMA_VERSION/
  );
});

test('rejects unknown top-level fields', () => {
  const value = {
    ...draft(),
    repositoryUrl: 'https://example.com/'
  };

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_PROJECT_SCHEMA/
  );
});

test('rejects missing required fields', () => {
  const value = draft();

  delete value.revision;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_PROJECT_SCHEMA/
  );
});

test('rejects unregistered project identity', () => {
  const value = draft();

  value.projectId = 'rqs-studio';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_PROJECT_NOT_ALLOWED/
  );
});

test('enforces the expected document identity', () => {
  assert.throws(
    () => validateEngineeringProject(
      draft(),
      'angular-qa'
    ),
    /ENGINEERING_PROJECT_ID_MISMATCH/
  );

  assert.doesNotThrow(
    () => validateEngineeringProject(
      draft(),
      'web-audio'
    )
  );
});

test('rejects invalid revisions', () => {
  for (const revision of [
    0,
    -1,
    1.5,
    '1',
    Infinity,
    Number.MAX_SAFE_INTEGER + 1
  ]) {
    assert.throws(
      () => validateEngineeringProject({
        ...draft(),
        revision
      }),
      /ENGINEERING_INVALID_REVISION/
    );
  }
});

test('validates independent lifecycle enums', () => {
  assert.throws(
    () => validateEngineeringProject({
      ...draft(),
      maturity: 'published'
    }),
    /ENGINEERING_INVALID_MATURITY/
  );

  assert.throws(
    () => validateEngineeringProject({
      ...draft(),
      publicationStatus: 'foundation'
    }),
    /ENGINEERING_INVALID_PUBLICATION_STATUS/
  );
});

test('requires both editorial languages', () => {
  const value = draft();

  delete value.editorial.en;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_EDITORIAL/
  );
});

test('rejects unknown editorial fields', () => {
  const value = draft();

  value.editorial.pt.html = '<p>Unexpected</p>';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_LANGUAGE/
  );
});

test('rejects invalid title content', () => {
  for (const title of [
    '',
    '   ',
    '<script>alert(1)</script>',
    'Unexpected\nTitle',
    'a'.repeat(PROJECT_LIMITS.title + 1)
  ]) {
    const value = draft();

    value.editorial.pt.title = title;

    assert.throws(
      () => validateEngineeringProject(value),
      /ENGINEERING_INVALID_TITLE/
    );
  }
});

test('rejects oversized descriptions', () => {
  const value = draft();

  value.editorial.en.description =
    'a'.repeat(PROJECT_LIMITS.description + 1);

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_DESCRIPTION/
  );
});

test('requires bilingual content for editorial review', () => {
  const value = draft();

  value.publicationStatus = 'in-review';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_BILINGUAL_CONTENT_REQUIRED/
  );
});

test('rejects evidence from another repository', () => {
  const value = approved();

  value.evidence.repositoryFullName =
    'anaraquel00/angular-qa-playground';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_EVIDENCE_REPOSITORY_MISMATCH/
  );
});

test('rejects malformed commit evidence', () => {
  for (const sha of [
    'main',
    'abc123',
    '0'.repeat(40),
    'g'.repeat(40)
  ]) {
    const value = approved();

    value.evidence.commitSha = sha;

    assert.throws(
      () => validateEngineeringProject(value),
      /ENGINEERING_INVALID_COMMIT_SHA/
    );
  }
});

test('requires a valid canonical evidence timestamp', () => {
  const value = approved();

  value.evidence.verifiedAt = '2026-02-30';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_EVIDENCE_TIMESTAMP/
  );
});

test('validates an approved foundation project', () => {
  const value = approved();

  assert.deepEqual(
    validateEngineeringProject(value),
    value
  );

  assert.equal(value.maturity, 'foundation');
  assert.equal(value.publicationStatus, 'approved');
});

test('requires evidence before approval', () => {
  const value = approved();

  value.evidence = null;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_EVIDENCE_REQUIRED/
  );
});

test('rejects approval of an earlier revision', () => {
  const value = approved();

  value.revision++;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_APPROVAL_REVISION_MISMATCH/
  );
});

test('draft cannot carry an active editorial approval', () => {
  const value = draft();

  value.approvedRevision = 1;

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_UNEXPECTED_APPROVAL/
  );
});

test('published project requires a snapshot reference', () => {
  const value = approved();

  value.publicationStatus = 'published';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_PUBLISHED_SNAPSHOT_REQUIRED/
  );

  value.publishedSnapshotId =
    'web-audio-revision-1';

  assert.doesNotThrow(
    () => validateEngineeringProject(value)
  );
});

test('rejects unsafe snapshot identifiers', () => {
  const value = approved();

  value.publishedSnapshotId = '../external';

  assert.throws(
    () => validateEngineeringProject(value),
    /ENGINEERING_INVALID_SNAPSHOT_ID/
  );
});

test('a new draft can preserve the public snapshot reference', () => {
  const value = draft();

  value.revision = 2;
  value.publishedSnapshotId =
    'web-audio-revision-1';

  const result =
    validateEngineeringProject(value);

  assert.equal(result.publicationStatus, 'draft');

  assert.equal(
    result.publishedSnapshotId,
    'web-audio-revision-1'
  );

  assert.equal(result.approvedRevision, null);
});

test('validation creates an independent data structure', () => {
  const value = approved();

  const original = structuredClone(value);

  const result =
    validateEngineeringProject(value);

  assert.deepEqual(value, original);

  result.editorial.pt.title = 'Changed';

  result.evidence.releaseTag = 'v1.0.0';

  assert.deepEqual(value, original);
});
