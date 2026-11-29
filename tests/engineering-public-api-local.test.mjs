import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicPortfolioHandler } from '../api/engineering-portfolio.js';
import { getEngineeringProject } from '../lib/engineering/project-registry.js';
function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.payload=v;return this;}};}
async function call(handler,method='GET',url='/api/engineering-portfolio') {const res=response();await handler({method,url},res);return res;}
const project=getEngineeringProject('web-audio');
const snapshot={schemaVersion:1,snapshotId:'snapshot-1',projectId:project.id,repositoryId:project.repositoryId,sourceRevision:2,state:'published',maturity:'foundation',editorial:{pt:{title:'Simulado',description:'Resumo'},en:{title:'Simulated',description:'Summary'}},commitSha:'a'.repeat(40),publishedAt:'2026-11-27T10:00:00.000Z'};
const entries=[{projectId:project.id,activeSnapshotId:snapshot.snapshotId,snapshot}];
test('default and Vercel cannot expose a simulated snapshot',async()=>{
 let calls=0;const workflow={publicSnapshots:async()=>{calls++;return entries;}};
 for(const handler of [createPublicPortfolioHandler(),createPublicPortfolioHandler({workflow,env:{VERCEL:'1',VERCEL_ENV:'production'}}),createPublicPortfolioHandler({workflow,env:{VERCEL_ENV:'preview'}})]){
   const res=await call(handler);assert.equal(res.payload.source,'STATIC_FALLBACK');assert.deepEqual(res.payload.entries,[]);
 }
 assert.equal(calls,0);
});
test('local simulation exposes only validated published snapshots and both languages',async()=>{
 const handler=createPublicPortfolioHandler({workflow:{publicSnapshots:async()=>entries},env:{}});
 const res=await call(handler);assert.equal(res.statusCode,200);assert.equal(res.payload.projection.pt[0].title,'Simulado');assert.equal(res.payload.projection.en[0].title,'Simulated');
 assert.equal(res.headers['Cache-Control'],'no-store');assert.equal((await call(handler,'POST')).statusCode,405);assert.equal((await call(handler,'GET','/api/engineering-portfolio?draft=1')).statusCode,400);
 const invalid=createPublicPortfolioHandler({workflow:{publicSnapshots:async()=>[{...entries[0],snapshot:{...snapshot,state:'draft'}}]},env:{}});
 assert.equal((await call(invalid)).statusCode,503);
});
