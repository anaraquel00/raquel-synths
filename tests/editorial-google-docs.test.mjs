import test from 'node:test';
import assert from 'node:assert/strict';

import {
  googleDocsContentToBlocks,
  googleDocsContentToHtml
} from '../lib/editorial/google-docs-adapter.js';

function run(content, textStyle = {}) {
  return {
    textRun: {
      content,
      textStyle
    }
  };
}

function paragraph(elements, options = {}) {
  return {
    paragraph: {
      elements,
      ...options
    }
  };
}

function html(content, lists = {}) {
  return googleDocsContentToHtml(
    content,
    lists
  ).content;
}

const lists = {
  bullets: {
    listProperties: {
      nestingLevels: [
        { glyphSymbol: '●' }
      ]
    }
  },

  numbered: {
    listProperties: {
      nestingLevels: [
        {
          glyphType: 'DECIMAL',
          glyphFormat: '%0.',
          startNumber: 1
        }
      ]
    }
  }
};

test('preserves separate native paragraphs', () => {
  const result = html([
    paragraph([run('First paragraph.\n')]),
    paragraph([run('Second paragraph.\n')])
  ]);

  assert.match(
    result,
    /<p>First paragraph\.<\/p>/
  );

  assert.match(
    result,
    /<p>Second paragraph\.<\/p>/
  );
});

test('preserves native bold and italic dialogue', () => {
  const result = html([
    paragraph([
      run('Nicole: ', { bold: true }),
      run('Bom dia, meu amor! 💙', {
        italic: true
      }),
      run('\n')
    ])
  ]);

  assert.match(
    result,
    /<strong>Nicole: <\/strong>/
  );

  assert.match(
    result,
    /<em>Bom dia, meu amor! 💙<\/em>/u
  );

  assert.doesNotMatch(result, /<br/);
});

test('converts native heading hierarchy', () => {
  const result = html([
    paragraph(
      [run('Mansão no Campo\n')],
      {
        paragraphStyle: {
          namedStyleType: 'HEADING_1'
        }
      }
    ),
    paragraph(
      [run('Cena 01\n')],
      {
        paragraphStyle: {
          namedStyleType: 'HEADING_2'
        }
      }
    )
  ]);

  assert.match(
    result,
    /<h2>Mansão no Campo<\/h2>/u
  );

  assert.match(
    result,
    /<h3>Cena 01<\/h3>/
  );
});

test('preserves native hyperlinks', () => {
  const result = html([
    paragraph([
      run('AWS Documentation', {
        link: {
          url: 'https://docs.aws.amazon.com/'
        }
      }),
      run('\n')
    ])
  ]);

  assert.match(
    result,
    /href="https:\/\/docs.aws.amazon.com\/"/
  );
});

test('groups consecutive native bullet items', () => {
  const result = html([
    paragraph(
      [run('First\n')],
      { bullet: { listId: 'bullets' } }
    ),
    paragraph(
      [run('Second\n')],
      { bullet: { listId: 'bullets' } }
    )
  ], lists);

  assert.match(
    result,
    /<ul><li>First<\/li><li>Second<\/li><\/ul>/
  );
});

test('groups consecutive numbered items', () => {
  const result = html([
    paragraph(
      [run('Step one\n')],
      { bullet: { listId: 'numbered' } }
    ),
    paragraph(
      [run('Step two\n')],
      { bullet: { listId: 'numbered' } }
    )
  ], lists);

  assert.match(
    result,
    /<ol><li>Step one<\/li><li>Step two<\/li><\/ol>/
  );
});

test('rejects nested lists instead of flattening', () => {
  assert.throws(
    () => html([
      paragraph(
        [run('Nested\n')],
        {
          bullet: {
            listId: 'bullets',
            nestingLevel: 1
          }
        }
      )
    ], lists),
    /DOCS_NESTED_LIST_UNSUPPORTED/
  );
});

test('rejects unresolved list definitions', () => {
  assert.throws(
    () => html([
      paragraph(
        [run('Unknown list\n')],
        { bullet: { listId: 'missing' } }
      )
    ]),
    /DOCS_LIST_DEFINITION_MISSING/
  );
});

function cell(text, style = {}) {
  return {
    tableCellStyle: style,
    content: [
      paragraph([run(text + '\n')])
    ]
  };
}

test('preserves native table rows and cells', () => {
  const result = html([
    {
      table: {
        tableRows: [
          {
            tableCells: [
              cell('Gate'),
              cell('Status')
            ]
          },
          {
            tableCells: [
              cell('02B'),
              cell('PASS')
            ]
          }
        ]
      }
    }
  ]);

  assert.match(result, /<table>/);

  assert.match(
    result,
    /<td>02B<\/td><td>PASS<\/td>/
  );
});

test('rejects merged cells instead of losing structure', () => {
  assert.throws(
    () => html([
      {
        table: {
          tableRows: [
            {
              tableCells: [
                cell('Merged', { columnSpan: 2 })
              ]
            }
          ]
        }
      }
    ]),
    /DOCS_MERGED_CELLS_UNSUPPORTED/
  );
});

test('rejects unsupported inline objects', () => {
  assert.throws(
    () => html([
      paragraph([
        {
          inlineObjectElement: {
            inlineObjectId: 'image-1'
          }
        }
      ])
    ]),
    /DOCS_UNSUPPORTED_PARAGRAPH_ELEMENT/
  );
});

test('preserves manual line breaks', () => {
  const result = html([
    paragraph([
      run('Linha 1\u000bLinha 2\n')
    ])
  ]);

  assert.match(
    result,
    /Linha 1<br\s*\/?>Linha 2/
  );
});

test('escapes literal HTML as native document text', () => {
  const result = html([
    paragraph([
      run('<script>alert(1)</script>\n')
    ])
  ]);

  assert.ok(!result.includes('<script>'));
  assert.match(result, /&lt;script&gt;/);
});

test('rejects unsafe native hyperlinks', () => {
  assert.throws(
    () => html([
      paragraph([
        run('Unsafe', {
          link: {
            url: 'javascript:alert(1)'
          }
        }),
        run('\n')
      ])
    ]),
    /EDITORIAL_INVALID_LINK/
  );
});

test('ignores section layout metadata', () => {
  const blocks = googleDocsContentToBlocks([
    { sectionBreak: {} },
    paragraph([
      run('System Logs\n')
    ])
  ]);

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
});

test('returns existing sanitizer diagnostics', () => {
  const result = googleDocsContentToHtml([
    paragraph([
      run('Editorial content\n')
    ])
  ]);

  assert.equal(
    result.diagnostic.publishAllowed,
    'YES'
  );
});
