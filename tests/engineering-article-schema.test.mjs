import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINEERING_PROJECTS
} from '../lib/engineering/project-registry.js';

import {
  ARTICLE_TYPES,
  ARTICLE_LIMITS,
  createEngineeringArticleDraft,
  validateEngineeringArticleDraft,
  assessArticleCompleteness
} from '../lib/engineering/article-schema.js';

function draft() {
  return createEngineeringArticleDraft(
    'web-audio'
  );
}

function completeDraft() {
  const article = draft();

  article.editorial.pt = {
    title: 'Processamento de áudio no navegador',
    summary: 'Estudo de caso sobre Web Audio.',
    markdown: '## Arquitetura\n\nConteúdo técnico.'
  };

  article.editorial.en = {
    title: 'Browser audio processing',
    summary: 'A Web Audio engineering case study.',
    markdown: '## Architecture\n\nTechnical content.'
  };

  return article;
}

test('creates a draft for every authorized project', () => {
  for (const project of ENGINEERING_PROJECTS) {
    const article =
      createEngineeringArticleDraft(project.id);

    assert.equal(article.projectId, project.id);
    assert.equal(article.revision, 1);
    assert.equal(article.status, 'draft');
    assert.equal(article.evidenceReference, null);

    assert.deepEqual(
      validateEngineeringArticleDraft(article),
      article
    );
  }
});

test('generates independent article identities', () => {
  const first = draft();
  const second = draft();

  assert.notEqual(first.articleId, second.articleId);

  first.editorial.pt.title = 'First article';

  assert.equal(second.editorial.pt.title, '');
});

test('supports all approved content types', () => {
  for (const type of ARTICLE_TYPES) {
    const article =
      createEngineeringArticleDraft(
        'case-studies',
        type
      );

    assert.equal(article.contentType, type);
  }
});

test('rejects unauthorized projects', () => {
  assert.throws(
    () => createEngineeringArticleDraft(
      'rqs-daw-frontend'
    ),
    /ENGINEERING_PROJECT_NOT_ALLOWED/
  );
});

test('rejects unknown content types', () => {
  assert.throws(
    () => createEngineeringArticleDraft(
      'web-audio',
      'unknown'
    ),
    /ENGINEERING_INVALID_ARTICLE_TYPE/
  );
});

test('rejects invalid article identities', () => {
  const article = draft();

  article.articleId = '../external';

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_ID/
  );
});

test('enforces the expected document identity', () => {
  assert.throws(
    () => validateEngineeringArticleDraft(
      draft(),
      draft().articleId
    ),
    /ENGINEERING_ARTICLE_ID_MISMATCH/
  );
});

test('rejects unsupported article schema versions', () => {
  assert.throws(
    () => validateEngineeringArticleDraft({
      ...draft(),
      schemaVersion: 99
    }),
    /ENGINEERING_UNSUPPORTED_ARTICLE_SCHEMA/
  );
});

test('rejects invalid revision numbers', () => {
  for (const revision of [
    0, -1, 1.5, '1', Infinity
  ]) {
    assert.throws(
      () => validateEngineeringArticleDraft({
        ...draft(),
        revision
      }),
      /ENGINEERING_INVALID_ARTICLE_REVISION/
    );
  }
});

test('rejects unknown fields and caller supplied HTML', () => {
  assert.throws(
    () => validateEngineeringArticleDraft({
      ...draft(),
      approved: true
    }),
    /ENGINEERING_INVALID_ARTICLE_SCHEMA/
  );

  const article = draft();

  article.editorial.pt.html = '<p>Injected HTML</p>';

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_LANGUAGE/
  );
});

test('does not permit approval or publication through draft schema', () => {
  for (const status of [
    'approved',
    'published',
    'in-review'
  ]) {
    assert.throws(
      () => validateEngineeringArticleDraft({
        ...draft(),
        status
      }),
      /ENGINEERING_ARTICLE_NOT_DRAFT/
    );
  }
});

test('requires both language structures', () => {
  const article = draft();

  delete article.editorial.en;

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_EDITORIAL/
  );
});

test('allows an incomplete bilingual draft', () => {
  const article = draft();

  article.editorial.pt.title = 'Estudo técnico';

  assert.doesNotThrow(
    () => validateEngineeringArticleDraft(article)
  );

  const result =
    assessArticleCompleteness(article);

  assert.equal(result.bilingualComplete, false);

  assert.deepEqual(
    result.languages.pt.missing,
    ['summary', 'markdown']
  );

  assert.deepEqual(
    result.languages.en.missing,
    ['title', 'summary', 'markdown']
  );
});

test('rejects unsafe title markup', () => {
  const article = draft();

  article.editorial.pt.title =
    '<script>alert(1)</script>';

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_TITLE/
  );
});

test('enforces editorial size limits', () => {
  const article = draft();

  article.editorial.en.markdown =
    'a'.repeat(ARTICLE_LIMITS.markdown + 1);

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_MARKDOWN/
  );
});

test('preserves Markdown formatting and source text', () => {
  const article = draft();

  const markdown =
    '## Heading\n\n- List\n\n```js\nconst n = 1;\n```\n';

  article.editorial.en.markdown = markdown;

  const result =
    validateEngineeringArticleDraft(article);

  assert.equal(
    result.editorial.en.markdown,
    markdown
  );
});

test('rejects invalid Markdown control characters', () => {
  const article = draft();

  article.editorial.pt.markdown =
    'Invalid\u0000content';

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_MARKDOWN/
  );
});

test('allows a structurally valid evidence reference', () => {
  const article = draft();

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: null
  };

  const result =
    validateEngineeringArticleDraft(article);

  assert.deepEqual(
    result.evidenceReference,
    article.evidenceReference
  );

  assert.equal(result.status, 'draft');
});

test('rejects malformed evidence references', () => {
  const article = draft();

  article.evidenceReference = {
    commitSha: 'main',
    releaseTag: null
  };

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_EVIDENCE_SHA/
  );
});

test('rejects unsafe release tag references', () => {
  const article = draft();

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: '../external'
  };

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_RELEASE_TAG/
  );
});

test('does not accept fabricated verification metadata', () => {
  const article = draft();

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: null,
    verified: true
  };

  assert.throws(
    () => validateEngineeringArticleDraft(article),
    /ENGINEERING_INVALID_ARTICLE_EVIDENCE/
  );
});

test('completeness does not constitute editorial approval', () => {
  const article = completeDraft();

  const result =
    assessArticleCompleteness(article);

  assert.equal(result.bilingualComplete, true);
  assert.equal(result.evidenceReferencePresent, false);

  assert.equal(article.status, 'draft');

  assert.equal(
    Object.hasOwn(result, 'publishAllowed'),
    false
  );
});

test('validation does not mutate the article', () => {
  const article = completeDraft();

  const original = structuredClone(article);

  const validated =
    validateEngineeringArticleDraft(article);

  validated.editorial.pt.title = 'Changed';

  assert.deepEqual(article, original);
});
