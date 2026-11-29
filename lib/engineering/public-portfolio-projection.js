import { ENGINEERING_PROJECTS, getEngineeringProject } from './project-registry.js';

const MATURITY = Object.freeze({
  foundation: ['Fundação','Foundation'],
  'mvp-planned': ['MVP planejado','MVP planned'],
  'mvp-in-progress': ['MVP em desenvolvimento','MVP in progress'],
  'mvp-validated': ['MVP validado','MVP validated'],
  maintained: ['Em manutenção','Maintained'],
  archived: ['Arquivado','Archived']
});
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/;
function fail() { throw new Error('ENGINEERING_PUBLIC_SNAPSHOT_REJECTED'); }
function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype,null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== names.length || !names.every(key=>Object.hasOwn(value,key))) fail();
}
function plain(value,max) {
  if (typeof value !== 'string' || !value || value.length>max || value.trim()!==value || /[\u0000-\u001f\u007f-\u009f<>]/u.test(value)) fail();
  return value;
}
function timestamp(value) {
  if (typeof value!=='string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString()!==value) fail();
}
function id(value) { if (typeof value!=='string' || !ID.test(value)) fail(); return value; }

// IMPORTANT: this is a shape/projection contract, NOT an approval operation.
// Only a future trusted server repository may provide the active pointer and
// immutable published snapshot. Never call with request bodies or draft JSON.
export function projectPublishedPortfolio(entries) {
  if (!Array.isArray(entries) || entries.length>ENGINEERING_PROJECTS.length) fail();
  const result = new Map();
  for (const entry of entries) {
    fields(entry,['projectId','activeSnapshotId','snapshot']);
    const project = getEngineeringProject(entry.projectId);
    if (result.has(project.id)) fail();
    const snapshot = entry.snapshot;
    fields(snapshot,['schemaVersion','snapshotId','projectId','repositoryId','sourceRevision','state','maturity','editorial','commitSha','publishedAt']);
    if (snapshot.schemaVersion!==1 || id(snapshot.snapshotId)!==id(entry.activeSnapshotId) ||
        snapshot.projectId!==project.id || snapshot.repositoryId!==project.repositoryId ||
        !Number.isSafeInteger(snapshot.sourceRevision) || snapshot.sourceRevision<1 ||
        snapshot.state!=='published' || !Object.hasOwn(MATURITY,snapshot.maturity) ||
        typeof snapshot.commitSha!=='string' || !SHA.test(snapshot.commitSha)) fail();
    timestamp(snapshot.publishedAt);
    fields(snapshot.editorial,['pt','en']);
    const languages = {};
    for (const [index,lang] of ['pt','en'].entries()) {
      const content=snapshot.editorial[lang]; fields(content,['title','description']);
      languages[lang]={ id:project.id,title:plain(content.title,160),desc:plain(content.description,600),
        status:MATURITY[snapshot.maturity][index], icon:project.icon, license:project.license, link:project.repositoryUrl };
    }
    result.set(project.id,languages);
  }
  return {pt:ENGINEERING_PROJECTS.filter(p=>result.has(p.id)).map(p=>result.get(p.id).pt),
    en:ENGINEERING_PROJECTS.filter(p=>result.has(p.id)).map(p=>result.get(p.id).en)};
}

// Overlay only the four engineering cards, retaining static CTA labels.
// Any malformed snapshot set falls back entirely to the static catalog.
export function resolvePublicPortfolio(staticCards, entries, language) {
  if (!['pt','en'].includes(language) || !Array.isArray(staticCards)) fail();
  try {
    const cards=projectPublishedPortfolio(entries)[language];
    return staticCards.map(card=>{
      const projected=cards.find(candidate=>candidate.id===card.id);
      return projected ? {...card,...projected} : {...card};
    });
  } catch { return staticCards.map(card=>({...card})); }
}
