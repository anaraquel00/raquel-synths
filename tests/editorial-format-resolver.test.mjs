import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveEditorialSection
} from '../lib/editorial/format-resolver.js';

import {
  sanitizeEditorialHtml
} from '../lib/system-logs/editorial-html.js';

function run(content, textStyle = {}) {
  return {
    textRun: {
      content,
      textStyle
    }
  };
}

function paragraph(...elements) {
  return {
    paragraph: {
      elements
    }
  };
}

const resolve = (
  content,
  mode = 'auto'
) => resolveEditorialSection(
  content,
  {},
  mode
);

test('legacy HTML matches existing sanitizer exactly', () => {
  const source =
    '<h2>Mansão no Campo</h2>\n' +
    '<p><strong>Nicole:</strong> Bom dia! 💙</p>';

  const result = resolve([
    paragraph(run(source + '\n'))
  ]);

  const expected = sanitizeEditorialHtml(source);

  assert.equal(result.inputFormat, 'legacy-html');
  assert.equal(result.content, expected.content);
  assert.deepEqual(
    result.diagnostic,
    expected.diagnostic
  );
});

test('native rich text is converted automatically', () => {
  const result = resolve([
    paragraph(
      run('Nicole: ', { bold: true }),
      run('Bom dia! 💙\n')
    )
  ]);

  assert.equal(
    result.inputFormat,
    'native-rich-text'
  );

  assert.match(
    result.content,
    /<strong>Nicole: <\/strong>/u
  );
});

test('PT and EN can use independent formats', () => {
  const pt = resolve([
    paragraph(
      run('<p>Olá, Nicole!</p>\n')
    )
  ]);

  const en = resolve([
    paragraph(
      run('Hello, Nicole!\n')
    )
  ]);

  assert.equal(pt.inputFormat, 'legacy-html');
  assert.equal(en.inputFormat, 'native-rich-text');
  assert.equal(pt.content, '<p>Olá, Nicole!</p>');
  assert.equal(en.content, '<p>Hello, Nicole!</p>');
});

test('explicit native mode preserves literal HTML examples', () => {
  const result = resolve([
    paragraph(
      run('<p>Example HTML</p>\n')
    )
  ], 'native-rich-text');

  assert.equal(
    result.inputFormat,
    'native-rich-text'
  );

  assert.match(
    result.content,
    /&lt;p&gt;Example HTML&lt;\/p&gt;/
  );
});

test('ambiguous mixed text requires explicit resolution', () => {
  assert.throws(
    () => resolve([
      paragraph(
        run('Example: <strong>text</strong>\n')
      )
    ]),
    /EDITORIAL_FORMAT_AMBIGUOUS/
  );
});

test('explicit legacy mode supports text before HTML', () => {
  const source =
    'Editorial introduction\n' +
    '<p>Technical content.</p>';

  const result = resolve([
    paragraph(run(source + '\n'))
  ], 'legacy-html');

  assert.equal(
    result.content,
    sanitizeEditorialHtml(source).content
  );
});

function table() {
  return {
    table: {
      tableRows: [
        {
          tableCells: [
            {
              content: [
                paragraph(run('Gate\n'))
              ]
            },
            {
              content: [
                paragraph(run('PASS\n'))
              ]
            }
          ]
        }
      ]
    }
  };
}

test('mixed legacy HTML and native tables are not flattened', () => {
  const content = [
    paragraph(run('<p>Legacy HTML</p>\n')),
    table()
  ];

  assert.throws(
    () => resolve(content),
    /EDITORIAL_FORMAT_AMBIGUOUS/
  );

  assert.throws(
    () => resolve(content, 'legacy-html'),
    /EDITORIAL_MIXED_STRUCTURE_UNSUPPORTED/
  );
});

test('native tables remain structural content', () => {
  const result = resolve([
    paragraph(run('Validation report\n')),
    table()
  ]);

  assert.equal(
    result.inputFormat,
    'native-rich-text'
  );

  assert.match(result.content, /<table>/);
  assert.match(result.content, /<td>PASS<\/td>/);
});

test('legacy HTML always passes through sanitizer', () => {
  const result = resolve([
    paragraph(
      run(
        '<p>Safe content</p>' +
        '<script>alert(1)</script>\n'
      )
    )
  ]);

  assert.doesNotMatch(
    result.content,
    /<script|alert\(1\)/
  );

  assert.match(
    result.content,
    /Safe content/
  );
});

test('legacy content without meaningful text is rejected', () => {
  assert.throws(
    () => resolve([
      paragraph(
        run('<script>alert(1)</script>\n')
      )
    ]),
    /EDITORIAL_SECTION_NOT_PUBLISHABLE/
  );
});

test('unsupported format modes are rejected', () => {
  assert.throws(
    () => resolve([
      paragraph(run('Text\n'))
    ], 'invalid'),
    /EDITORIAL_INVALID_FORMAT_MODE/
  );
});

test('empty editorial sections are rejected', () => {
  assert.throws(
    () => resolve([]),
    /EDITORIAL_EMPTY_SECTION/
  );
});
