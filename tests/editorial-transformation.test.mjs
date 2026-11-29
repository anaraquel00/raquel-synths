import test from 'node:test';
import assert from 'node:assert/strict';

import {
  renderEditorialHtml,
  plainTextToBlocks
} from '../lib/editorial/html-renderer.js';

const render = blocks =>
  renderEditorialHtml(blocks).content;

test('preserves paragraphs and Unicode', () => {
  const html = render([
    {
      type: 'paragraph',
      content: 'Olá, Nicole! 💙'
    },
    {
      type: 'paragraph',
      content: 'Engineering & Música'
    }
  ]);

  assert.match(html, /<p>Olá, Nicole! 💙<\/p>/u);
  assert.match(html, /Engineering &amp; Música/u);
});

test('preserves line breaks', () => {
  const html = render(
    plainTextToBlocks('Linha 1\nLinha 2\n\nOutro parágrafo')
  );

  assert.match(html, /Linha 1<br\s*\/?>Linha 2/);
  assert.match(html, /<p>Outro parágrafo<\/p>/);
});

test('preserves headings', () => {
  const html = render([
    { type: 'heading', level: 2, content: 'Título' },
    { type: 'heading', level: 3, content: 'Subtítulo' }
  ]);

  assert.match(html, /<h2>Título<\/h2>/);
  assert.match(html, /<h3>Subtítulo<\/h3>/);
});

test('preserves character dialogue and emphasis', () => {
  const html = render([
    {
      type: 'paragraph',
      content: [
        { text: 'Nicole: ', bold: true },
        { text: 'Bom dia! 💙', italic: true }
      ]
    }
  ]);

  assert.match(html, /<strong>Nicole: <\/strong>/);
  assert.match(html, /<em>Bom dia! 💙<\/em>/u);
});

test('preserves ordered and unordered lists', () => {
  const html = render([
    {
      type: 'list',
      ordered: false,
      items: ['Alpha', 'Beta']
    },
    {
      type: 'list',
      ordered: true,
      items: ['First', 'Second']
    }
  ]);

  assert.match(html, /<ul><li>Alpha<\/li>/);
  assert.match(html, /<ol><li>First<\/li>/);
});

test('preserves tables and header cells', () => {
  const html = render([
    {
      type: 'table',
      header: true,
      rows: [
        ['Gate', 'Status'],
        ['02A', 'PASS']
      ]
    }
  ]);

  assert.match(html, /<thead>/);
  assert.match(html, /<th>Gate<\/th>/);
  assert.match(html, /<td>PASS<\/td>/);
});

test('preserves code without interpreting markup', () => {
  const html = render([
    {
      type: 'code',
      text: 'if (a < b) {\n  return true;\n}'
    }
  ]);

  assert.match(html, /<pre><code>/);
  assert.match(html, /a &lt; b/);
  assert.match(html, /\n  return true;/);
});

test('preserves blockquotes', () => {
  const html = render([
    {
      type: 'quote',
      content: 'Evidence-based engineering.'
    }
  ]);

  assert.match(
    html,
    /<blockquote><p>Evidence-based engineering/
  );
});

test('accepts safe HTTPS links', () => {
  const html = render([
    {
      type: 'paragraph',
      content: [
        {
          text: 'Documentation',
          href: 'https://example.com/docs'
        }
      ]
    }
  ]);

  assert.match(html, /href="https:\/\/example.com\/docs"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('rejects unsafe links', () => {
  for (const href of [
    'javascript:alert(1)',
    'data:text/html,test',
    '//example.com',
    'https://user:password@example.com'
  ]) {
    assert.throws(
      () => render([
        {
          type: 'paragraph',
          content: [{ text: 'Link', href }]
        }
      ]),
      /EDITORIAL_INVALID_LINK/
    );
  }
});

test('escapes active HTML embedded in plain text', () => {
  const html = render([
    {
      type: 'paragraph',
      content: '<script>alert(1)</script>'
    }
  ]);

  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('rejects unsupported editorial blocks', () => {
  assert.throws(
    () => render([{ type: 'unknown' }]),
    /EDITORIAL_UNSUPPORTED_BLOCK/
  );
});

test('rejects empty documents', () => {
  assert.throws(
    () => render([]),
    /EDITORIAL_EMPTY_CONTENT/
  );

  assert.throws(
    () => plainTextToBlocks('   '),
    /EDITORIAL_EMPTY_CONTENT/
  );
});

test('returns existing sanitizer diagnostics', () => {
  const result = renderEditorialHtml([
    {
      type: 'paragraph',
      content: 'System Logs editorial content.'
    }
  ]);

  assert.equal(
    result.diagnostic.publishAllowed,
    'YES'
  );

  assert.equal(
    result.diagnostic.sourceFormat,
    'HTML'
  );
});
