import { validateEngineeringArticleDraft } from './article-schema.js';
import { translationPlan } from '../../src/app/pages/engineering-portfolio-admin/editorial-text.js';
import { requireEngineeringProduction } from './environment-guard.js';

export const TRANSLATION_ACTION = 'translate-article';
const fail=(status,code)=>({status,body:{error:code}});

// Separate scope, reuse the existing production WIF identity. No API key in browser.
async function googleTranslate({env,segments,source,target,projectId}) {
  const [{IdentityPoolClient},{buildEngineeringAuthOptions}] = await Promise.all([
    import('google-auth-library'), import('./google-auth.js')
  ]);
  const auth = new IdentityPoolClient({...buildEngineeringAuthOptions(env),scopes:['https://www.googleapis.com/auth/cloud-translation']});
  const access = await auth.getAccessToken();
  const token = typeof access==='string'?access:access?.token;
  if(!token) throw Error('TRANSLATION_AUTH_UNAVAILABLE');
  const response = await fetch(`https://translation.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/locations/global:translateText`,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','x-goog-user-project':projectId},
    body:JSON.stringify({contents:segments,mimeType:'text/plain',sourceLanguageCode:source,targetLanguageCode:target})
  });
  if(!response.ok) throw Error('TRANSLATION_PROVIDER_UNAVAILABLE');
  const body=await response.json();
  return body.translations?.map(item=>item.translatedText);
}

export async function handleEngineeringTranslation(input,{env=process.env,translate=googleTranslate}={}) {
  if(env.ENGINEERING_TRANSLATION_ENABLED!=='true') return fail(403,'TRANSLATION_DISABLED');
  let config;
  try { config=requireEngineeringProduction(env); } catch { return fail(403,'TRANSLATION_DISABLED'); }
  if(!input || Object.keys(input).length!==3 || !['action','article','source'].every(k=>Object.hasOwn(input,k)) || input.action!==TRANSLATION_ACTION || !['pt','en'].includes(input.source)) return fail(400,'TRANSLATION_INVALID_REQUEST');
  let article,plan; const source=input.source,target=source==='pt'?'en':'pt';
  try {
    if(Buffer.byteLength(JSON.stringify(input),'utf8')>768*1024) return fail(413,'TRANSLATION_TOO_LONG');
    article=validateEngineeringArticleDraft(input.article);
    const fields=article.editorial[source];
    if(!fields.title || !fields.summary || !fields.markdown.trim()) return fail(400,'TRANSLATION_INCOMPLETE_SOURCE');
    plan=translationPlan(fields);
  } catch(error) { return fail(['TRANSLATION_TOO_LONG','TRANSLATION_TOO_MANY_SEGMENTS'].includes(error?.message)?422:400,'TRANSLATION_INVALID_OR_TOO_LONG'); }
  try {
    const translated=plan.segments.length?await translate({env,segments:plan.segments,source,target,projectId:config.projectId}):[];
    const fields=plan.restore(translated);
    const checked=validateEngineeringArticleDraft({...article,editorial:{...article.editorial,[target]:fields}});
    return {status:200,body:{source:'ENGINEERING_TRANSLATION',result:{articleId:article.articleId,revision:article.revision,source,target,fields:checked.editorial[target]}}};
  } catch { return fail(503,'TRANSLATION_UNAVAILABLE_OR_INVALID_RESULT'); }
}
