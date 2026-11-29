import test from 'node:test';
import assert from 'node:assert/strict';
import {formatLinkedInText,translationPlan} from '../src/app/pages/engineering-portfolio-admin/editorial-text.js';
import {createEngineeringArticleDraft} from '../lib/engineering/article-schema.js';
import {EXPECTED_ENGINEERING_CONFIG} from '../lib/engineering/config.js';
import {handleEngineeringTranslation} from '../lib/engineering/engineering-translation.js';
const env={...EXPECTED_ENGINEERING_CONFIG,VERCEL:'1',VERCEL_ENV:'production',VERCEL_TARGET_ENV:'production',ENGINEERING_TRANSLATION_ENABLED:'true'};
const fields={title:'Título SSR',summary:'Resumo HTTP',markdown:'## Contexto\n\nTexto **forte** e *itálico*.\n\n- Link [docs](https://example.org/A_B)\n- `npm run build`\n\n```js\nconst x = 2 * 3;\n```'};
test('formatter handles common headings, emphasis, lists, code and links without mutating source',()=>{
 const before=structuredClone(fields);const text=formatLinkedInText(fields.title,fields.markdown);
 assert.equal(text,'Título SSR\n\nCONTEXTO\n\nTexto forte e itálico.\n\n• Link docs — https://example.org/A_B\n• npm run build\n\n[js]\nconst x = 2 * 3;');assert.deepEqual(fields,before);
});
test('formatter preserves literal C#, heading URL and underscores in code',()=>{
 assert.equal(formatLinkedInText('T','## C# e `x_y`\n\n## https://example.org/MixedCase'), 'T\n\nC# E x_y\n\nhttps://example.org/MixedCase');
});
test('translation round-trip preserves syntax and protected values',()=>{
 const p=translationPlan(fields);assert.deepEqual(p.restore(p.segments),fields);
 assert.ok(p.segments.every(x=>!x.includes('npm run build')&&!x.includes('example.org')&&!x.includes('const x')&&!x.includes('SSR')));
 const t=p.restore(p.segments.map(s=>s.replace('Contexto','Context').replace('Resumo','Summary')));assert.ok(t.markdown.includes('## Context'));assert.ok(t.markdown.includes('**forte**'));assert.ok(t.markdown.includes('const x = 2 * 3;'));
});
test('translation is disabled outside production and when flag is off',async()=>{
 const article=createEngineeringArticleDraft('case-studies');article.editorial.pt=fields;
 for(const e of [{...env,VERCEL_ENV:'preview'},{...env,ENGINEERING_TRANSLATION_ENABLED:'false'}]){
  const result=await handleEngineeringTranslation({action:'translate-article',article,source:'pt'},{env:e,translate:()=>{throw Error('should not call');}});assert.equal(result.status,403);
 }
});
test('translation produces candidate only, with exact identity and no source mutation',async()=>{
 const article=createEngineeringArticleDraft('case-studies');article.editorial.pt=fields;const original=structuredClone(article);
 const r=await handleEngineeringTranslation({action:'translate-article',article,source:'pt'},{env,translate:async({segments,source,target,projectId})=>{assert.equal(source,'pt');assert.equal(target,'en');assert.equal(projectId,'rqs-engineering-portfolio');return segments.map(s=>s.replace('Contexto','Context'));}});
 assert.equal(r.status,200);assert.equal(r.body.result.fields.markdown,fields.markdown.replace('Contexto','Context'));assert.deepEqual(article,original);
});
test('oversize, provider error and malformed results fail closed',async()=>{
 const article=createEngineeringArticleDraft('case-studies');article.editorial.pt={...fields,markdown:'a'.repeat(5001)};const input={action:'translate-article',article,source:'pt'};
 assert.equal((await handleEngineeringTranslation(input,{env,translate:()=>{throw Error('should not call');}})).status,422);
 article.editorial.pt=fields;for(const translate of [async()=>[],async()=>{throw Error('secret-token')},async({segments})=>segments.map(()=>'<bad>')]){const r=await handleEngineeringTranslation(input,{env,translate});assert.equal(r.status,503);assert.ok(!JSON.stringify(r).includes('secret-token'));}
});
