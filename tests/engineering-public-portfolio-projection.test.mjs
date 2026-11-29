import test from 'node:test';
import assert from 'node:assert/strict';
import { projectPublishedPortfolio, resolvePublicPortfolio } from '../lib/engineering/public-portfolio-projection.js';
import { getEngineeringProject } from '../lib/engineering/project-registry.js';
const p=getEngineeringProject('web-audio');
function entry(){return {projectId:p.id,activeSnapshotId:'snapshot_1',snapshot:{schemaVersion:1,snapshotId:'snapshot_1',projectId:p.id,repositoryId:p.repositoryId,sourceRevision:2,state:'published',maturity:'foundation',editorial:{pt:{title:'Título',description:'Descrição'},en:{title:'Title',description:'Description'}},commitSha:'a'.repeat(40),publishedAt:'2026-11-27T10:00:00.000Z'}};}
const cards=[{id:p.id,title:'Static',desc:'Static description',linkText:'View repository'},{id:'angular-qa',title:'Other'}];
test('projects only public fields and fixed repository links',()=>{const r=projectPublishedPortfolio([entry()]);assert.equal(r.en[0].title,'Title');assert.equal(r.pt[0].desc,'Descrição');assert.equal(r.en[0].link,p.repositoryUrl);assert.deepEqual(Object.keys(r.en[0]).sort(),['desc','icon','id','license','link','status','title']);});
test('static fallback for empty or malformed snapshots',()=>{assert.deepEqual(resolvePublicPortfolio(cards,[],'en'),cards);assert.deepEqual(resolvePublicPortfolio(cards,[{}],'en'),cards);});
test('preserves unrelated cards and static link labels',()=>{const r=resolvePublicPortfolio(cards,[entry()],'en');assert.equal(r[0].title,'Title');assert.equal(r[0].linkText,'View repository');assert.deepEqual(r[1],cards[1]);assert.equal(cards[0].title,'Static');});
test('rejects drafts, arbitrary identities and mismatched active pointers',()=>{for(const mutate of [e=>e.snapshot.state='draft',e=>e.snapshot.repositoryId=1,e=>e.activeSnapshotId='other',e=>e.snapshot.projectId='angular-qa',e=>e.snapshot.editorial.pt.description='<script>',e=>e.snapshot.privateDraft='hidden']){const e=entry();mutate(e);assert.throws(()=>projectPublishedPortfolio([e]));assert.deepEqual(resolvePublicPortfolio(cards,[e],'en'),cards);}});
test('rejects duplicate snapshots and does not partially expose invalid sets',()=>{assert.throws(()=>projectPublishedPortfolio([entry(),entry()]));assert.deepEqual(resolvePublicPortfolio(cards,[entry(),{}],'en'),cards);});
