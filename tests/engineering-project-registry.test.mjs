import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINEERING_COLLECTIONS,
  ENGINEERING_PROJECTS,
  PROJECT_MATURITY,
  PROJECT_PUBLICATION_STATUS,
  getEngineeringProject,
  getEngineeringRepository,
  createEngineeringProjectDraft
} from '../lib/engineering/project-registry.js';

test('registers exactly the four approved projects', () => {
  assert.deepEqual(
    ENGINEERING_PROJECTS.map(project => project.id),
    [
      'ai-evaluation',
      'angular-qa',
      'web-audio',
      'case-studies'
    ]
  );
});

test('project identities are immutable', () => {
  assert.ok(Object.isFrozen(ENGINEERING_PROJECTS));

  for (const project of ENGINEERING_PROJECTS) {
    assert.ok(Object.isFrozen(project));

    assert.throws(() => {
      project.repository = 'unexpected-repository';
    }, TypeError);
  }
});

test('uses the approved GitHub owner exclusively', () => {
  for (const project of ENGINEERING_PROJECTS) {
    assert.equal(project.owner, 'anaraquel00');

    assert.equal(
      project.repositoryUrl,
      `https://github.com/${project.repositoryFullName}`
    );
  }
});

test('preserves unique project and repository identities', () => {
  assert.equal(
    new Set(
      ENGINEERING_PROJECTS.map(project => project.id)
    ).size,
    4
  );

  assert.equal(
    new Set(
      ENGINEERING_PROJECTS.map(
        project => project.repositoryFullName
      )
    ).size,
    4
  );
});

test('rejects unregistered project identifiers', () => {
  for (const id of [
    'rqs-studio',
    'unknown',
    '../ai-evaluation',
    '__proto__',
    '',
    null
  ]) {
    assert.throws(
      () => getEngineeringProject(id),
      /ENGINEERING_PROJECT_NOT_ALLOWED/
    );
  }
});

test('rejects unapproved GitHub repositories', () => {
  for (const repository of [
    'anaraquel00/raquel-synths',
    'anaraquel00/rqs-daw-frontend',
    'external/web-audio-playground',
    'https://github.com/anaraquel00/web-audio-playground',
    'anaraquel00/web-audio-playground/../other'
  ]) {
    assert.throws(
      () => getEngineeringRepository(repository),
      /ENGINEERING_REPOSITORY_NOT_ALLOWED/
    );
  }
});

test('resolves approved repositories', () => {
  const project = getEngineeringRepository(
    'anaraquel00/angular-qa-playground'
  );

  assert.equal(project.id, 'angular-qa');
  assert.equal(project.license, 'MIT');
});

test('separates maturity from publication status', () => {
  assert.ok(PROJECT_MATURITY.includes('foundation'));
  assert.ok(PROJECT_MATURITY.includes('mvp-validated'));

  assert.ok(PROJECT_PUBLICATION_STATUS.includes('draft'));
  assert.ok(PROJECT_PUBLICATION_STATUS.includes('published'));

  assert.ok(!PROJECT_MATURITY.includes('published'));
  assert.ok(!PROJECT_PUBLICATION_STATUS.includes('foundation'));
});

test('creates unpublished drafts without fabricated evidence', () => {
  for (const project of ENGINEERING_PROJECTS) {
    const draft = createEngineeringProjectDraft(
      project.id
    );

    assert.equal(draft.projectId, project.id);
    assert.equal(draft.maturity, 'foundation');
    assert.equal(draft.publicationStatus, 'draft');
    assert.equal(draft.evidence, null);
    assert.equal(draft.approvedRevision, null);
    assert.equal(draft.publishedSnapshotId, null);
  }
});

test('creates independent bilingual editorial drafts', () => {
  const first = createEngineeringProjectDraft(
    'web-audio'
  );

  const second = createEngineeringProjectDraft(
    'web-audio'
  );

  first.editorial.pt.description =
    'Experimental browser audio processing.';

  assert.equal(second.editorial.pt.description, '');
  assert.equal(first.editorial.en.description, '');
});

test('uses dedicated engineering collection names', () => {
  assert.deepEqual(ENGINEERING_COLLECTIONS, {
    projects: 'portfolio-projects',
    articles: 'engineering-articles',
    publications: 'engineering-publications',
    snapshots: 'portfolio-snapshots'
  });

  assert.ok(
    !Object.values(ENGINEERING_COLLECTIONS)
      .includes('logs')
  );
});

test('does not create drafts for unapproved projects', () => {
  assert.throws(
    () => createEngineeringProjectDraft('unknown'),
    /ENGINEERING_PROJECT_NOT_ALLOWED/
  );
});
