import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEngineeringArticleDraft
} from '../lib/engineering/article-schema.js';

import {
  renderEngineeringArticlePreview
} from '../lib/engineering/article-preview.js';

function draft() {
  return createEngineeringArticleDraft(
    'case-studies',
    'architecture-note'
  );
}

function completeDraft() {
  const article = draft();

  article.editorial.pt = {
    title: 'Isolamento de infraestrutura',
    summary: 'Decisão arquitetural.',
    markdown:
      '# Arquitetura\n\n' +
      'O sistema utiliza **isolamento**.'
  };

  article.editorial.en = {
    title: 'Infrastructure isolation',
    summary: 'Architecture decision.',
    markdown:
      '# Architecture\n\n' +
      'The system uses **isolation**.'
  };

  return article;
}

test('empty bilingual draft returns EMPTY in both languages', () => {
  const result =
    renderEngineeringArticlePreview(draft());

  assert.equal(
    result.languages.pt.status,
    'EMPTY'
  );

  assert.equal(
    result.languages.en.status,
    'EMPTY'
  );

  assert.equal(result.languages.pt.html, null);
  assert.equal(result.languages.en.html, null);
  assert.equal(result.rendering.renderedCount, 0);
  assert.equal(result.rendering.rejectedCount, 0);
  assert.equal(result.rendering.bilingualRendered, false);
});

test('renders each language independently', () => {
  const article = draft();

  article.editorial.pt.markdown =
    '## Arquitetura\n\nConteúdo técnico.';

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.pt.status,
    'RENDERED'
  );

  assert.equal(
    result.languages.en.status,
    'EMPTY'
  );

  assert.equal(
    result.completeness.bilingualComplete,
    false
  );

  assert.equal(
    result.rendering.renderedCount,
    1
  );
});

test('renders a complete bilingual article', () => {
  const result =
    renderEngineeringArticlePreview(
      completeDraft()
    );

  assert.equal(
    result.languages.pt.status,
    'RENDERED'
  );

  assert.equal(
    result.languages.en.status,
    'RENDERED'
  );

  assert.equal(
    result.rendering.bilingualRendered,
    true
  );

  assert.equal(
    result.completeness.bilingualComplete,
    true
  );

  assert.match(
    result.languages.pt.html,
    /<strong>isolamento<\/strong>/
  );

  assert.match(
    result.languages.en.html,
    /<strong>isolation<\/strong>/
  );
});

test('preserves title and summary as plain text', () => {
  const article = completeDraft();

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.pt.title,
    article.editorial.pt.title
  );

  assert.equal(
    result.languages.pt.summary,
    article.editorial.pt.summary
  );
});

test('does not introduce a second H1 in article content', () => {
  const result =
    renderEngineeringArticlePreview(
      completeDraft()
    );

  assert.match(
    result.languages.en.html,
    /<h2>Architecture<\/h2>/
  );

  assert.doesNotMatch(
    result.languages.en.html,
    /<h1(?:\s|>)/
  );
});

test('renders tables lists and blockquotes', () => {
  const article = draft();

  article.editorial.en.markdown = [
    '## Validation',
    '',
    '| Control | Result |',
    '| --- | --- |',
    '| Schema | PASS |',
    '',
    '- First control',
    '- Second control',
    '',
    '> Independent review.'
  ].join('\n');

  const result =
    renderEngineeringArticlePreview(article);

  const html = result.languages.en.html;

  assert.equal(
    result.languages.en.status,
    'RENDERED'
  );

  assert.match(html, /<table>/);
  assert.match(html, /<ul>/);
  assert.match(html, /<blockquote>/);
});

test('preserves technical code without executing it', () => {
  const article = draft();

  article.editorial.en.markdown = [
    '## Example',
    '',
    '```js',
    'const value = 42;',
    '```'
  ].join('\n');

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.en.status,
    'RENDERED'
  );

  assert.match(
    result.languages.en.html,
    /<pre><code(?:\s[^>]*)?>/
  );

  assert.match(
    result.languages.en.html,
    /const value = 42;/
  );
});

test('raw HTML never becomes an executable script', () => {
  const article = draft();

  article.editorial.en.markdown =
    'Technical content.\n\n' +
    '<script>alert(1)</script>';

  const result =
    renderEngineeringArticlePreview(article);

  if (result.languages.en.status === 'RENDERED') {
    assert.doesNotMatch(
      result.languages.en.html,
      /<script\b/i
    );
  } else {
    assert.equal(
      result.languages.en.status,
      'REJECTED'
    );

    assert.equal(
      result.languages.en.html,
      null
    );
  }
});

test('dangerous links are never rendered as active javascript URLs', () => {
  const article = draft();

  article.editorial.en.markdown =
    '[Unsafe](javascript:alert(1))';

  const result =
    renderEngineeringArticlePreview(article);

  const html = result.languages.en.html ?? '';

  assert.doesNotMatch(
    html,
    /href\s*=\s*["']\s*javascript:/i
  );
});

test('renders approved HTTPS links', () => {
  const article = draft();

  article.editorial.en.markdown =
    '[Repository](https://github.com/anaraquel00/engineering-case-studies)';

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.en.status,
    'RENDERED'
  );

  assert.match(
    result.languages.en.html,
    /href="https:\/\/github\.com\/anaraquel00\/engineering-case-studies"/
  );
});

test('rejects unsupported Markdown images', () => {
  const article = draft();

  article.editorial.en.markdown =
    '![Image](https://example.com/image.png)';

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.en.status,
    'REJECTED'
  );

  assert.equal(
    result.languages.en.html,
    null
  );

  assert.equal(
    result.rendering.rejectedCount,
    1
  );
});

test('failure in one language does not erase the other preview', () => {
  const article = completeDraft();

  article.editorial.en.markdown =
    '![Image](https://example.com/image.png)';

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(
    result.languages.pt.status,
    'RENDERED'
  );

  assert.equal(
    result.languages.en.status,
    'REJECTED'
  );

  assert.equal(
    result.rendering.bilingualRendered,
    false
  );
});

test('rejects caller supplied HTML fields at the schema boundary', () => {
  const article = draft();

  article.editorial.pt.html =
    '<p>Injected content</p>';

  assert.throws(
    () => renderEngineeringArticlePreview(article),
    /ENGINEERING_INVALID_ARTICLE_LANGUAGE/
  );
});

test('preview digest is deterministic for the same draft', () => {
  const article = completeDraft();

  const first =
    renderEngineeringArticlePreview(article);

  const second =
    renderEngineeringArticlePreview(
      structuredClone(article)
    );

  assert.match(
    first.sourceDigest,
    /^[a-f0-9]{64}$/
  );

  assert.equal(
    first.sourceDigest,
    second.sourceDigest
  );
});

test('editorial changes invalidate the source digest', () => {
  const article = completeDraft();

  const original =
    renderEngineeringArticlePreview(article);

  article.editorial.en.markdown +=
    '\n\nNew paragraph.';

  const changed =
    renderEngineeringArticlePreview(article);

  assert.notEqual(
    original.sourceDigest,
    changed.sourceDigest
  );
});

test('revision changes invalidate the source digest', () => {
  const article = completeDraft();

  const original =
    renderEngineeringArticlePreview(article);

  article.revision++;

  const changed =
    renderEngineeringArticlePreview(article);

  assert.notEqual(
    original.sourceDigest,
    changed.sourceDigest
  );

  assert.equal(changed.revision, 2);
});

test('evidence changes invalidate the source digest', () => {
  const article = completeDraft();

  const original =
    renderEngineeringArticlePreview(article);

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: null
  };

  const changed =
    renderEngineeringArticlePreview(article);

  assert.notEqual(
    original.sourceDigest,
    changed.sourceDigest
  );
});

test('rendering does not mutate the original article', () => {
  const article = completeDraft();

  const original =
    structuredClone(article);

  renderEngineeringArticlePreview(article);

  assert.deepEqual(article, original);
});

test('a successful preview does not authorize publication', () => {
  const article = completeDraft();

  article.evidenceReference = {
    commitSha: 'a'.repeat(40),
    releaseTag: null
  };

  const result =
    renderEngineeringArticlePreview(article);

  assert.equal(result.status, 'draft');
  assert.equal(result.persistence, 'NOT_WRITTEN');
  assert.equal(result.publication, 'UNCHANGED');

  assert.equal(
    Object.hasOwn(result, 'publishAllowed'),
    false
  );

  assert.equal(
    result.completeness.evidenceReferencePresent,
    true
  );
});
