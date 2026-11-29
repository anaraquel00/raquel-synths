import { parseLocalPortfolioProjection, overlayLocalPortfolio } from './portfolio-projection';
describe('Local portfolio projection',()=>{
  const base=[{id:'web-audio',title:'Static',desc:'Static summary',status:'Static status',link:'https://github.com/example',license:'MIT'}];
  const valid={schemaVersion:1,source:'LOCAL_SIMULATION',projection:{pt:[{id:'web-audio',title:'Simulado',desc:'Resumo',status:'Fundação',link:'https://untrusted.example'}],en:[{id:'web-audio',title:'Simulated',desc:'Summary',status:'Foundation'}]}};
  it('overlays only editorial fields and preserves static identity',()=>{
    const p=parseLocalPortfolioProjection(valid);
    expect(p).not.toBeNull();
    const cards=overlayLocalPortfolio(base,p,'pt');
    expect(cards[0].title).toBe('Simulado');expect(cards[0].link).toBe(base[0].link);expect(cards[0].license).toBe('MIT');
  });
  it('fails closed for malformed, duplicate, unknown and non-local data',()=>{
    expect(parseLocalPortfolioProjection({...valid,source:'STATIC_FALLBACK'})).toBeNull();
    expect(parseLocalPortfolioProjection({...valid,projection:{...valid.projection,en:[]}})).toBeNull();
    expect(parseLocalPortfolioProjection({...valid,projection:{...valid.projection,pt:[{...valid.projection.pt[0],title:'<script>'}]}})).toBeNull();
    expect(parseLocalPortfolioProjection({...valid,projection:{...valid.projection,pt:[...valid.projection.pt,...valid.projection.pt]}})).toBeNull();
    expect(overlayLocalPortfolio(base,null,'en')).toEqual(base);
  });
});
