import { EngineeringContentStudioComponent, StudioDraft } from './engineering-content-studio';

describe('Engineering Content Studio', () => {
  let c: EngineeringContentStudioComponent;
  let network: jasmine.Spy;
  const id = '550e8400-e29b-41d4-a716-446655440000';
  const digest = 'a'.repeat(64);
  const base = { schemaVersion: 1, persistence: 'NOT_WRITTEN', publication: 'UNCHANGED', writesEnabled: false };
  function article(): StudioDraft {
    return { schemaVersion: 1, articleId: id, projectId: 'web-audio', revision: 1, contentType: 'case-study', status: 'draft',
      editorial: { pt: { title:'', summary:'', markdown:'' }, en: { title:'', summary:'', markdown:'' } }, evidenceReference: null };
  }
  function preview(d: StudioDraft) {
    const lang = (l: 'pt'|'en') => ({ title: d.editorial[l].title, summary: d.editorial[l].summary, status: 'RENDERED', html: '<p>Example</p>', diagnostic: { sanitization: 'PASS' } });
    return { ...base, source: 'EDITORIAL_PREVIEW', preview: { articleId: d.articleId, projectId: d.projectId, revision: 1, previewVersion: 1, sourceDigest: digest,
      persistence: 'NOT_WRITTEN', publication: 'UNCHANGED', status: 'draft', languages: { pt: lang('pt'), en: lang('en') } } };
  }
  async function create() {
    network.and.resolveTo({ ...base, source:'LOCAL_DRAFT', article: article() });
    await c.createDraft();
  }
  beforeEach(() => {
    c = new EngineeringContentStudioComponent();
    c.projects = [{ id:'web-audio', title:'Web Audio' }];
    c.projectId.set('web-audio');
    network = jasmine.createSpy('request'); c.request = network;
  });
  afterEach(() => c.ngOnDestroy());
  it('creates a transient draft and preserves both languages', async () => {
    await create(); c.edit('pt','markdown','Português'); c.language.set('en'); c.edit('en','markdown','English');
    expect(c.draft()?.editorial.pt.markdown).toBe('Português'); expect(c.draft()?.editorial.en.markdown).toBe('English');
    expect(c.dirty()).toBeTrue(); expect(network.calls.count()).toBe(1);
  });
  it('rejects a mismatched draft identity', async () => {
    network.and.resolveTo({ ...base, source:'LOCAL_DRAFT', article: { ...article(), projectId:'other' } });
    await c.createDraft(); expect(c.draft()).toBeNull();
  });
  it('invalidates preview on editing', async () => {
    await create(); network.and.resolveTo(preview(c.draft()!)); await c.renderPreview();
    expect(c.preview()?.sourceDigest).toBe(digest); c.edit('pt','markdown','changed'); expect(c.preview()).toBeNull(); expect(c.review()).toBeNull();
  });
  it('keeps a draft on failed preview', async () => {
    await create(); c.edit('pt','markdown','keep'); network.and.rejectWith(new Error('network'));
    await c.renderPreview(); expect(c.draft()?.editorial.pt.markdown).toBe('keep'); expect(c.preview()).toBeNull(); expect(c.error()).toBeTruthy();
  });
  it('links only an observation for the current project', async () => {
    await create(); const candidate = { commitSha:'b'.repeat(40), releaseTag:null };
    c.observations = { other: { evidenceCandidate: candidate } }; c.linkEvidence(); expect(c.draft()?.evidenceReference).toBeNull();
    c.observations = { 'web-audio': { evidenceCandidate: candidate } }; c.linkEvidence(); expect(c.draft()?.evidenceReference).toEqual(candidate);
  });
  it('serializes operations and blocks editing during preview', async () => {
    await create(); let resolve!: (value: unknown) => void;
    network.and.returnValue(new Promise(done => { resolve = done; })); const pending = c.renderPreview();
    c.edit('pt','markdown','blocked'); await c.renderPreview(); expect(network.calls.count()).toBe(2); expect(c.draft()?.editorial.pt.markdown).toBe('');
    resolve(preview(c.draft()!)); await pending; expect(c.busy()).toBeFalse();
  });
  it('rejects stale review and invalidates acknowledgement on edit', async () => {
    await create(); network.and.resolveTo(preview(c.draft()!)); await c.renderPreview();
    const review = { articleId:id, revision:1, previewVersion:1, sourceDigest:digest, status:'READY_FOR_MANUAL_REVIEW', issues:[], approval:'NOT_GRANTED', evidenceVerification:'NOT_PERFORMED' };
    network.and.resolveTo({ ...base, source:'EDITORIAL_REVIEW', review:{...review, sourceDigest:'b'.repeat(64)} });
    await c.reviewDraft(); expect(c.review()).toBeNull();
    network.and.resolveTo({ ...base, source:'EDITORIAL_REVIEW', review }); await c.reviewDraft(); c.acknowledge(); expect(c.acknowledged()).toBeTrue();
    c.edit('en','title','changed'); expect(c.acknowledged()).toBeFalse(); expect(c.review()).toBeNull();
  });
  it('retains local edits on content session expiry and blocks further requests', async () => {
    await create(); c.edit('pt','markdown','preserve'); network.and.rejectWith(Object.assign(new Error('ADMIN_REQUEST_FAILED'), { status:401 }));
    await c.renderPreview(); expect(c.sessionExpired()).toBeTrue(); expect(c.draft()?.editorial.pt.markdown).toBe('preserve');
    await c.renderPreview(); expect(network.calls.count()).toBe(2);
  });
  it('imports a local JSON draft only after server preview validation', async () => {
    const d = article(); d.editorial.pt.markdown = 'Imported';
    network.and.resolveTo(preview(d));
    const input = document.createElement('input'); input.type = 'file';
    const files = new DataTransfer(); files.items.add(new File([JSON.stringify(d)], 'draft.json', {type:'application/json'})); input.files = files.files;
    await c.importFile({ target:input } as unknown as Event);
    expect(c.draft()?.editorial.pt.markdown).toBe('Imported'); expect(c.preview()?.sourceDigest).toBe(digest); expect(c.dirty()).toBeFalse();
  });
  it('warns before discarding dirty draft', async () => {
    await create(); c.edit('pt','markdown','keep'); spyOn(window,'confirm').and.returnValue(false); c.discard(); expect(c.draft()).not.toBeNull();
  });

  it('prepares only a locally acknowledged current draft and clears package on editing', async () => {
    await create();
    await c.preparePublication(); expect(network.calls.count()).toBe(1);
    network.and.resolveTo(preview(c.draft()!)); await c.renderPreview();
    const review = { articleId:id, revision:1, previewVersion:1, sourceDigest:digest, status:'READY_FOR_MANUAL_REVIEW', issues:[], approval:'NOT_GRANTED', evidenceVerification:'NOT_PERFORMED' };
    network.and.resolveTo({...base,source:'EDITORIAL_REVIEW',review}); await c.reviewDraft(); c.acknowledge();
    network.and.resolveTo({...base,source:'PUBLICATION_PACKAGE',publicationPackage:{packageVersion:1,articleId:id,projectId:'web-audio',revision:1,sourceDigest:digest,previewVersion:1,target:'linkedin-post',language:'pt',format:'text',text:'Example',textDigest:'b'.repeat(64),preparedAt:'2026-11-27T10:00:00.000Z',state:'PREPARED_LOCAL',evidenceVerification:'NOT_PERFORMED',approval:'NOT_GRANTED',publication:'NOT_PERFORMED'}});
    await c.preparePublication(); expect(c.publicationPackage()?.text).toBe('Example'); expect(c.preparationHistory().length).toBe(1);
    c.edit('pt','title','Edited'); expect(c.publicationPackage()).toBeNull(); expect(c.canPreparePublication()).toBeFalse(); expect(c.preparationHistory().length).toBe(1);
  });
  it('requires explicit server capability and persists exact revision with evidence', async () => {
    await create();
    c.edit('pt','title','Título');
    c.observations={'web-audio':{evidenceCandidate:{commitSha:'b'.repeat(40),releaseTag:null}}}; c.linkEvidence();
    await c.saveStored(); expect(network.calls.count()).toBe(1);
    network.and.resolveTo({schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:false});
    await c.checkSimulation(); expect(c.simulation()).toBeTrue();
    const wrap=(result:unknown)=>({schemaVersion:1,source:'LOCAL_SIMULATION',persistence:'LOCAL_FILE',remoteWritesEnabled:false,result});
    network.and.callFake(async (input:any)=>{
      if(input.action==='create-article') {expect(input.article.evidenceReference).toBeNull();return wrap({article:input.article,sourceDigest:digest});}
      if(input.action==='update-article') {expect(input.expectedRevision).toBe(1);expect(input.sourceDigest).toBe(digest);expect(input.article.evidenceReference.commitSha).toBe('b'.repeat(40));return wrap({article:input.article,sourceDigest:'c'.repeat(64)});}
      throw new Error('unexpected action');
    });
    await c.saveStored();expect(c.draft()?.revision).toBe(2);expect(c.stored()?.sourceDigest).toBe('c'.repeat(64));expect(c.dirty()).toBeFalse();expect(c.approved()).toBeFalse();
    c.edit('en','title','Changed');expect(c.dirty()).toBeTrue();expect(c.canApproveStored()).toBeFalse();
  });
  it('rejects remote capability responses and performs no persistent operation',async()=>{
    await create();network.and.resolveTo({schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:true});
    await c.checkSimulation();expect(c.simulation()).toBeFalse();await c.saveStored();expect(network.calls.count()).toBe(2);
  });
  it('guided review refuses incomplete content and never requests approval', async () => {
    await create(); await c.prepareReview();
    expect(network.calls.count()).toBe(1); expect(c.error()).toContain('PT/EN');
    expect(c.guidedBusy()).toBeFalse();
  });
  it('guided review sequences capability, preview and review without granting approval', async () => {
    await create();
    for (const lang of ['pt','en'] as const) for (const field of ['title','summary','markdown'] as const) c.edit(lang,field,'Text');
    c.observations={'web-audio':{evidenceCandidate:{commitSha:'b'.repeat(40),releaseTag:null}}}; c.linkEvidence();
    network.and.callFake(async (input:any)=>{
      if(input.action==='workflow-status') return {schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:false,remoteWritesEnabled:false};
      if(input.action==='preview-article') return preview(c.draft()!);
      if(input.action==='review-article') return {...base,source:'EDITORIAL_REVIEW',review:{articleId:id,revision:1,previewVersion:1,sourceDigest:digest,status:'READY_FOR_MANUAL_REVIEW',issues:[],approval:'NOT_GRANTED',evidenceVerification:'NOT_PERFORMED'}};
      throw new Error('unexpected action');
    });
    await c.prepareReview();
    expect(network.calls.allArgs().map(args=>args[0].action)).toEqual(['new-article-draft','workflow-status','preview-article','review-article']);
    expect(c.review()?.status).toBe('READY_FOR_MANUAL_REVIEW'); expect(c.acknowledged()).toBeFalse(); expect(c.approved()).toBeFalse();
  });
  it('guided review stops when capability response allows remote writes', async () => {
    await create();
    for (const lang of ['pt','en'] as const) for (const field of ['title','summary','markdown'] as const) c.edit(lang,field,'Text');
    c.observations={'web-audio':{evidenceCandidate:{commitSha:'b'.repeat(40),releaseTag:null}}}; c.linkEvidence();
    network.and.resolveTo({schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:true});
    await c.prepareReview(); expect(network.calls.count()).toBe(2); expect(c.review()).toBeNull(); expect(c.guidedBusy()).toBeFalse();
  });
  it('consults the selected project without automatically linking evidence', async () => {
    await create(); const observe=jasmine.createSpy('observe').and.resolveTo(true); c.observeEvidence=observe;
    await c.consultEvidence(); expect(observe).toHaveBeenCalledOnceWith('web-audio'); expect(c.draft()?.evidenceReference).toBeNull();
  });

  it('guided review persists before preview and preserves language and maturity', async () => {
    await create();
    for (const lang of ['pt','en'] as const) for (const field of ['title','summary','markdown'] as const) c.edit(lang,field,'Text');
    c.observations={'web-audio':{evidenceCandidate:{commitSha:'b'.repeat(40),releaseTag:null}}}; c.linkEvidence();
    c.language.set('en'); c.maturity.set('mvp-in-progress');
    const updatedDigest='c'.repeat(64);
    const wrap=(result:unknown)=>({schemaVersion:1,source:'LOCAL_SIMULATION',persistence:'LOCAL_FILE',remoteWritesEnabled:false,result});
    network.and.callFake(async (input:any)=>{
      if(input.action==='workflow-status') return {schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:false};
      if(input.action==='create-article') return wrap({article:input.article,sourceDigest:digest});
      if(input.action==='update-article') return wrap({article:input.article,sourceDigest:updatedDigest});
      if(input.action==='preview-article') { const result=preview(input.article); return {...result,preview:{...result.preview,revision:input.article.revision,sourceDigest:updatedDigest}}; }
      if(input.action==='review-article') return {...base,source:'EDITORIAL_REVIEW',review:{articleId:id,revision:2,previewVersion:1,sourceDigest:updatedDigest,status:'READY_FOR_MANUAL_REVIEW',issues:[],approval:'NOT_GRANTED',evidenceVerification:'NOT_PERFORMED'}};
      throw new Error('unexpected action');
    });
    await c.prepareReview();
    expect(network.calls.allArgs().map(args=>args[0].action)).toEqual(['new-article-draft','workflow-status','create-article','update-article','preview-article','review-article']);
    expect(c.stored()?.revision).toBe(2); expect(c.language()).toBe('en'); expect(c.maturity()).toBe('mvp-in-progress');
    expect(c.approved()).toBeFalse(); expect(c.canApproveStored()).toBeFalse(); c.acknowledge(); expect(c.canApproveStored()).toBeTrue();
    c.edit('en','title','Changed'); expect(c.canApproveStored()).toBeFalse();
  });
  it('allows saving a draft before evidence is attached', async () => {
    await create(); c.edit('pt','title','Title');
    network.and.callFake(async (input:any)=>{
      if(input.action==='workflow-status') return {schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:false};
      if(input.action==='create-article') return {schemaVersion:1,source:'LOCAL_SIMULATION',persistence:'LOCAL_FILE',remoteWritesEnabled:false,result:{article:input.article,sourceDigest:digest}};
      throw new Error('unexpected action');
    });
    await c.saveDraftGuided(); expect(c.stored()?.revision).toBe(1); expect(c.draft()?.evidenceReference).toBeNull(); expect(c.approved()).toBeFalse();
  });

  it('prepares review with one authorized synthetic evidence consultation and no implicit approval', async () => {
    await create();
    for (const lang of ['pt','en'] as const) for (const field of ['title','summary','markdown'] as const) c.edit(lang,field,'Text');
    c.observeEvidence=jasmine.createSpy('observe').and.resolveTo({commitSha:'b'.repeat(40),releaseTag:null});
    const updatedDigest='c'.repeat(64);
    const wrap=(result:unknown)=>({schemaVersion:1,source:'LOCAL_SIMULATION',persistence:'LOCAL_FILE',remoteWritesEnabled:false,result});
    network.and.callFake(async (input:any)=>{
      if(input.action==='workflow-status') return {schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:true,remoteWritesEnabled:false};
      if(input.action==='create-article') return wrap({article:input.article,sourceDigest:digest});
      if(input.action==='update-article') return wrap({article:input.article,sourceDigest:updatedDigest});
      if(input.action==='preview-article') {const r=preview(input.article);return {...r,preview:{...r.preview,revision:2,sourceDigest:updatedDigest}};}
      if(input.action==='review-article') return {...base,source:'EDITORIAL_REVIEW',review:{articleId:id,revision:2,previewVersion:1,sourceDigest:updatedDigest,status:'READY_FOR_MANUAL_REVIEW',issues:[],approval:'NOT_GRANTED',evidenceVerification:'NOT_PERFORMED'}};
      if(input.action==='approve-article') return wrap({state:'APPROVED_LOCAL_SIMULATION',articleId:id,revision:2,sourceDigest:updatedDigest});
      throw new Error('unexpected action');
    });
    await c.prepareReview();
    expect(c.observeEvidence).toHaveBeenCalledOnceWith('web-audio'); expect(c.step()).toBe('review');
    expect(c.approved()).toBeFalse(); expect(c.acknowledged()).toBeFalse();
    const confirm=spyOn(window,'confirm').and.returnValue(false); const before=network.calls.count();
    await c.confirmReviewedRevision(); expect(network.calls.count()).toBe(before); expect(c.acknowledged()).toBeFalse();
    confirm.and.returnValue(true); await c.confirmReviewedRevision(); expect(c.approved()).toBeTrue(); expect(c.step()).toBe('publication');
    expect(network.calls.mostRecent().args[0].action).toBe('approve-article');
    c.returnToEditor(); c.edit('pt','title','Changed'); expect(c.step()).toBe('edit'); expect(c.approved()).toBeFalse(); expect(c.canPreparePublication()).toBeFalse();
  });
  it('does not automatically consult evidence outside local simulation', async () => {
    await create(); for (const lang of ['pt','en'] as const) for (const field of ['title','summary','markdown'] as const) c.edit(lang,field,'Text');
    c.observeEvidence=jasmine.createSpy('observe').and.resolveTo({commitSha:'b'.repeat(40),releaseTag:null});
    network.and.resolveTo({schemaVersion:1,source:'WORKFLOW_STATUS',localSimulationEnabled:false,remoteWritesEnabled:false});
    await c.prepareReview(); expect(c.observeEvidence).not.toHaveBeenCalled(); expect(c.draft()?.evidenceReference).toBeNull(); expect(c.step()).toBe('edit');
  });

  it('previews a separate LinkedIn post and requires explicit confirmation; edits invalidate approval', async () => {
    await create(); c.edit('pt','title','Title'); c.edit('pt','summary','Summary'); c.edit('pt','markdown','## Full article');
    const wrap=(result:unknown)=>({source:'LINKEDIN_EDITORIAL',result});
    network.and.callFake(async (input:any)=>{
      if(input.action==='linkedin-status') return wrap({enabled:true});
      if(input.action==='linkedin-preview') return wrap({articleId:id,revision:1,language:'pt',text:'Title\n\nFULL ARTICLE',approvalDigest:digest});
      if(input.action==='linkedin-delivery') return wrap({state:'NOT_STARTED'});
      if(input.action==='linkedin-publish') { expect(input.ownerConfirmation).toBeTrue(); expect(input.approvalDigest).toBe(digest); return wrap({state:'PUBLISHED',url:'https://www.linkedin.com/feed/update/urn:li:share:123/'}); }
      throw Error('unexpected action');
    });
    await c.previewLinkedIn(); expect(c.canPublishLinkedIn()).toBeTrue();
    const confirm=spyOn(window,'confirm').and.returnValue(false); const before=network.calls.count();
    await c.publishLinkedIn(); expect(network.calls.count()).toBe(before);
    confirm.and.returnValue(true); await c.publishLinkedIn(); expect(c.linkedinReceipt()?.state).toBe('PUBLISHED'); expect(c.canPublishLinkedIn()).toBeFalse();
    c.edit('pt','markdown','Changed'); expect(c.linkedinPreview()).toBeNull(); expect(c.canPublishLinkedIn()).toBeFalse();
  });
  it('counts title and full body and blocks over-limit posts', async () => {
    await create(); c.edit('pt','title','Title'); c.edit('pt','markdown','x'.repeat(2993));
    expect(c.linkedinPostText().length).toBe(3000); expect(c.linkedinPostValid()).toBeTrue();
    c.edit('pt','markdown','x'.repeat(2994)); expect(c.linkedinPostText().length).toBe(3001); expect(c.linkedinPostValid()).toBeFalse();
    network.and.resolveTo({source:'LINKEDIN_EDITORIAL',result:{enabled:true}});
    await c.previewLinkedIn(); expect(network.calls.count()).toBe(2); expect(c.linkedinNotice()).toContain('3.000'); expect(c.canPublishLinkedIn()).toBeFalse();
  });
  it('previews translation and requires explicit apply without changing source', async () => {
    await create(); c.edit('pt','title','Título'); c.edit('pt','summary','Resumo'); c.edit('pt','markdown','## Texto');
    const confirm=spyOn(window,'confirm').and.returnValue(true);
    network.and.resolveTo({source:'ENGINEERING_TRANSLATION',result:{articleId:id,revision:1,source:'pt',target:'en',fields:{title:'Title',summary:'Summary',markdown:'## Text'}}});
    await c.translateArticle(); expect(c.translationCandidate()?.fields.markdown).toBe('## Text');
    expect(c.draft()?.editorial.en.title).toBe('');
    confirm.and.returnValue(false); c.applyTranslation(); expect(c.draft()?.editorial.en.title).toBe('');
    confirm.and.returnValue(true); c.applyTranslation(); expect(c.draft()?.editorial.en.title).toBe('Title');
    expect(c.draft()?.editorial.pt.markdown).toBe('## Texto'); expect(c.language()).toBe('en');
  });
  it('blocks LinkedIn in simulation and when server capability is disabled', async () => {
    await create(); c.simulation.set(true); await c.previewLinkedIn(); expect(network.calls.count()).toBe(1);
    c.simulation.set(false); network.and.resolveTo({source:'LINKEDIN_EDITORIAL',result:{enabled:false}});
    await c.previewLinkedIn(); expect(network.calls.count()).toBe(2); expect(c.canPublishLinkedIn()).toBeFalse();
  });

  it('queries OAuth status without changing the draft and rejects an untrusted authorization URL', async () => {
    await create(); c.edit('pt','summary','Keep draft');
    network.and.resolveTo({source:'LINKEDIN_EDITORIAL',result:{state:'CONNECTED',expiresAt:1799999999000}});
    await c.checkLinkedInConnection(); expect(c.linkedinConnection()).toBe('CONNECTED');
    expect(c.linkedinExpiration()).toBeTruthy(); expect(c.draft()?.editorial.pt.summary).toBe('Keep draft');
    network.and.resolveTo({source:'LINKEDIN_EDITORIAL',result:{authorizationUrl:'https://evil.example/oauth/v2/authorization'}});
    await c.startLinkedInConnection(); expect(c.linkedinAuthorizationUrl()).toBe('');
    expect(c.linkedinConnectionNotice()).toBeTruthy();
  });
  it('accepts only the configured LinkedIn OAuth URL and does not navigate away', async () => {
    const url=new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.search=new URLSearchParams({response_type:'code',redirect_uri:'https://raquelsynths.com/api/admin/engineering-portfolio',state:'a'.repeat(43)}).toString();
    network.and.resolveTo({source:'LINKEDIN_EDITORIAL',result:{authorizationUrl:url.href}});
    await c.startLinkedInConnection(); expect(c.linkedinAuthorizationUrl()).toBe(url.href);
  });
});
