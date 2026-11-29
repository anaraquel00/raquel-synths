import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SYSTEM_LOG_HEADERS,
  REQUIRED_SYSTEM_LOG_HEADERS,
  extractSystemLogSections,
  systemLogSectionText,
  resolveSystemLogTechSections
} from '../lib/editorial/system-log-sections.js';

function run(content, textStyle = {}) {
  return {
    textRun: { content, textStyle }
  };
}

function paragraph(...elements) {
  return {
    paragraph: { elements }
  };
}

function line(text) {
  return paragraph(run(text + '\n'));
}

function document() {
  return [
    { sectionBreak: {} },

    line('DATE'),
    line('2026-11-27'),

    line('IMAGE'),
    line('https://example.com/cover.png'),

    line('TYPE'),
    line('SYSTEM LOG'),

    line('PT TITLE'),
    line('Novo protocolo'),

    line('PT DESCRIPTION'),
    line('Validação editorial.'),

    line('PT TECH CONTENT'),

    paragraph(
      run('Nicole: ', { bold: true }),
      run('Bom dia! 💙\n')
    ),

    line('PT JONAH COMMENT'),

    paragraph(
      run('JONAH MODE // COMMENT:', {
        bold: true
      }),
      run('\n')
    ),

    line('Comentário preservado.'),

    line('---'),

    line('EN TITLE'),
    line('New protocol'),

    line('EN DESCRIPTION'),
    line('Editorial validation.'),

    line('EN TECH CONTENT'),

    line('<p><strong>Nicole:</strong> Good morning!</p>'),

    line('EN JONAH COMMENT'),
    line('Comment preserved.'),

    line('SLUG EN'),
    line('new-protocol')
  ];
}

test('preserves the existing header contract', () => {
  assert.equal(SYSTEM_LOG_HEADERS.length, 17);

  assert.equal(
    REQUIRED_SYSTEM_LOG_HEADERS.length,
    8
  );

  const sections = extractSystemLogSections(
    document()
  );

  assert.equal(
    Object.keys(sections).length,
    17
  );
});

test('extracts date and image without HTML conversion', () => {
  const sections = extractSystemLogSections(
    document()
  );

  assert.equal(
    systemLogSectionText(sections.DATE),
    '2026-11-27'
  );

  assert.equal(
    systemLogSectionText(sections.IMAGE),
    'https://example.com/cover.png'
  );
});

test('preserves Portuguese and English titles', () => {
  const sections = extractSystemLogSections(
    document()
  );

  assert.equal(
    systemLogSectionText(sections['PT TITLE']),
    'Novo protocolo'
  );

  assert.equal(
    systemLogSectionText(sections['EN TITLE']),
    'New protocol'
  );
});

test('preserves native text styles during extraction', () => {
  const sections = extractSystemLogSections(
    document()
  );

  const firstRun =
    sections['PT TECH CONTENT'][0]
      .paragraph.elements[0].textRun;

  assert.equal(firstRun.content, 'Nicole: ');
  assert.equal(firstRun.textStyle.bold, true);
});

test('resolves different PT and EN formats independently', () => {
  const result = resolveSystemLogTechSections(
    document()
  );

  assert.equal(
    result.pt.inputFormat,
    'native-rich-text'
  );

  assert.equal(
    result.en.inputFormat,
    'legacy-html'
  );

  assert.match(
    result.pt.content,
    /<strong>Nicole: <\/strong>Bom dia! 💙/u
  );

  assert.equal(
    result.en.content,
    '<p><strong>Nicole:</strong> Good morning!</p>'
  );
});

test('preserves Jonah comments and their styles', () => {
  const sections = extractSystemLogSections(
    document()
  );

  const comment =
    sections['PT JONAH COMMENT'][0]
      .paragraph.elements[0].textRun;

  assert.equal(comment.textStyle.bold, true);

  assert.equal(
    systemLogSectionText(
      sections['PT JONAH COMMENT']
    ),
    'JONAH MODE // COMMENT:\nComentário preservado.'
  );

  assert.equal(
    systemLogSectionText(
      sections['EN JONAH COMMENT']
    ),
    'Comment preserved.'
  );
});

test('preserves recognized optional metadata', () => {
  const sections = extractSystemLogSections(
    document()
  );

  assert.equal(
    systemLogSectionText(sections.TYPE),
    'SYSTEM LOG'
  );

  assert.equal(
    systemLogSectionText(sections['SLUG EN']),
    'new-protocol'
  );

  assert.deepEqual(sections.CATEGORY, []);
});

test('rejects duplicate headers', () => {
  assert.throws(
    () => extractSystemLogSections([
      ...document(),
      line('PT TITLE'),
      line('Duplicated title')
    ]),
    /DUPLICATE_HEADER:PT TITLE/
  );
});

test('rejects content before the first header', () => {
  assert.throws(
    () => extractSystemLogSections([
      line('Unexpected introduction'),
      ...document()
    ]),
    /CONTENT_BEFORE_HEADER/
  );
});

test('rejects missing required editorial content', () => {
  assert.throws(
    () => extractSystemLogSections([
      line('DATE'),
      line('2026-11-27')
    ]),
    /MISSING_REQUIRED_HEADERS/
  );
});

test('rejects markers embedded inside a paragraph', () => {
  assert.throws(
    () => extractSystemLogSections([
      ...document(),
      paragraph(run(
        'Text\nPT TITLE\nUnexpected title\n'
      ))
    ]),
    /SYSTEM_LOG_HEADER_NOT_STANDALONE/
  );
});

test('preserves tables inside technical sections', () => {
  const source = document();

  const position = source.findIndex(element =>
    element.paragraph?.elements[0]
      ?.textRun?.content === 'PT JONAH COMMENT\n'
  );

  const table = {
    table: {
      tableRows: [
        {
          tableCells: [
            { content: [line('Gate')] },
            { content: [line('PASS')] }
          ]
        }
      ]
    }
  };

  source.splice(position, 0, table);

  const result = resolveSystemLogTechSections(
    source
  );

  assert.ok(
    result.sections['PT TECH CONTENT']
      .includes(table)
  );

  assert.match(
    result.pt.content,
    /<td>PASS<\/td>/
  );
});

test('rejects structural content in scalar fields', () => {
  assert.throws(
    () => systemLogSectionText([
      { table: {} }
    ]),
    /SYSTEM_LOG_SCALAR_STRUCTURE_UNSUPPORTED/
  );
});

test('extraction never mutates the original document', () => {
  const source = document();

  const before = structuredClone(source);

  resolveSystemLogTechSections(source);

  assert.deepEqual(source, before);
});
