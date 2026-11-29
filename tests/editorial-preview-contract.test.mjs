import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  parseStructuredSystemLogImport,
  parseStructuredSystemLogDocument
} from '../lib/editorial/system-log-import.js';

function fixture() {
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
      'Descrição editorial.',
      'PT TECH CONTENT',
      'FORMAT: MARKDOWN',
      '**GATE 03A:** PASS',
      'PT JONAH COMMENT',
      'Comentário preservado.',
      'EN TITLE',
      'New protocol',
      'EN DESCRIPTION',
      'Editorial description.',
      'EN TECH CONTENT',
      '<p>Technical content.</p>',
      'EN JONAH COMMENT',
      'Comment preserved.'
    ].map(text => ({
      paragraph: {
        elements: [{
          textRun: { content: text + '\n' }
        }]
      }
    }))
  };
}

test('reports independent original formats', () => {
  const result =
    parseStructuredSystemLogImport(fixture());

  assert.deepEqual(result.importFormats, {
    pt: 'markdown',
    en: 'legacy-html'
  });

  assert.equal(
    result.parsed.pt.techContentDiagnostic.sourceFormat,
    'HTML'
  );
});

test('preserves the existing editorial payload exactly', () => {
  const result =
    parseStructuredSystemLogImport(fixture());

  assert.deepEqual(
    result.parsed,
    parseStructuredSystemLogDocument(fixture())
  );

  assert.deepEqual(
    Object.keys(result.parsed).sort(),
    ['date', 'en', 'image', 'pt']
  );

  assert.equal(
    Object.hasOwn(result.parsed, 'importFormats'),
    false
  );
});

test('reports native formatting independently', () => {
  const document = fixture();

  document.content = document.content.filter(element =>
    element.paragraph.elements[0].textRun.content !==
      'FORMAT: MARKDOWN\n'
  );

  assert.equal(
    parseStructuredSystemLogImport(document)
      .importFormats.pt,
    'native-rich-text'
  );
});

const root = new URL(
  '../src/app/pages/system-logs-admin/',
  import.meta.url
);

test('admin preview does not bypass Angular sanitization', () => {
  const template = readFileSync(
    new URL('system-logs-admin.html', root),
    'utf8'
  );

  const source = readFileSync(
    new URL('system-logs-admin.ts', root),
    'utf8'
  );

  assert.doesNotMatch(template, /\|\s*safeHtml\b/);
  assert.doesNotMatch(source, /bypassSecurityTrustHtml/);
});

test('preview includes all bilingual editorial text fields', () => {
  const template = readFileSync(
    new URL('system-logs-admin.html', root),
    'utf8'
  );

  for (const field of [
    'title',
    'description',
    'techContent',
    'jonahComment'
  ]) {
    assert.ok(
      template.includes(`content[language].${field}`)
    );
  }
});

test('retains the existing publication workflow', () => {
  const template = readFileSync(
    new URL('system-logs-admin.html', root),
    'utf8'
  );

  assert.ok(template.includes('runDryRun()'));
  assert.ok(template.includes('create()'));
  assert.ok(template.includes('NO OVERWRITE'));
  assert.ok(template.includes('NO PATCH'));
  assert.ok(template.includes('NO DELETE'));
});
