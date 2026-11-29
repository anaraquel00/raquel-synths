import { randomBytes, createHash, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';

export const CALLBACK = 'https://raquelsynths.com/api/admin/engineering-portfolio';
const SCOPE = 'openid profile w_member_social';
const COLLECTION = 'engineering-linkedin-oauth';
const ID = 'personal';
const COOKIE = '__Host-rqs-linkedin-oauth';
const NONCE = /^[A-Za-z0-9_-]{43}$/;
const MEMBER = /^[A-Za-z0-9_-]{1,128}$/;
const digest = v => createHash('sha256').update(v).digest('hex');
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a,'utf8'),Buffer.from(b,'utf8'));
const clean = (v,max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[^\s\x00-\x1f\x7f]+$/.test(v);
const fail = (status,error) => ({status,body:{error}});
const ok = result => ({status:200,body:{source:'LINKEDIN_EDITORIAL',result}});
export function oauthConfigured(e) {
  return e.VERCEL === '1' && e.VERCEL_ENV === 'production' &&
    (e.VERCEL_TARGET_ENV === undefined || e.VERCEL_TARGET_ENV === 'production') &&
    e.RQS_LINKEDIN_OAUTH_ENABLED === 'true' && e.GOOGLE_CLOUD_PROJECT === 'raquel-synths-platform' &&
    MEMBER.test(e.RQS_LINKEDIN_MEMBER_ID || '') && clean(e.RQS_LINKEDIN_CLIENT_ID,256) && clean(e.RQS_LINKEDIN_CLIENT_SECRET,1024) &&
    /^[a-f0-9]{64}$/.test(e.RQS_LINKEDIN_TOKEN_KEY || '') &&
    typeof e.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON === 'string' && !!e.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON;
}
const aad = (e,expiresAt) => Buffer.from(JSON.stringify(["rqs-linkedin-oauth-v1",e.RQS_LINKEDIN_CLIENT_ID,e.RQS_LINKEDIN_MEMBER_ID,expiresAt]));
function seal(token,e,expiresAt) {
  const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',Buffer.from(e.RQS_LINKEDIN_TOKEN_KEY,'hex'),iv);
  c.setAAD(aad(e,expiresAt)); const ciphertext=Buffer.concat([c.update(token,'utf8'),c.final()]);
  return [iv,c.getAuthTag(),ciphertext].map(x=>x.toString('base64url')).join('.');
}
function open(value,e,expiresAt) {
  const parts=value.split('.'); if(parts.length!==3) throw Error('INVALID_CIPHERTEXT');
  const [iv,tag,ct]=parts.map(x=>Buffer.from(x,'base64url')); if(iv.length!==12||tag.length!==16) throw Error('INVALID_CIPHERTEXT');
  const d=createDecipheriv('aes-256-gcm',Buffer.from(e.RQS_LINKEDIN_TOKEN_KEY,'hex'),iv);d.setAAD(aad(e,expiresAt));d.setAuthTag(tag);
  const token=Buffer.concat([d.update(ct),d.final()]).toString('utf8');if(!clean(token,16384))throw Error('INVALID_TOKEN');return token;
}
export async function oauthStore() {
  const fs=await import('./firestore.js');
  return {async read(){const d=await fs.getDocument(COLLECTION,ID);return d?fs.documentData(d):null;},
    async create(value){const d=await fs.createDocument(COLLECTION,ID,value);if(!d)throw Error('WRITE_UNKNOWN');return fs.documentData(d);},
    async update(prior,value){if(!prior?.updateTime)throw Error('WRITE_UNKNOWN');const d=await fs.updateDocument(COLLECTION,ID,value,prior.updateTime);if(!d)throw Error('WRITE_UNKNOWN');return fs.documentData(d);}};
}
export async function loadLinkedInCredential({env=process.env,storeFactory=oauthStore,now=Date.now}={}) {
  if (!oauthConfigured(env)) return {state:'NOT_CONFIGURED'};
  const record=await (await storeFactory()).read();
  if (!record?.ciphertext) return {state:'DISCONNECTED'};
  if(record.member!==env.RQS_LINKEDIN_MEMBER_ID || record.client!==env.RQS_LINKEDIN_CLIENT_ID || !Number.isSafeInteger(record.expiresAt)) return {state:'RECONNECT_REQUIRED'};
  if(record.expiresAt<=now()+60000)return {state:'EXPIRED',expiresAt:record.expiresAt};
  try { return {state:'CONNECTED',expiresAt:record.expiresAt,accessToken:open(record.ciphertext,env,record.expiresAt)}; }
  catch { return {state:'RECONNECT_REQUIRED'}; }
}
const cookie = (v,age) => `${COOKIE}=${v}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Lax`;
function cookieValue(req) { const items=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'=')); return items.length===1?items[0].slice(COOKIE.length+1):''; }
const exact = (input,fields) => input && !Array.isArray(input) && Object.keys(input).length===fields.length && fields.every(x=>Object.hasOwn(input,x));
export const OAUTH_ACTIONS=Object.freeze(['linkedin-connect-status','linkedin-connect-start','linkedin-disconnect']);
// Called only after existing admin session, origin, CSRF and simulator checks.
export async function handleLinkedInOAuth(input,{env=process.env,storeFactory=oauthStore,now=Date.now}={}) {
  if(!OAUTH_ACTIONS.includes(input?.action)||!exact(input,input?.action==='linkedin-disconnect'?['action','confirm']:['action']))return fail(400,'INVALID_LINKEDIN_REQUEST');
  if(input.action==='linkedin-connect-status'){
    try { const {state,expiresAt}=await loadLinkedInCredential({env,storeFactory,now});return ok({state,expiresAt:expiresAt??null}); }
    catch {return fail(503,'LINKEDIN_CONNECTION_UNAVAILABLE');}
  }
  if(!oauthConfigured(env))return fail(403,'LINKEDIN_OAUTH_DISABLED');
  try {
    const store=await storeFactory(), prior=await store.read();
    if(input.action==='linkedin-disconnect'){
      if(input.confirm!==true)return fail(400,'LINKEDIN_CONFIRMATION_REQUIRED');
      if(prior)await store.update(prior,{ciphertext:null,expiresAt:null,stateHash:null,browserHash:null,flowExpiresAt:null,flow:'DISCONNECTED'});
      return {...ok({state:'DISCONNECTED'}),cookie:cookie('',0)};
    }
    const state=randomBytes(32).toString('base64url'), browser=randomBytes(32).toString('base64url');
    const value={stateHash:digest(state),browserHash:digest(browser),flowExpiresAt:now()+10*60*1000,flow:'PENDING'};
    const saved=prior?await store.update(prior,value):await store.create(value);
    if(saved?.stateHash!==value.stateHash||saved.flow!=='PENDING')throw Error('WRITE_UNKNOWN');
    const url=new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.search=new URLSearchParams({response_type:'code',client_id:env.RQS_LINKEDIN_CLIENT_ID,redirect_uri:CALLBACK,state,scope:SCOPE}).toString();
    return {...ok({authorizationUrl:url.href}),cookie:cookie(browser,600)};
  }catch{return fail(503,'LINKEDIN_CONNECTION_UNAVAILABLE');}
}
// GET callback uses a short-lived, single-use state and separate browser-bound Lax cookie.
// It never relies on weakening the existing Strict admin session cookie.
export async function completeLinkedInOAuth(req,{env=process.env,storeFactory=oauthStore,fetchImpl=globalThis.fetch,now=Date.now}={}) {
  if(!oauthConfigured(env)||req.method!=='GET'||req.headers?.host!=='raquelsynths.com')return {status:403,success:false};
  try {
    const url=new URL(req.url,CALLBACK); if(url.origin!=='https://raquelsynths.com'||url.pathname!==new URL(CALLBACK).pathname)return {status:400,success:false};
    const state=url.searchParams.get('state'), browser=cookieValue(req);
    if(url.searchParams.getAll('state').length!==1||!NONCE.test(state||'')||!NONCE.test(browser))return {status:400,success:false};
    const store=await storeFactory(), prior=await store.read();
    if(prior?.flow!=='PENDING'||!Number.isSafeInteger(prior.flowExpiresAt)||prior.flowExpiresAt<=now()||!equal(prior.stateHash,digest(state))||!equal(prior.browserHash,digest(browser)))return {status:403,success:false};
    // Compare-and-set consumes state before exchanging any authorization code.
    const claimed=await store.update(prior,{flow:'CONSUMED',stateHash:null,browserHash:null,flowExpiresAt:null});
    if(claimed?.flow!=='CONSUMED'||!claimed.updateTime)throw Error('CLAIM_UNKNOWN');
    const code=url.searchParams.get('code');
    if(url.searchParams.has('error')||url.searchParams.getAll('code').length!==1||!clean(code,4096))return {status:400,success:false,cookie:cookie('',0)};
    const response=await fetchImpl('https://www.linkedin.com/oauth/v2/accessToken',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:CALLBACK,client_id:env.RQS_LINKEDIN_CLIENT_ID,client_secret:env.RQS_LINKEDIN_CLIENT_SECRET}).toString(),redirect:'error',signal:AbortSignal.timeout(15000)});
    if(response.status!==200)throw Error('TOKEN_REJECTED');
    const token=await response.json();
    if(!clean(token.access_token,16384)||!Number.isSafeInteger(token.expires_in)||token.expires_in<=60||token.expires_in>366*86400||String(token.token_type||'Bearer').toLowerCase()!=='bearer')throw Error('TOKEN_INVALID');
    if(token.scope!==undefined && !SCOPE.split(' ').every(s=>String(token.scope).split(/[ ,]+/).includes(s)))throw Error('SCOPE_MISMATCH');
    const identity=await fetchImpl('https://api.linkedin.com/v2/userinfo',{method:'GET',headers:{Authorization:`Bearer ${token.access_token}`},redirect:'error',signal:AbortSignal.timeout(15000)});
    if(identity.status!==200||(await identity.json())?.sub!==env.RQS_LINKEDIN_MEMBER_ID)throw Error('MEMBER_MISMATCH');
    const expiresAt=now()+token.expires_in*1000;
    const ciphertext=seal(token.access_token,env,expiresAt);
    const saved=await store.update(claimed,{ciphertext,expiresAt,member:env.RQS_LINKEDIN_MEMBER_ID,client:env.RQS_LINKEDIN_CLIENT_ID,flow:'CONNECTED'});
    if(saved?.flow!=='CONNECTED'||saved.ciphertext!==ciphertext||saved.expiresAt!==expiresAt)throw Error('WRITE_UNKNOWN');
    return {status:200,success:true,cookie:cookie('',0)};
  }catch{return {status:503,success:false,cookie:cookie('',0)};}
}
