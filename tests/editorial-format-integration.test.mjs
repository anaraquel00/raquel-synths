import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseStructuredSystemLogDocument
} from '../lib/editorial/system-log-import.js';

import {
  resolveSystemLogTechSections
} from '../lib/editorial/system-log-sections.js';

function line(text) {
  return {
    paragraph: {
      elements: [{
        textRun: {
          content: text + '\n'
        }
      }]
    }
  };
}

function fixture(
  ptTech,
  {
    description = ['Descrição editorial.'],
    jonah = ['Comentário editorial.']
  } = {}
) {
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
      ...description,
      'PT TECH CONTENT',
      ...ptTech,
      'PT JONAH COMMENT',
      ...jonah,
      'EN TITLE',
      'New protocol',
      'EN DESCRIPTION',
      'Editorial description.',
      'EN TECH CONTENT',
      '<p>Legacy English content.</p>'
    ].map(line)
  };
}

function parse(ptTech, options) {
  return parseStructuredSystemLogDocument(
    fixture(ptTech, options)
  );
}

test('imports the Engineering Update Markdown example', () => {
  const result = parse([
    'FORMAT: MARKDOWN',
    '# Engineering Update',
    '',
    '**GATE 03A:** PASS',
    '',
    'A integração foi concluída.',
    '',
    '| Teste | Status |',
    '|---|---|',
    '| Segurança | PASS |',
    '| Importação | PASS |'
  ]);

  const html = result.pt.techContent;

  assert.match(
    html,
    /<h2>Engineering Update<\/h2>/
  );

  assert.match(
    html,
    /<strong>GATE 03A:<\/strong>/
  );

  assert.match(html, /<table>/);
  assert.match(html, /<td>Segurança<\/td>/u);

  assert.doesNotMatch(html, /FORMAT: MARKDOWN/);

  assert.equal(
    result.en.techContent,
    '<p>Legacy English content.</p>'
  );
});

test('does not interpret Markdown automatically', () => {
  const result = parse([
    '**Literal asterisks**'
  ]);

  assert.match(
    result.pt.techContent,
    /\*\*Literal asterisks\*\*/
  );
});

test('explicit native mode escapes literal HTML', () => {
  const result = parse([
    'FORMAT: NATIVE',
    '<p>Literal HTML</p>'
  ]);

  assert.match(
    result.pt.techContent,
    /&lt;p&gt;Literal HTML&lt;\/p&gt;/
  );
});

test('explicit legacy mode preserves mixed text and HTML', () => {
  const result = parse([
    'FORMAT: LEGACY HTML',
    'Editorial introduction',
    '<p>Technical content.</p>'
  ]);

  assert.match(
    result.pt.techContent,
    /Editorial introduction/
  );

  assert.match(
    result.pt.techContent,
    /<p>Technical content.<\/p>/
  );
});

test('preserves Markdown horizontal rules', () => {
  const result = parse([
    'FORMAT: MARKDOWN',
    'First paragraph',
    '',
    '---',
    '',
    'Second paragraph'
  ]);

  assert.match(
    result.pt.techContent,
    /<hr\s*\/?>/
  );
});

test('preserves editorial markers inside fenced code', () => {
  const result = parse([
    'FORMAT: MARKDOWN',
    '```text',
    'PT TITLE',
    '---',
    'EN TECH CONTENT',
    '```'
  ]);

  assert.match(
    result.pt.techContent,
    /<pre><code>/
  );

  assert.match(
    result.pt.techContent,
    /PT TITLE\n---\nEN TECH CONTENT/
  );

  assert.equal(
    result.pt.title,
    'Novo protocolo'
  );
});

test('rejects an unclosed Markdown code fence', () => {
  assert.throws(
    () => parse([
      'FORMAT: MARKDOWN',
      '```text',
      'Unclosed code'
    ]),
    /MARKDOWN_UNCLOSED_FENCE/
  );
});

test('rejects unknown explicit formats', () => {
  assert.throws(
    () => parse([
      'FORMAT: UNKNOWN',
      'Editorial content'
    ]),
    /SYSTEM_LOG_INVALID_FORMAT_DIRECTIVE/
  );
});

test('rejects conflicting format declarations', () => {
  const document = fixture([
    'FORMAT: MARKDOWN',
    '**Content**'
  ]);

  assert.throws(
    () => resolveSystemLogTechSections(
      document.content,
      document.lists,
      { pt: 'legacy-html' }
    ),
    /SYSTEM_LOG_FORMAT_CONFLICT/
  );
});

test('allows inline Markdown in descriptions', () => {
  const result = parse(
    ['Conteúdo técnico.'],
    {
      description: [
        'FORMAT: MARKDOWN',
        '**Important:** editorial description.'
      ]
    }
  );

  assert.match(
    result.pt.description,
    /<strong>Important:<\/strong>/
  );

  assert.doesNotMatch(
    result.pt.description,
    /<p>/
  );
});

test('allows formatted Markdown Jonah comments', () => {
  const result = parse(
    ['Conteúdo técnico.'],
    {
      jonah: [
        'FORMAT: MARKDOWN',
        '**JONAH MODE // COMMENT:**',
        '',
        '> Production preserved.'
      ]
    }
  );

  assert.match(
    result.pt.jonahComment,
    /<strong>JONAH MODE \/\/ COMMENT:<\/strong>/
  );

  assert.match(
    result.pt.jonahComment,
    /<blockquote>/
  );
});

test('rejects unsupported tables in descriptions', () => {
  assert.throws(
    () => parse(
      ['Technical content.'],
      {
        description: [
          'FORMAT: MARKDOWN',
          '| Gate | Status |',
          '|---|---|',
          '| 03B3 | PASS |'
        ]
      }
    ),
    /SYSTEM_LOG_FIELD_FORMAT_UNSUPPORTED/
  );
});

test('rejects empty explicit formatting sections', () => {
  assert.throws(
    () => parse(
      ['Technical content.'],
      {
        jonah: ['FORMAT: MARKDOWN']
      }
    ),
    /SYSTEM_LOG_EXPLICIT_FORMAT_EMPTY/
  );
});

test('rejects native structural objects inside Markdown', () => {
  const document = fixture([
    'FORMAT: MARKDOWN',
    'Technical content.'
  ]);

  const position = document.content.findIndex(
    element =>
      element.paragraph.elements[0]
        .textRun.content === 'PT JONAH COMMENT\n'
  );

  document.content.splice(position, 0, {
    table: {
      tableRows: []
    }
  });

  assert.throws(
    () => parseStructuredSystemLogDocument(document),
    /MARKDOWN_NATIVE_STRUCTURE_UNSUPPORTED/
  );
});

test('preserves the existing persisted payload shape', () => {
  const result = parse([
    'FORMAT: MARKDOWN',
    '**Engineering validation.**'
  ]);

  assert.deepEqual(
    Object.keys(result).sort(),
    ['date', 'en', 'image', 'pt']
  );

  assert.deepEqual(
    Object.keys(result.pt).sort(),
    [
      'description',
      'jonahComment',
      'techContent',
      'techContentDiagnostic',
      'title'
    ]
  );

  assert.doesNotMatch(
    JSON.stringify(result),
    /FORMAT: MARKDOWN/
  );
});
