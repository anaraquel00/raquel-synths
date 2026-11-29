import test from 'node:test';
import assert from 'node:assert/strict';

import {
  structuredImportEnabled,
  readStructuredGoogleDoc,
  parseStructuredSystemLogDocument
} from '../lib/editorial/system-log-import.js';

import {
  parseSystemLogDocument
} from '../api/admin/system-logs.js';

function run(content, textStyle = {}) {
  return {
    textRun: { content, textStyle }
  };
}

function paragraph(...elements) {
  return { paragraph: { elements } };
}

function line(text) {
  return paragraph(run(text + '\n'));
}

function fixture() {
  return {
    lists: {},
    content: [
      line('DATE'),
      line('2026-11-27'),
      line('IMAGE'),
      line('https://example.com/cover.png'),

      line('PT TITLE'),
      line('Novo protocolo'),

      line('PT DESCRIPTION'),
      paragraph(
        run('Validação ', { bold: true }),
        run('editorial.\n')
      ),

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

      line('EN TITLE'),
      line('New protocol'),

      line('EN DESCRIPTION'),
      line('Editorial validation.'),

      line('EN TECH CONTENT'),
      line('<p>Technical content.</p>'),

      line('EN JONAH COMMENT'),
      line('Comment preserved.')
    ]
  };
}

test('structured import is disabled by default', () => {
  assert.equal(structuredImportEnabled({}), false);

  for (const value of ['false', '1', 'TRUE', 'yes']) {
    assert.equal(
      structuredImportEnabled({
        RQS_SYSTEM_LOGS_STRUCTURED_IMPORT: value
      }),
      false
    );
  }
});

test('structured import requires explicit activation', () => {
  assert.equal(
    structuredImportEnabled({
      RQS_SYSTEM_LOGS_STRUCTURED_IMPORT: 'true'
    }),
    true
  );
});

test('requests native tab structure without suggestions', async () => {
  const calls = [];
  const document = fixture();

  const docs = {
    documents: {
      async get(options) {
        calls.push(options);

        return {
          data: {
            tabs: [
              {
                documentTab: {
                  body: {
                    content: document.content
                  },
                  lists: document.lists
                }
              }
            ]
          }
        };
      }
    }
  };

  const result = await readStructuredGoogleDoc(
    docs,
    'mock-document'
  );

  assert.deepEqual(calls, [{
    documentId: 'mock-document',
    includeTabsContent: true,
    suggestionsViewMode: 'PREVIEW_WITHOUT_SUGGESTIONS'
  }]);

  assert.deepEqual(result, document);
});

function mockDocs(tabs) {
  return {
    documents: {
      async get() {
        return { data: { tabs } };
      }
    }
  };
}

test('rejects multiple document tabs', async () => {
  await assert.rejects(
    readStructuredGoogleDoc(
      mockDocs([{}, {}]),
      'mock-document'
    ),
    /DOCS_SINGLE_TAB_REQUIRED/
  );
});

test('rejects nested document tabs', async () => {
  await assert.rejects(
    readStructuredGoogleDoc(
      mockDocs([{ childTabs: [{}] }]),
      'mock-document'
    ),
    /DOCS_SINGLE_TAB_REQUIRED/
  );
});

test('rejects missing native document content', async () => {
  await assert.rejects(
    readStructuredGoogleDoc(
      mockDocs([{ documentTab: {} }]),
      'mock-document'
    ),
    /DOCS_INVALID_CONTENT/
  );
});

test('preserves the existing bilingual payload shape', () => {
  const result =
    parseStructuredSystemLogDocument(fixture());

  assert.deepEqual(
    Object.keys(result).sort(),
    ['date', 'en', 'image', 'pt']
  );

  for (const language of ['pt', 'en']) {
    assert.deepEqual(
      Object.keys(result[language]).sort(),
      [
        'description',
        'jonahComment',
        'techContent',
        'techContentDiagnostic',
        'title'
      ]
    );
  }
});

test('preserves native Portuguese technical formatting', () => {
  const result =
    parseStructuredSystemLogDocument(fixture());

  assert.match(
    result.pt.techContent,
    /<strong>Nicole: <\/strong>Bom dia! 💙/u
  );
});

test('preserves native description formatting', () => {
  const result =
    parseStructuredSystemLogDocument(fixture());

  assert.match(
    result.pt.description,
    /<strong>Validação <\/strong>/u
  );
});

test('preserves Jonah comment paragraphs and emphasis', () => {
  const result =
    parseStructuredSystemLogDocument(fixture());

  assert.match(
    result.pt.jonahComment,
    /<strong>JONAH MODE \/\/ COMMENT:<\/strong>/
  );

  assert.match(
    result.pt.jonahComment,
    /<p>Comentário preservado\.<\/p>/u
  );
});

test('preserves English legacy HTML', () => {
  const result =
    parseStructuredSystemLogDocument(fixture());

  assert.equal(
    result.en.techContent,
    '<p>Technical content.</p>'
  );
});

test('rejects invalid calendar dates', () => {
  const document = fixture();

  document.content[1] = line('2026-02-30');

  assert.throws(
    () => parseStructuredSystemLogDocument(document),
    /SYSTEM_LOG_INVALID_DATE/
  );
});

test('rejects unsafe image URLs', () => {
  const document = fixture();

  document.content[3] = line('javascript:alert(1)');

  assert.throws(
    () => parseStructuredSystemLogDocument(document),
    /SYSTEM_LOG_INVALID_IMAGE/
  );
});

test('existing legacy parser remains available', () => {
  const source = [
    'DATE',
    '2026-11-27',
    'IMAGE',
    'https://example.com/cover.png',
    'PT TITLE',
    'Protocolo',
    'PT DESCRIPTION',
    'Descrição',
    'PT TECH CONTENT',
    '<p>Conteúdo</p>',
    'EN TITLE',
    'Protocol',
    'EN DESCRIPTION',
    'Description',
    'EN TECH CONTENT',
    '<p>Content</p>'
  ].join('\n');

  const result = parseSystemLogDocument(source);

  assert.equal(
    result.pt.techContent,
    '<p>Conteúdo</p>'
  );

  assert.equal(
    result.en.techContent,
    '<p>Content</p>'
  );
});
