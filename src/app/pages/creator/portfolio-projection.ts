// Sandbox-only browser projection. The server validates snapshot identity and approval provenance.
// The browser never overlays links, icons, licenses, or non-engineering cards.
const IDS = ['ai-evaluation','angular-qa','web-audio','case-studies'] as const;
const STATUS = {
  pt: ['Fundação','MVP planejado','MVP em desenvolvimento','MVP validado','Em manutenção','Arquivado'],
  en: ['Foundation','MVP planned','MVP in progress','MVP validated','Maintained','Archived']
};
type Overlay = {id:string; title:string; desc:string; status:string};
export type PortfolioProjection = Record<'pt'|'en',Overlay[]>;
function object(v:unknown): v is Record<string,unknown> { return !!v && typeof v==='object' && !Array.isArray(v); }
function plain(v:unknown,max:number): v is string {
  return typeof v==='string' && !!v && v.length<=max && v.trim()===v && !/[\u0000-\u001f\u007f-\u009f<>]/u.test(v);
}
export function parseLocalPortfolioProjection(value:unknown): PortfolioProjection|null {
  if (!object(value) || value['schemaVersion']!==1 || value['source']!=='LOCAL_SIMULATION' || !object(value['projection'])) return null;
  const result:PortfolioProjection={pt:[],en:[]};
  for (const lang of ['pt','en'] as const) {
    const items=value['projection'][lang];
    if (!Array.isArray(items) || items.length>IDS.length) return null;
    const seen=new Set<string>();
    for (const item of items) {
      if (!object(item) || typeof item['id']!=='string' || !IDS.some(id=>id===item['id']) || seen.has(item['id']) ||
          !plain(item['title'],160) || !plain(item['desc'],600) || typeof item['status']!=='string' || !STATUS[lang].includes(item['status'])) return null;
      seen.add(item['id']);
      result[lang].push({id:item['id'],title:item['title'],desc:item['desc'],status:item['status']});
    }
  }
  if (result.pt.length!==result.en.length || result.pt.some(card=>!result.en.some(other=>other.id===card.id))) return null;
  return result;
}
export function overlayLocalPortfolio<T extends Overlay>(cards:readonly T[], projection:PortfolioProjection|null, lang:'pt'|'en'): T[] {
  return cards.map(card=>{
    const item=projection?.[lang].find(candidate=>candidate.id===card.id);
    return item ? {...card,title:item.title,desc:item.desc,status:item.status} : {...card};
  });
}
