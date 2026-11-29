import { createHash } from 'node:crypto';
import { formatLinkedInText } from '../../src/app/pages/engineering-portfolio-admin/editorial-text.js';
import { validateEngineeringArticleDraft } from '../engineering/article-schema.js';
import { createLinkedInPublisher, LINKEDIN_POST_LIMIT } from './linkedin-publisher.js';
import { oauthConfigured, loadLinkedInCredential } from './linkedin-oauth.js';

export const LINKEDIN_ACTIONS = Object.freeze(['linkedin-status','linkedin-preview','linkedin-publish','linkedin-delivery']);
const sha = value => createHash('sha256').update(value, 'utf8').digest('hex');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HEX = /^[a-f0-9]{64}$/;
const MEMBER = /^[A-Za-z0-9_-]{1,128}$/;
const POST = /^urn:li:(?:share|ugcPost):[0-9]{1,32}$/;
const COLLECTION = 'engineering-linkedin-deliveries';
function fail(status, code) { return {status, body:{error:code}}; }
function ok(result) { return {status:200, body:{source:'LINKEDIN_EDITORIAL',result}}; }
export function linkedinEnabled(env) {
  return oauthConfigured(env) && env.SOCIAL_LINKEDIN_PERSONAL_ENABLED === 'true' && env.SOCIAL_PUBLISHING_WRITES_ENABLED === 'true';
}
function exact(input, fields) { return input && !Array.isArray(input) && Object.keys(input).length === fields.length && fields.every(f=>Object.hasOwn(input,f)); }
export function makeLinkedInPreview(value, language) {
  if (!['pt','en'].includes(language)) throw Error('INVALID_LANGUAGE');
  const article = validateEngineeringArticleDraft(value);
  const content = article.editorial[language];
  if (!content.title || !content.markdown.trim()) throw Error('INCOMPLETE_POST');
  // Shared deterministic formatter; the digest binds the actual text sent.
  const text = formatLinkedInText(content.title, content.markdown);
  if (!text.slice(content.title.length).trim()) throw Error('INCOMPLETE_POST');
  if (text.length > LINKEDIN_POST_LIMIT) throw Error('LINKEDIN_POST_TOO_LONG');
  const sourceDigest = sha(JSON.stringify(article));
  const textDigest = sha(text);
  return {articleId:article.articleId, projectId:article.projectId, revision:article.revision, language, text, textDigest, sourceDigest,
    approvalDigest:sha(JSON.stringify([article.articleId,article.revision,language,sourceDigest,textDigest]))};
}
// One delivery per article/language and configured member, across revisions. No implicit retries.
const deliveryId = (member, articleId, language) => sha(JSON.stringify([member,articleId,language]));
function publicDelivery(d) {
  if (!d) return {state:'NOT_STARTED'};
  const state = ['PUBLISHING','PUBLISHED','REJECTED','NOT_SENT','UNCERTAIN'].includes(d.state) ? d.state : 'UNCERTAIN';
  const postId = state === 'PUBLISHED' && POST.test(d.postId || '') ? d.postId : null;
  return {state:state === 'PUBLISHED' && !postId ? 'UNCERTAIN' : state,
    postId, url:postId ? `https://www.linkedin.com/feed/update/${postId}/` : null,
    revision:d.revision, language:d.language, textDigest:d.textDigest};
}
async function defaultStore() {
  const fs = await import('./firestore.js');
  return {
    async read(id) { const doc = await fs.getDocument(COLLECTION,id); return doc ? fs.documentData(doc) : null; },
    async claim(id,value) { const doc = await fs.createDocument(COLLECTION,id,value); if (!doc) throw Error('CLAIM_UNKNOWN'); return fs.documentData(doc); },
    async finish(id,claim,patch) { if (!claim.updateTime) throw Error('CLAIM_UNKNOWN'); const doc=await fs.updateDocument(COLLECTION,id,patch,claim.updateTime); if(!doc) throw Error('FINISH_UNKNOWN'); return fs.documentData(doc); }
  };
}
// Caller must authenticate admin, origin and CSRF before invoking. Never accepts credentials from browser.
export async function handleEngineeringLinkedIn(input,{env=process.env,storeFactory=defaultStore,fetchImpl=globalThis.fetch,now=()=>new Date(),credentialLoader=loadLinkedInCredential}={}) {
  if (input?.action === 'linkedin-status') {
    if (!exact(input,['action'])) return fail(400,'INVALID_LINKEDIN_REQUEST');
    if (!linkedinEnabled(env)) return ok({enabled:false});
    try { const credential=await credentialLoader({env}); return ok({enabled:credential.state==='CONNECTED'}); }
    catch { return fail(503,'LINKEDIN_CONNECTION_UNAVAILABLE'); }
  }
  if (!linkedinEnabled(env)) return fail(403,'LINKEDIN_WRITES_DISABLED');
  if (input.action === 'linkedin-delivery') {
    if (!exact(input,['action','articleId','language']) || !UUID.test(input.articleId || '') || !['pt','en'].includes(input.language)) return fail(400,'INVALID_LINKEDIN_REQUEST');
    try { const store=await storeFactory(); return ok(publicDelivery(await store.read(deliveryId(env.RQS_LINKEDIN_MEMBER_ID,input.articleId,input.language)))); }
    catch { return fail(503,'LINKEDIN_HISTORY_UNAVAILABLE'); }
  }
  const publish = input.action === 'linkedin-publish';
  if (!['linkedin-preview','linkedin-publish'].includes(input.action) || !exact(input,publish ? ['action','article','language','approvalDigest','ownerConfirmation'] : ['action','article','language'])) return fail(400,'INVALID_LINKEDIN_REQUEST');
  let p;
  try { if (Buffer.byteLength(JSON.stringify(input),'utf8')>768*1024) return fail(413,'LINKEDIN_REQUEST_TOO_LARGE'); p=makeLinkedInPreview(input.article,input.language); }
  catch (error) {
    if (error?.message === 'LINKEDIN_POST_TOO_LONG') return fail(422,'LINKEDIN_POST_TOO_LONG');
    return fail(400,'LINKEDIN_INVALID_ARTICLE');
  }
  if (!publish) return ok(p);
  if (input.ownerConfirmation !== true || !HEX.test(input.approvalDigest || '') || input.approvalDigest !== p.approvalDigest) return fail(409,'LINKEDIN_CONFIRMATION_STALE');
  const id=deliveryId(env.RQS_LINKEDIN_MEMBER_ID,p.articleId,p.language);
  let credential;
  try { credential=await credentialLoader({env}); } catch { return fail(503,'LINKEDIN_CONNECTION_UNAVAILABLE'); }
  if (credential.state!=='CONNECTED') return fail(403,'LINKEDIN_RECONNECT_REQUIRED');
  let store, claim;
  try {
    store=await storeFactory();
    const prior=await store.read(id);
    if (prior) return ok(publicDelivery(prior));
    // Atomic create in Firestore; a concurrent request cannot reserve the same delivery.
    claim=await store.claim(id,{...p,state:'PUBLISHING',approval:'EXPLICIT_OWNER_CONFIRMATION',approvedAt:now().toISOString()});
    if (!claim?.updateTime || claim.approvalDigest !== p.approvalDigest || claim.state !== 'PUBLISHING') return fail(503,'LINKEDIN_RESERVATION_UNKNOWN');
  } catch { return fail(409,'LINKEDIN_RESERVATION_BLOCKED_CHECK_HISTORY'); }
  let result;
  try { result=await createLinkedInPublisher({enabled:true,fetchImpl}).publish({accessToken:credential.accessToken,expectedMemberId:env.RQS_LINKEDIN_MEMBER_ID,text:p.text}); }
  catch { result={state:'UNCERTAIN',code:'LINKEDIN_DELIVERY_UNCERTAIN',httpStatus:null}; }
  try {
    const final=await store.finish(id,claim,{state:result.state,code:result.code,httpStatus:result.httpStatus,postId:result.postId??null,completedAt:now().toISOString()});
    return ok(publicDelivery(final));
  } catch { return ok({state:'UNCERTAIN',postId:result.postId??null,url:result.url??null,revision:p.revision,language:p.language,textDigest:p.textDigest}); }
}
