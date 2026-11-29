import test from 'node:test';
import assert from 'node:assert/strict';

import {
  renderEditorialMarkdown
} from '../lib/editorial/markdown-renderer.js';

const render = value =>
  renderEditorialMarkdown(value).content;

test('preserves Unicode and inline formatting', () => {
  const html = render(
    '**Nicole:** — *Bom dia!* 💙'
  );

  assert.match(html, /<strong>Nicole:<\/strong>/);
  assert.match(html, /<em>Bom dia!<\/em>/);
  assert.match(html, /💙/u);
});

test('reserves H1 for the page title', () => {
  const html = render('# Title\n\n## Subtitle');

  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /<h3>Subtitle<\/h3>/);
  assert.doesNotMatch(html, /<h1>/);
});

test('preserves nested lists', () => {
  const html = render(
    '- Parent\n  - Child\n  - Another child'
  );

  assert.equal(
    (html.match(/<ul>/g) || []).length,
    2
  );
});

test('renders Markdown tables', () => {
  const html = render(
    '| Gate | Status |\n' +
    '| --- | --- |\n' +
    '| 03A | PASS |'
  );

  assert.match(html, /<table>/);
  assert.match(html, /<th>Gate<\/th>/);
  assert.match(html, /<td>PASS<\/td>/);
});

test('preserves fenced code without interpreting HTML', () => {
  const html = render(
    '```javascript\n' +
    'if (a < b) return true;\n' +
    '```'
  );

  assert.match(html, /<pre><code>/);
  assert.match(html, /a &lt; b/);
});

test('renders editorial blockquotes', () => {
  const html = render('> Production preserved.');

  assert.match(html, /<blockquote>/);
  assert.match(html, /Production preserved/);
});

test('escapes raw active HTML', () => {
  const html = render(
    '<script>alert(1)</script>'
  );

  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('permits safe HTTPS links', () => {
  const html = render(
    '[Documentation](https://example.com/docs)'
  );

  assert.match(
    html,
    /href="https:\/\/example.com\/docs"/
  );

  assert.match(html, /rel="noopener noreferrer"/);
});

test('does not activate unsafe links', () => {
  for (const value of [
    '[Unsafe](javascript:alert)',
    '[Unsafe](data:text/html,test)',
    '[Unsafe](file:///etc/passwd)',
    '[Unsafe](https://user:pass@example.com)'
  ]) {
    const html = render(value);

    assert.doesNotMatch(html, /<a\b/);
  }
});

test('rejects embedded Markdown images', () => {
  assert.throws(
    () => render(
      '![Cover](https://example.com/image.png)'
    ),
    /EDITORIAL_MARKDOWN_IMAGE_UNSUPPORTED/
  );
});

test('rejects empty or oversized Markdown', () => {
  assert.throws(
    () => render('   '),
    /EDITORIAL_EMPTY_MARKDOWN/
  );

  assert.throws(
    () => render('a'.repeat(200001)),
    /EDITORIAL_MARKDOWN_TOO_LARGE/
  );
});

test('returns compatible editorial diagnostics', () => {
  const result = renderEditorialMarkdown(
    'Engineering documentation.'
  );

  assert.equal(result.inputFormat, 'markdown');

  assert.equal(
    result.diagnostic.sourceFormat,
    'HTML'
  );

  assert.equal(
    result.diagnostic.publishAllowed,
    'YES'
  );
});
