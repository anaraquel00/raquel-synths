import test from 'node:test';
import assert from 'node:assert/strict';
import { createLinkedInPublisher } from '../lib/social/linkedin-publisher.js';
const input = { accessToken:'synthetic-token', expectedMemberId:'synthetic_member', text:'Synthetic test; never sent externally' };
function fixture({identity = 'synthetic_member', identityStatus=200, status=201, postId='urn:li:share:12345', failure=false}={}) {
  const calls=[];
  const fetchImpl=async (url,opts)=>{
    calls.push({url,opts});
    if (url.endsWith('/userinfo')) return {status:identityStatus,json:async()=>({sub:identity})};
    if(failure) throw new Error('synthetic-token');
    return {status,headers:new Headers(postId ? {'x-restli-id':postId}: {})};
  };
  return {calls, fetchImpl, publisher:createLinkedInPublisher({enabled:true,fetchImpl})};
}
test('disabled by default',async()=>{const f=fixture(); const r=await createLinkedInPublisher({fetchImpl:f.fetchImpl}).publish(input); assert.equal(r.state,'NOT_SENT'); assert.equal(f.calls.length,0);});
test('invalid inputs send no request',async()=>{const f=fixture();for(const bad of [{text:''},{text:'x'.repeat(3001)},{accessToken:'bad\nvalue'},{expectedMemberId:'urn:li:organization:1'}]) assert.equal((await f.publisher.publish({...input,...bad})).state,'NOT_SENT');assert.equal(f.calls.length,0);});
test('identity mismatch blocks write',async()=>{const f=fixture({identity:'other'});assert.equal((await f.publisher.publish(input)).code,'LINKEDIN_MEMBER_MISMATCH');assert.equal(f.calls.length,1);});
test('expired or rejected identity blocks write',async()=>{const f=fixture({identityStatus:401});assert.equal((await f.publisher.publish(input)).httpStatus,401);assert.equal(f.calls.length,1);});
test('identity failure does not expose token',async()=>{const p=createLinkedInPublisher({enabled:true,fetchImpl:async()=>{throw Error(input.accessToken)}});const r=await p.publish(input);assert.equal(r.state,'NOT_SENT');assert.ok(!JSON.stringify(r).includes(input.accessToken));});
test('201 with valid URN uses exact endpoint and returns URL',async()=>{const f=fixture();const r=await f.publisher.publish(input);assert.equal(r.state,'PUBLISHED');assert.equal(r.url,'https://www.linkedin.com/feed/update/urn:li:share:12345/');assert.equal(f.calls.length,2);const {url,opts}=f.calls[1];assert.equal(url,'https://api.linkedin.com/v2/ugcPosts');assert.equal(opts.redirect,'error');assert.equal(opts.headers['X-Restli-Protocol-Version'],'2.0.0');assert.equal(opts.headers.Authorization,'Bearer '+input.accessToken);const p=JSON.parse(opts.body);assert.equal(p.author,'urn:li:person:synthetic_member');assert.equal(p.specificContent['com.linkedin.ugc.ShareContent'].shareCommentary.text,input.text);assert.equal(p.visibility['com.linkedin.ugc.MemberNetworkVisibility'],'PUBLIC');assert.ok(!JSON.stringify(r).includes(input.accessToken));});
test('201 missing or invalid URN is uncertain',async()=>{for(const postId of [null,'https://untrusted.example/','urn:li:organization:1']){const f=fixture({postId});assert.equal((await f.publisher.publish(input)).state,'UNCERTAIN');assert.equal(f.calls.length,2);}});
test('403 and 429 rejected without retries',async()=>{for(const status of [403,429]){const f=fixture({status});assert.equal((await f.publisher.publish(input)).state,'REJECTED');assert.equal(f.calls.length,2);}});
test('409 and 5xx uncertain without retries',async()=>{for(const status of [409,500,503]){const f=fixture({status});assert.equal((await f.publisher.publish(input)).state,'UNCERTAIN');assert.equal(f.calls.length,2);}});
test('network failure after POST is uncertain and redacted',async()=>{const f=fixture({failure:true});const r=await f.publisher.publish(input);assert.equal(r.state,'UNCERTAIN');assert.equal(f.calls.length,2);assert.ok(!JSON.stringify(r).includes(input.accessToken));});
