import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EDITORIAL_TAG_IDS, parseEditorialTagSection, normalizeEditorialTagArray, validateEditorialTagArray } from '../shared/editorial-tags.js';
import { parseStructuredSystemLogDocument } from '../lib/editorial/system-log-import.js';
import { parseSystemLogDocument, firestoreFields } from '../api/admin/system-logs.js';

const lines = ['DATE','2026-12-28','IMAGE','https://example.com/cover.webp','TAGS','#Lore, STUDIO; bastidores #lore','PT TITLE','Título','PT DESCRIPTION','Resumo','PT TECH CONTENT','<p>Texto</p>','EN TITLE','Title','EN DESCRIPTION','Summary','EN TECH CONTENT','<p>Text</p>'];
const doc = xs => ({ lists: {}, content: xs.map(text => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } })) });
const expected = ['lore','rqsstudio','bastidores'];
test('taxonomy parity, aliases and invalid inputs', () => {
  const source = readFileSync(new URL('../src/app/data/system-log-tags.ts', import.meta.url), 'utf8');
  const keys = [...source.matchAll(/^  ([a-z]+): \{ pt:/gm)].map(m => m[1]);
  assert.deepEqual(keys, EDITORIAL_TAG_IDS);
  assert.deepEqual(parseEditorialTagSection(' #Lore, STUDIO; bastidores #lore '), expected);
  assert.deepEqual(normalizeEditorialTagArray(['unknown', 'lore', 'constructor', 7]), ['lore']);
  for (const bad of [['blueprint'], ['bloodprint'], ['constructor'], ['<script>'], [3], [], 'lore', null]) {
    assert.throws(() => validateEditorialTagArray(bad), /SYSTEM_LOG_INVALID_TAGS/);
  }
  assert.equal(parseEditorialTagSection(''), undefined);
});
test('structured and legacy tagged imports preserve bilingual HTML and serialize Firestore array', () => {
  for (const payload of [parseStructuredSystemLogDocument(doc(lines)), parseSystemLogDocument(lines.join('\n'))]) {
    assert.deepEqual(payload.tags, expected);
    assert.equal(payload.pt.techContent, '<p>Texto</p>');
    assert.equal(payload.en.techContent, '<p>Text</p>');
    // firestoreFields receives normalized payload in production (diagnostics stripped).
    const fields = firestoreFields({ ...payload, pt: { title: payload.pt.title, description: payload.pt.description, techContent: payload.pt.techContent, jonahComment: payload.pt.jonahComment }, en: { title: payload.en.title, description: payload.en.description, techContent: payload.en.techContent, jonahComment: payload.en.jonahComment } });
    assert.deepEqual(fields.tags, { arrayValue: { values: expected.map(stringValue => ({ stringValue })) } });
    assert.equal(fields.published.booleanValue, true);
    assert.equal(fields.date.stringValue, '2026-12-28');
  }
});
test('untagged historic documents retain their shape and invalid tags fail closed', () => {
  const untagged = lines.filter((_,i) => i !== 4 && i !== 5);
  assert.equal(Object.hasOwn(parseStructuredSystemLogDocument(doc(untagged)), 'tags'), false);
  assert.equal(Object.hasOwn(parseSystemLogDocument(untagged.join('\n')), 'tags'), false);
  const invalid = [...lines]; invalid[5] = '#blueprint';
  assert.throws(() => parseStructuredSystemLogDocument(doc(invalid)), /SYSTEM_LOG_INVALID_TAGS/);
  assert.throws(() => parseSystemLogDocument(invalid.join('\n')), /TAGS inválidas/);
});
