import { Component, HostListener, Input, OnDestroy, signal } from '@angular/core';
import { formatLinkedInText, TRANSLATION_SOURCE_LIMIT } from './editorial-text.js';

export const CONTENT_TYPES = ['case-study', 'architecture-note', 'technical-article', 'experiment-report', 'release-note'] as const;
type ContentType = typeof CONTENT_TYPES[number];
type Language = 'pt' | 'en';
type TextFields = { title: string; summary: string; markdown: string };
type Candidate = { commitSha: string; releaseTag: string | null };
export interface StudioDraft {
  schemaVersion: 1;
  articleId: string;
  projectId: string;
  revision: number;
  contentType: ContentType;
  status: 'draft';
  editorial: Record<Language, TextFields>;
  evidenceReference: Candidate | null;
}
interface LanguagePreview {
  title: string;
  summary: string;
  status: 'RENDERED' | 'EMPTY' | 'REJECTED';
  html: string | null;
  diagnostic: { sanitization: string } | null;
}
interface Preview {
  articleId: string;
  projectId: string;
  revision: number;
  previewVersion: number;
  sourceDigest: string;
  languages: Record<Language, LanguagePreview>;
}
const PUBLICATION_TARGETS = ['linkedin-post','linkedin-article','aws-builder-center'] as const;
type PublicationTarget = typeof PUBLICATION_TARGETS[number];
interface PublicationPackage {
  packageVersion: 1; articleId: string; projectId: string; revision: number;
  sourceDigest: string; previewVersion: number; target: PublicationTarget; language: Language;
  format: 'text'|'markdown'; text: string; textDigest: string; preparedAt: string;
  state: 'PREPARED_LOCAL'; evidenceVerification: 'NOT_PERFORMED'; approval: 'NOT_GRANTED'; publication: 'NOT_PERFORMED';
}
type HistoryEntry = Pick<PublicationPackage,'articleId'|'projectId'|'revision'|'target'|'language'|'sourceDigest'|'textDigest'|'preparedAt'|'state'>;
interface Review {
  status: 'BLOCKED' | 'READY_FOR_MANUAL_REVIEW';
  issues: string[];
  sourceDigest: string;
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^(?!0{40}$)[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;
function record(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function envelope(v: unknown, source: string): v is Record<string, any> {
  return record(v) && v['schemaVersion'] === 1 && v['source'] === source &&
    v['persistence'] === 'NOT_WRITTEN' && v['publication'] === 'UNCHANGED' && v['writesEnabled'] === false;
}
function exact(v: Record<string, any>, keys: string[]): boolean {
  return Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
}
function validCandidate(v: unknown): v is Candidate {
  return record(v) && exact(v, ['commitSha','releaseTag']) &&
    typeof v['commitSha'] === 'string' && SHA.test(v['commitSha']) &&
    (v['releaseTag'] === null || (typeof v['releaseTag'] === 'string' &&
      v['releaseTag'].length <= 200 && /^[a-zA-Z0-9._/+.-]+$/.test(v['releaseTag']) &&
      !v['releaseTag'].includes('..') && v['releaseTag'].split('/').every((p: string) => p && !p.startsWith('.') && !p.endsWith('.') && !p.endsWith('.lock'))));
}
function validDraft(v: unknown): v is StudioDraft {
  if (!record(v) || !exact(v, ['schemaVersion','articleId','projectId','revision','contentType','status','editorial','evidenceReference']) ||
      v['schemaVersion'] !== 1 || typeof v['articleId'] !== 'string' || !UUID.test(v['articleId']) ||
      typeof v['projectId'] !== 'string' || (!Number.isSafeInteger(v['revision']) || v['revision'] < 1) || v['status'] !== 'draft' ||
      !CONTENT_TYPES.includes(v['contentType']) || !record(v['editorial']) || !exact(v['editorial'], ['pt','en']) ||
      (v['evidenceReference'] !== null && !validCandidate(v['evidenceReference']))) return false;
  return ['pt','en'].every(lang => {
    const f = v['editorial'][lang];
    return record(f) && exact(f,['title','summary','markdown']) &&
      typeof f['title'] === 'string' && f['title'].length <= 160 &&
      typeof f['summary'] === 'string' && f['summary'].length <= 600 &&
      typeof f['markdown'] === 'string' && f['markdown'].length <= 50000;
  });
}
function readPreview(raw: unknown, draft: StudioDraft): Preview {
  if (!envelope(raw, 'EDITORIAL_PREVIEW')) throw new Error('INVALID_PREVIEW');
  const p = raw['preview'];
  if (!record(p) || p['articleId'] !== draft.articleId || p['projectId'] !== draft.projectId ||
      p['revision'] !== draft.revision || p['previewVersion'] !== 1 ||
      typeof p['sourceDigest'] !== 'string' || !DIGEST.test(p['sourceDigest']) ||
      p['persistence'] !== 'NOT_WRITTEN' || p['publication'] !== 'UNCHANGED' || p['status'] !== 'draft' ||
      !record(p['languages'])) throw new Error('INVALID_PREVIEW');
  const languages = {} as Record<Language, LanguagePreview>;
  for (const lang of ['pt','en'] as const) {
    const r = p['languages'][lang];
    if (!record(r) || r['title'] !== draft.editorial[lang].title || r['summary'] !== draft.editorial[lang].summary ||
        !['RENDERED','EMPTY','REJECTED'].includes(r['status'])) throw new Error('INVALID_PREVIEW');
    if (r['status'] === 'RENDERED') {
      if (typeof r['html'] !== 'string' || !r['html'].trim() || !record(r['diagnostic']) ||
          !['PASS','PASS WITH CHANGES'].includes(r['diagnostic']['sanitization'])) throw new Error('INVALID_PREVIEW');
    } else if (r['html'] !== null || r['diagnostic'] !== null) throw new Error('INVALID_PREVIEW');
    languages[lang] = { title: r['title'], summary: r['summary'], status: r['status'], html: r['html'],
      diagnostic: r['diagnostic'] ? { sanitization: r['diagnostic']['sanitization'] } : null };
  }
  return { articleId: draft.articleId, projectId: draft.projectId, revision: draft.revision,
    previewVersion: p['previewVersion'], sourceDigest: p['sourceDigest'], languages };
}

@Component({
  selector: 'app-engineering-content-studio',
  standalone: true,
  templateUrl: './engineering-content-studio.html',
  styleUrl: './engineering-content-studio.scss'
})
export class EngineeringContentStudioComponent implements OnDestroy {
  @Input({ required: true }) projects: readonly { id: string; title: string }[] = [];
  @Input() observations: Record<string, { evidenceCandidate: Candidate | null }> = {};
  @Input({ required: true }) request!: (body: object) => Promise<unknown>;
  @Input() externalBusy = false;
  @Input() externalBusyCheck?: () => boolean;
  @Input() observeEvidence?: (projectId: string) => Promise<boolean | Candidate | null>;
  readonly guidedBusy = signal(false);
  readonly editingView = signal(false);
  step(): 'edit' | 'review' | 'publication' {
    if (this.editingView() || this.review()?.status !== 'READY_FOR_MANUAL_REVIEW') return 'edit';
    return this.acknowledged() && (!this.simulation() || this.approved()) ? 'publication' : 'review';
  }
  returnToEditor(): void { if (!this.locked() && !this.guidedBusy()) this.editingView.set(true); }
  returnToReview(): void { if (!this.locked() && !this.guidedBusy() && this.review()?.status === 'READY_FOR_MANUAL_REVIEW') this.editingView.set(false); }
  async confirmReviewedRevision(): Promise<void> {
    if (this.locked() || this.guidedBusy() || this.sessionExpired() || this.review()?.status !== 'READY_FOR_MANUAL_REVIEW' ||
        this.review()?.sourceDigest !== this.preview()?.sourceDigest) return;
    if (!this.simulation() || this.approved()) { this.acknowledge(); return; }
    if (!this.readyToApprove() || !window.confirm('Confirma a leitura e a aprovação desta revisão APENAS na simulação local?')) return;
    this.acknowledge();
    if (this.canApproveStored()) await this.submitApproval();
  }
  canConfirmReviewedRevision(): boolean {
    return !this.locked() && !this.guidedBusy() && !this.sessionExpired() && this.review()?.status === 'READY_FOR_MANUAL_REVIEW' &&
      this.review()?.sourceDigest === this.preview()?.sourceDigest && (!this.simulation() || this.approved() || this.readyToApprove());
  }

  missingFields(): string[] {
    const d = this.draft();
    if (!d) return ['Crie ou recupere um artigo'];
    const labels = {title:'título', summary:'resumo', markdown:'Markdown'};
    return (['pt','en'] as const).flatMap(lang =>
      (['title','summary','markdown'] as const).filter(field => !d.editorial[lang][field].trim())
        .map(field => `${lang.toUpperCase()}: ${labels[field]}`));
  }
  async consultEvidence(): Promise<void> {
    const d = this.draft();
    if (!d || !this.observeEvidence || this.locked() || this.guidedBusy() || this.sessionExpired()) return;
    this.error.set(''); this.notice.set('');
    try {
      const available = await this.observeEvidence(d.projectId);
      if (!this.dead) {
        if (available) this.notice.set('Consulta concluída. Confira a referência disponível antes de vinculá-la.');
        else this.error.set('Não foi possível obter uma referência válida para este projeto. Confira a sessão e tente novamente.');
      }
    } catch {
      if (!this.dead) this.error.set('Consulta de evidências não concluída. Confira a sessão e tente novamente.');
    }
  }
  async saveDraftGuided(): Promise<void> {
    if (this.locked() || this.guidedBusy() || this.sessionExpired() || !this.draft()) return;
    this.guidedBusy.set(true); this.error.set(''); this.notice.set('');
    try {
      if (!this.simulation()) await this.checkSimulation();
      if (this.dead || this.error() || this.sessionExpired()) return;
      if (!this.simulation()) { this.notice.set('Persistência indisponível. Exporte o JSON para preservar o rascunho.'); return; }
      await this.saveStored();
    } finally { if (!this.dead) this.guidedBusy.set(false); }
  }
  // One explicit action, existing validated requests only. No approval or snapshot here.
  async prepareReview(): Promise<void> {
    if (this.locked() || this.guidedBusy() || this.sessionExpired() || !this.draft()) return;
    if (this.missingFields().length) {
      this.error.set('Complete os campos PT/EN antes da revisão.'); return;
    }
    this.guidedBusy.set(true); this.error.set(''); this.notice.set('');
    try {
      if (!this.simulation()) await this.checkSimulation();
      if (this.dead || this.error() || this.sessionExpired()) return;
      // The button explicitly authorizes consultation and attachment in local simulation only.
      // The callback returns the verified observation directly, not a potentially stale Angular input.
      if (!this.draft()?.evidenceReference) {
        const d = this.draft();
        if (!d || !this.simulation() || !this.observeEvidence) {
          this.error.set('Vincule uma referência técnica nas ferramentas avançadas antes da revisão.'); return;
        }
        let observation: boolean | Candidate | null;
        try { observation = await this.observeEvidence(d.projectId); }
        catch { if (!this.dead) this.error.set('Consulta de evidências não concluída.'); return; }
        if (this.dead || this.sessionExpired() || this.locked() || this.draft() !== d) return;
        if (!validCandidate(observation)) { this.error.set('Nenhuma referência válida retornada pelo simulador.'); return; }
        this.draft.set({...d, evidenceReference:{commitSha:observation.commitSha,releaseTag:observation.releaseTag}});
        this.dirty.set(true); this.invalidate();
      }
      if (this.simulation() && (!this.stored() || this.dirty())) {
        await this.saveStored();
        if (this.dead || this.error() || this.dirty() || !this.stored()) return;
      }
      await this.renderPreview();
      if (this.dead || this.error() || !this.preview()) return;
      await this.reviewDraft();
      if (!this.dead && !this.error() && this.review()?.status === 'READY_FOR_MANUAL_REVIEW') this.editingView.set(false);
    } finally { if (!this.dead) this.guidedBusy.set(false); }
  }
  readonly translationLimit = TRANSLATION_SOURCE_LIMIT;
  readonly translationNotice = signal('');
  readonly translationCandidate = signal<{draft:StudioDraft;source:Language;target:Language;fields:TextFields}|null>(null);
  translationSourceLength(): number {
    const f = this.draft()?.editorial[this.language()];
    return f ? f.title.length + f.summary.length + f.markdown.length : 0;
  }
  canTranslate(): boolean {
    const f = this.draft()?.editorial[this.language()];
    return !!f && !!f.title.trim() && !!f.summary.trim() && !!f.markdown.trim() &&
      this.translationSourceLength() <= this.translationLimit && !this.locked() && !this.guidedBusy() && !this.sessionExpired() && !this.simulation();
  }
  async translateArticle(): Promise<void> {
    if (!this.canTranslate()) return;
    const draft = this.draft()!, article = this.normalizedDraft(), source = this.language(), target:Language = source === 'pt' ? 'en' : 'pt';
    if (!window.confirm('Enviar título, resumo e corpo ao Google Cloud Translation? A tradução será revisada antes de substituir o idioma de destino.')) return;
    this.busy.set(true); this.translationCandidate.set(null); this.translationNotice.set('');
    try {
      const raw = await this.request({action:'translate-article',article,source});
      if (this.dead || this.draft() !== draft || this.language() !== source) return;
      if (!record(raw) || raw['source'] !== 'ENGINEERING_TRANSLATION' || !record(raw['result'])) throw Error('INVALID_TRANSLATION');
      const r=raw['result'], f=r['fields'];
      if (r['articleId']!==article.articleId || r['revision']!==article.revision || r['source']!==source || r['target']!==target || !record(f) || !exact(f,['title','summary','markdown']) ||
          typeof f['title']!=='string' || !f['title'].trim() || f['title'].length>160 ||
          typeof f['summary']!=='string' || !f['summary'].trim() || f['summary'].length>600 ||
          typeof f['markdown']!=='string' || !f['markdown'].trim() || f['markdown'].length>50000) throw Error('INVALID_TRANSLATION');
      this.translationCandidate.set({draft,source,target,fields:{title:f['title'],summary:f['summary'],markdown:f['markdown']}});
      this.translationNotice.set('Tradução pronta para revisão. O rascunho original permanece intacto.');
    } catch { if (!this.dead) this.translationNotice.set('Tradução indisponível. Verifique a habilitação da API, IAM, quota e limites do resultado. Nenhum texto foi substituído.'); }
    finally { if (!this.dead) this.busy.set(false); }
  }
  canApplyTranslation(): boolean {
    const p=this.translationCandidate();
    return !!p && p.draft===this.draft() && p.source===this.language() && !this.locked() && !this.guidedBusy() && !this.sessionExpired();
  }
  applyTranslation(): void {
    const p=this.translationCandidate();
    if (!p || !this.canApplyTranslation() || !window.confirm('Substituir o título, resumo e Markdown do idioma de destino pela tradução revisada?')) return;
    this.draft.set({...p.draft,editorial:{...p.draft.editorial,[p.target]:p.fields}});
    this.dirty.set(true); this.invalidate(); this.language.set(p.target); this.translationCandidate.set(null);
    this.translationNotice.set('Tradução aplicada ao rascunho local. Exporte o JSON para preservar as alterações.');
  }
  cancelTranslation(): void { this.translationCandidate.set(null); this.translationNotice.set('Tradução descartada.'); }
  exportTranslationPrompt(): void {
    const d = this.draft();
    if (!d || this.locked() || this.guidedBusy()) return;
    const lang = this.language(), target = lang === 'pt' ? 'English' : 'Português brasileiro';
    const fields = d.editorial[lang];
    this.downloadLocal(`rqs-translation-${lang}-${d.articleId}.txt`,
      `Translate the following title, summary and Markdown into ${target}. Preserve code, URLs, Markdown structure, technical identifiers and factual qualifications. Return the three fields separately. Do not invent evidence. Review before importing.\n\nTITLE\n${fields.title}\n\nSUMMARY\n${fields.summary}\n\nMARKDOWN\n${fields.markdown}`);
    this.notice.set('Arquivo de tradução solicitado. Nenhum conteúdo foi enviado a serviço externo.');
  }
  readonly types = CONTENT_TYPES;
  readonly projectId = signal('');
  readonly contentType = signal<ContentType>('case-study');
  readonly language = signal<Language>('pt');
  readonly draft = signal<StudioDraft | null>(null);
  readonly preview = signal<Preview | null>(null);
  readonly review = signal<Review | null>(null);
  readonly acknowledged = signal(false);
  readonly publicationTargets = PUBLICATION_TARGETS;
  readonly publicationTarget = signal<PublicationTarget>('linkedin-post');
  readonly publicationPackage = signal<PublicationPackage|null>(null);
  readonly preparationHistory = signal<HistoryEntry[]>([]);
  readonly dirty = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly sessionExpired = signal(false);
  readonly simulation = signal(false);
  readonly linkedinPreview = signal<{articleId:string; revision:number; language:Language; text:string; approvalDigest:string} | null>(null);
  readonly linkedinReceipt = signal<{state:string; url:string|null} | null>(null);
  readonly linkedinNotice = signal('');
  readonly linkedinConnection = signal<string>('NOT_CHECKED');
  readonly linkedinExpiration = signal<string>('');
  readonly linkedinAuthorizationUrl = signal<string>('');
  readonly linkedinConnectionNotice = signal('');
  async checkLinkedInConnection(): Promise<void> {
    if (this.locked() || this.guidedBusy() || this.sessionExpired() || this.simulation()) return;
    this.busy.set(true); this.linkedinConnectionNotice.set(''); this.linkedinAuthorizationUrl.set('');
    try {
      const r=this.linkedinResult(await this.request({action:'linkedin-connect-status'}));
      if (this.dead) return;
      if (!['NOT_CONFIGURED','DISCONNECTED','CONNECTED','EXPIRED','RECONNECT_REQUIRED'].includes(r['state'])) throw Error('INVALID_LINKEDIN_CONNECTION');
      this.linkedinConnection.set(r['state']);
      this.linkedinExpiration.set(Number.isSafeInteger(r['expiresAt']) && r['expiresAt']>0 ? new Date(r['expiresAt']).toLocaleString() : '');
      this.linkedinPreview.set(null); this.linkedinReceipt.set(null);
    } catch { if(!this.dead) {this.linkedinConnection.set('NOT_CHECKED');this.linkedinExpiration.set('');this.linkedinConnectionNotice.set('Não foi possível consultar a conexão.');} }
    finally { if(!this.dead) this.busy.set(false); }
  }
  async startLinkedInConnection(): Promise<void> {
    if(this.locked() || this.guidedBusy() || this.sessionExpired() || this.simulation()) return;
    this.busy.set(true); this.linkedinAuthorizationUrl.set(''); this.linkedinConnectionNotice.set('');
    this.linkedinPreview.set(null); this.linkedinReceipt.set(null);
    try {
      const r=this.linkedinResult(await this.request({action:'linkedin-connect-start'}));
      if(this.dead) return;
      const url=new URL(r['authorizationUrl']);
      if(url.origin!=='https://www.linkedin.com' || url.pathname!=='/oauth/v2/authorization' || url.username || url.password || url.hash ||
         url.searchParams.get('response_type')!=='code' || url.searchParams.get('redirect_uri')!=='https://raquelsynths.com/api/admin/engineering-portfolio' ||
         !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('state')||'')) throw Error('INVALID_LINKEDIN_AUTH_URL');
      this.linkedinAuthorizationUrl.set(url.href);
      this.linkedinConnectionNotice.set('Autorize na nova aba. Depois volte aqui e consulte a conexão. Seu rascunho permanece nesta aba.');
    } catch { if(!this.dead) this.linkedinConnectionNotice.set('Não foi possível iniciar a autorização.'); }
    finally { if(!this.dead) this.busy.set(false); }
  }
  async disconnectLinkedIn(): Promise<void> {
    if(this.locked() || this.guidedBusy() || this.sessionExpired() || this.simulation() || !window.confirm('Desconectar o LinkedIn desta ferramenta?')) return;
    this.busy.set(true); this.linkedinAuthorizationUrl.set(''); this.linkedinConnectionNotice.set('');
    this.linkedinPreview.set(null); this.linkedinReceipt.set(null);
    try {
      const r=this.linkedinResult(await this.request({action:'linkedin-disconnect',confirm:true}));
      if(!this.dead) {if(r['state']!=='DISCONNECTED')throw Error('INVALID_LINKEDIN_CONNECTION');this.linkedinConnection.set('DISCONNECTED');this.linkedinExpiration.set('');}
    } catch { if(!this.dead) {this.linkedinConnection.set('NOT_CHECKED');this.linkedinConnectionNotice.set('Desconexão não confirmada. Consulte novamente.');} }
    finally { if(!this.dead) this.busy.set(false); }
  }

  readonly linkedinPostLimit = 3000;
  linkedinPostText(): string {
    const d = this.draft();
    if (!d) return '';
    const content = d.editorial[this.language()];
    return formatLinkedInText(content.title, content.markdown);
  }
  linkedinPostValid(): boolean {
    const d = this.draft();
    if (!d) return false;
    const content = d.editorial[this.language()];
    return !!content.title.trim() && !!content.markdown.trim() && !!this.linkedinPostText().slice(content.title.trim().length).trim() && this.linkedinPostText().length <= this.linkedinPostLimit;
  }
  canPublishLinkedIn(): boolean {
    const p = this.linkedinPreview(), d = this.draft();
    return !!p && !!d && !this.locked() && !this.guidedBusy() && !this.sessionExpired() && !this.simulation() &&
      p.articleId === d.articleId && p.revision === d.revision && p.language === this.language() &&
      this.linkedinPostValid() && p.text === this.linkedinPostText() &&
      this.linkedinReceipt()?.state === 'NOT_STARTED';
  }
  private linkedinResult(raw: unknown): Record<string, any> {
    if (!record(raw) || raw['source'] !== 'LINKEDIN_EDITORIAL' || !record(raw['result'])) throw new Error('INVALID_LINKEDIN_RESPONSE');
    return raw['result'];
  }
  private readLinkedInReceipt(raw: unknown): void {
    const r = this.linkedinResult(raw);
    if (!['NOT_STARTED','PUBLISHING','PUBLISHED','REJECTED','NOT_SENT','UNCERTAIN'].includes(r['state'])) throw new Error('INVALID_LINKEDIN_RECEIPT');
    const url = typeof r['url'] === 'string' && /^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:(share|ugcPost):[0-9]{1,32}\/$/.test(r['url']) ? r['url'] : null;
    if (r['state'] === 'PUBLISHED' && !url) throw new Error('INVALID_LINKEDIN_RECEIPT');
    this.linkedinReceipt.set({state:r['state'],url});
  }
  async previewLinkedIn(): Promise<void> {
    if (!this.draft() || this.locked() || this.guidedBusy() || this.sessionExpired() || this.simulation()) return;
    this.busy.set(true); this.linkedinPreview.set(null); this.linkedinReceipt.set(null); this.linkedinNotice.set('');
    try {
      const status = this.linkedinResult(await this.request({action:'linkedin-status'}));
      if (status['enabled'] !== true) { this.linkedinNotice.set('Publicação real desabilitada neste ambiente.'); return; }
      if (!this.linkedinPostValid()) {
        this.linkedinNotice.set(this.linkedinPostText().length > this.linkedinPostLimit ? 'Texto acima de 3.000 caracteres. Reduza o conteúdo antes de publicar; nenhum envio realizado.' : 'Preencha título e corpo do artigo no idioma selecionado.');
        return;
      }
      const article = this.normalizedDraft(), language = this.language();
      const p = this.linkedinResult(await this.request({action:'linkedin-preview',article,language}));
      if (this.dead) return;
      if (p['articleId'] !== article.articleId || p['revision'] !== article.revision || p['language'] !== language ||
          p['text'] !== formatLinkedInText(article.editorial[language].title, article.editorial[language].markdown) ||
          typeof p['approvalDigest'] !== 'string' || !DIGEST.test(p['approvalDigest'])) throw new Error('INVALID_LINKEDIN_PREVIEW');
      this.linkedinPreview.set({articleId:article.articleId,revision:article.revision,language,text:p['text'],approvalDigest:p['approvalDigest']});
      this.readLinkedInReceipt(await this.request({action:'linkedin-delivery',articleId:article.articleId,language}));
    } catch { if (!this.dead) this.linkedinNotice.set('LinkedIn indisponível ou sessão expirada. Nenhum envio solicitado.'); }
    finally { if (!this.dead) this.busy.set(false); }
  }
  async publishLinkedIn(): Promise<void> {
    const p = this.linkedinPreview();
    if (!p || !this.canPublishLinkedIn() || !window.confirm('Publicar PUBLICAMENTE no seu perfil pessoal do LinkedIn o texto exibido?')) return;
    const article = this.normalizedDraft();
    this.busy.set(true); this.linkedinNotice.set(''); this.linkedinReceipt.set(null);
    try {
      const raw = await this.request({action:'linkedin-publish',article,language:p.language,approvalDigest:p.approvalDigest,ownerConfirmation:true});
      if (!this.dead) this.readLinkedInReceipt(raw);
    } catch { if (!this.dead) this.linkedinNotice.set('Resultado não confirmado. Consulte a entrega novamente; não repita o envio automaticamente.'); }
    finally { if (!this.dead) this.busy.set(false); }
  }

  readonly maturityOptions = ['foundation','mvp-planned','mvp-in-progress','mvp-validated','maintained','archived'] as const;
  readonly maturity = signal<string>('foundation');
  selectMaturity(value:string):void { if (!this.locked() && this.maturityOptions.some(item=>item===value)) this.maturity.set(value); }
  readonly stored = signal<{ articleId: string; revision: number; sourceDigest: string } | null>(null);
  readonly approved = signal(false);
  readonly storedArticles = signal<{articleId: string; revision: number; title: string}[]>([]);
  readonly snapshots = signal<{snapshotId: string; sourceRevision: number}[]>([]);
  readonly activeSnapshot = signal<string | null>(null);
  readonly persistedHistory = signal<HistoryEntry[]>([]);
  private dead = false;

  ngOnDestroy(): void { this.dead = true; }
  locked(): boolean { return this.dead || this.busy() || (this.externalBusyCheck ? this.externalBusyCheck() : this.externalBusy); }
  canLeave(): boolean {
    return !this.dirty() || window.confirm('O draft contém alterações locais. Sair sem exportá-lo?');
  }
  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) { event.preventDefault(); event.returnValue = ''; }
  }
  selectProject(value: string): void {
    if (this.locked() || this.draft()) return;
    this.projectId.set(value); this.storedArticles.set([]);
  }
  selectType(value: string): void {
    if (this.locked() || this.draft()) return;
    if (CONTENT_TYPES.includes(value as ContentType)) this.contentType.set(value as ContentType);
  }
  private invalidate(): void {
    this.translationCandidate.set(null);
    this.preview.set(null); this.review.set(null); this.acknowledged.set(false); this.publicationPackage.set(null); this.approved.set(false);
    this.linkedinPreview.set(null); this.linkedinReceipt.set(null); this.linkedinNotice.set('');
  }
  private accept(draft: StudioDraft, dirty: boolean): void {
    if (this.draft()?.articleId !== draft.articleId) {
      this.editingView.set(false);
      this.publicationTarget.set(draft.projectId === 'case-studies' ? 'linkedin-article' : 'linkedin-post');
    }
    this.stored.set(null); this.persistedHistory.set([]); this.snapshots.set([]); this.activeSnapshot.set(null); this.maturity.set('foundation');
    this.draft.set(structuredClone(draft));
    this.projectId.set(draft.projectId); this.contentType.set(draft.contentType);
    this.language.set('pt'); this.dirty.set(dirty); this.invalidate();
  }
  async createDraft(): Promise<void> {
    if (this.locked() || this.draft() || !this.projects.some(p => p.id === this.projectId())) return;
    const projectId = this.projectId(), contentType = this.contentType();
    await this.run(async () => {
      const result = await this.request({ action: 'new-article-draft', projectId, contentType });
      if (this.dead) return;
      if (!envelope(result,'LOCAL_DRAFT')) throw new Error('INVALID_DRAFT');
      const article: unknown = result['article'];
      if (!validDraft(article) || article.revision !== 1 || article.projectId !== projectId || article.contentType !== contentType ||
          article.evidenceReference !== null ||
          (['pt','en'] as const).some(lang => Object.values(article.editorial[lang]).some(Boolean))) throw new Error('INVALID_DRAFT');
      this.accept(article, false);
    });
  }
  edit(lang: Language, field: keyof TextFields, value: string): void {
    const d = this.draft();
    if (!d || this.locked() || d.editorial[lang][field] === value) return;
    this.draft.set({ ...d, editorial: { ...d.editorial, [lang]: { ...d.editorial[lang], [field]: value } } });
    this.dirty.set(true); this.invalidate(); this.notice.set(''); this.error.set('');
  }
  candidateAvailable(): boolean {
    const d = this.draft();
    return !!d && validCandidate(this.observations[d.projectId]?.evidenceCandidate);
  }
  linkEvidence(): void {
    const d = this.draft();
    if (!d || this.locked()) return;
    const c = this.observations[d.projectId]?.evidenceCandidate;
    if (!validCandidate(c)) return;
    this.draft.set({ ...d, evidenceReference: { commitSha: c.commitSha, releaseTag: c.releaseTag } });
    this.dirty.set(true); this.invalidate();
  }
  unlinkEvidence(): void {
    const d = this.draft();
    if (!d || this.locked() || !d.evidenceReference) return;
    this.draft.set({ ...d, evidenceReference: null });
    this.dirty.set(true); this.invalidate();
  }
  async checkSimulation(): Promise<void> {
    if (this.locked()) return;
    this.simulation.set(false);
    await this.run(async () => {
      const raw = await this.request({ action:'workflow-status' });
      if (this.dead) return;
      if (!record(raw) || raw['schemaVersion'] !== 1 || raw['source'] !== 'WORKFLOW_STATUS' ||
          raw['remoteWritesEnabled'] !== false || typeof raw['localSimulationEnabled'] !== 'boolean') throw new Error('INVALID_WORKFLOW_STATUS');
      this.simulation.set(raw['localSimulationEnabled']);
      this.notice.set(this.simulation() ? 'Simulação local disponível. Firestore e publicação externa desabilitados.' : 'Persistência simulada indisponível neste ambiente.');
    });
  }
  private async workflow(input: object): Promise<any> {
    if (!this.simulation()) throw new Error('SIMULATION_DISABLED');
    const raw = await this.request(input);
    if (!record(raw) || raw['schemaVersion'] !== 1 || raw['source'] !== 'LOCAL_SIMULATION' ||
        raw['persistence'] !== 'LOCAL_FILE' || raw['remoteWritesEnabled'] !== false || !Object.hasOwn(raw,'result')) throw new Error('INVALID_WORKFLOW_RESPONSE');
    return raw['result'];
  }
  private readStored(raw: unknown, expected: StudioDraft): {article: StudioDraft; sourceDigest: string} {
    if (!record(raw) || !validDraft(raw['article']) || raw['article'].articleId !== expected.articleId ||
        raw['article'].projectId !== expected.projectId || raw['article'].revision !== expected.revision ||
        typeof raw['sourceDigest'] !== 'string' || !DIGEST.test(raw['sourceDigest'])) throw new Error('INVALID_STORED_ARTICLE');
    const article = raw['article'];
    if (article.contentType !== expected.contentType || article.evidenceReference?.commitSha !== expected.evidenceReference?.commitSha ||
        article.evidenceReference?.releaseTag !== expected.evidenceReference?.releaseTag ||
        (['pt','en'] as const).some(lang => (['title','summary','markdown'] as const).some(field=>article.editorial[lang][field]!==expected.editorial[lang][field]))) throw new Error('STORED_CONTENT_MISMATCH');
    return {article, sourceDigest:raw['sourceDigest']};
  }
  async listStored(): Promise<void> {
    if (this.locked() || !this.simulation() || !this.projectId() || this.draft()) return;
    await this.run(async () => {
      const projectId = this.projectId();
      const raw = await this.workflow({action:'list-articles',projectId});
      if (this.dead) return;
      if (!Array.isArray(raw) || !raw.every(x => record(x) && x['projectId'] === projectId &&
          typeof x['articleId'] === 'string' && UUID.test(x['articleId']) && Number.isSafeInteger(x['revision']) && x['revision'] >= 1 &&
          typeof x['title'] === 'string')) throw new Error('INVALID_ARTICLE_LIST');
      this.storedArticles.set(raw.map(x => ({articleId:x.articleId, revision:x.revision,title:x.title})));
    });
  }
  async openStored(articleId: string): Promise<void> {
    if (this.locked() || !this.simulation() || this.draft() || !UUID.test(articleId)) return;
    await this.run(async () => {
      const raw = await this.workflow({action:'read-article',articleId});
      if (this.dead) return;
      if (!record(raw) || !validDraft(raw['article']) || raw['article'].articleId !== articleId ||
          raw['article'].projectId !== this.projectId()) throw new Error('INVALID_STORED_ARTICLE');
      const saved = this.readStored(raw,raw['article']);
      this.accept(saved.article,false);
      this.stored.set({articleId,revision:saved.article.revision,sourceDigest:saved.sourceDigest});
      const approval = raw['approval'];
      this.approved.set(record(approval) && approval['state'] === 'APPROVED_LOCAL_SIMULATION' &&
        approval['articleId'] === articleId && approval['projectId'] === saved.article.projectId &&
        approval['revision'] === saved.article.revision && approval['sourceDigest'] === saved.sourceDigest);
      this.notice.set('Revisão persistida no simulador local carregada.');
    });
  }
  async saveStored(): Promise<void> {
    if (this.locked() || !this.simulation() || !this.draft() || (this.stored() && !this.dirty())) return;
    await this.run(async () => {
      const selectedLanguage = this.language(), selectedMaturity = this.maturity();
      let proposed = this.normalizedDraft();
      let base = this.stored();
      if (!base) {
        if (proposed.revision !== 1) throw new Error('OPEN_EXISTING_REVISION_FIRST');
        const initial = {...proposed,evidenceReference:null};
        const saved = this.readStored(await this.workflow({action:'create-article',article:initial}),initial);
        if (this.dead) return;
        base = {articleId:saved.article.articleId,revision:saved.article.revision,sourceDigest:saved.sourceDigest};
        this.stored.set(base);
        if (!proposed.evidenceReference) {
          this.accept(saved.article,false); this.language.set(selectedLanguage); this.maturity.set(selectedMaturity); this.stored.set(base);
          this.notice.set('Rascunho salvo no simulador local.'); return;
        }
        // The initial revision cannot carry evidence. Preserve the user's edits if the next write fails.
        this.dirty.set(true);
      }
      if (base.articleId !== proposed.articleId || base.revision !== proposed.revision) throw new Error('STALE_LOCAL_BASE');
      proposed = {...proposed,revision:base.revision+1};
      const saved = this.readStored(await this.workflow({action:'update-article',article:proposed,expectedRevision:base.revision,sourceDigest:base.sourceDigest}),proposed);
      if (this.dead) return;
      this.accept(saved.article,false); this.language.set(selectedLanguage); this.maturity.set(selectedMaturity);
      this.stored.set({articleId:saved.article.articleId,revision:saved.article.revision,sourceDigest:saved.sourceDigest});
      this.notice.set('Nova revisão salva no simulador local. Gere a prévia novamente.');
    });
  }
  private readyToApprove(): boolean {
    const base = this.stored();
    return this.simulation() && !this.locked() && !this.sessionExpired() && !this.dirty() && !this.approved() &&
      !!base && this.draft()?.articleId === base.articleId && this.draft()?.revision === base.revision &&
      this.preview()?.sourceDigest === base.sourceDigest && this.review()?.sourceDigest === base.sourceDigest && this.review()?.status === 'READY_FOR_MANUAL_REVIEW';
  }
  canApproveStored(): boolean { return this.readyToApprove() && this.acknowledged(); }
  async approveStored(): Promise<void> {
    if (!this.canApproveStored() || !window.confirm('Aprovar esta revisão APENAS na simulação local?')) return;
    await this.submitApproval();
  }
  private async submitApproval(): Promise<void> {
    const base = this.stored();
    if (!base || !this.canApproveStored()) return;
    await this.run(async () => {
      const result = await this.workflow({action:'approve-article',articleId:base.articleId,expectedRevision:base.revision,
        sourceDigest:base.sourceDigest,approvalStatement:'APPROVE_CURRENT_REVISION'});
      if (this.dead) return;
      if (!record(result) || result['state'] !== 'APPROVED_LOCAL_SIMULATION' || result['articleId'] !== base.articleId ||
          result['revision'] !== base.revision || result['sourceDigest'] !== base.sourceDigest) throw new Error('INVALID_APPROVAL');
      this.approved.set(true); this.notice.set('Aprovação simulada registrada. Não equivale à aprovação de produção.');
    });
  }
  async refreshSnapshots(): Promise<void> {
    if (this.locked() || !this.simulation() || !this.draft()) return;
    await this.run(async () => { await this.loadSnapshots(); });
  }
  private async loadSnapshots(): Promise<void> {
    const projectId = this.draft()?.projectId;
    if (!projectId) throw new Error('NO_DRAFT');
    const result = await this.workflow({action:'snapshot-history',projectId});
    if (this.dead) return;
    if (!record(result) || !Array.isArray(result['snapshots']) || !result['snapshots'].every((x:unknown) => record(x) &&
        x['projectId'] === projectId && x['state'] === 'published' && typeof x['snapshotId'] === 'string' && UUID.test(x['snapshotId']) &&
        Number.isSafeInteger(x['sourceRevision'])) || (result['activeSnapshotId'] !== null && !result['snapshots'].some((x:any) => x.snapshotId === result['activeSnapshotId']))) throw new Error('INVALID_SNAPSHOTS');
    this.snapshots.set(result['snapshots'].map((x:any) => ({snapshotId:x.snapshotId,sourceRevision:x.sourceRevision})));
    this.activeSnapshot.set(result['activeSnapshotId']);
  }
  async publishStored(): Promise<void> {
    const base=this.stored();
    if (!base || this.locked() || !this.simulation() || this.dirty() || !this.approved() || !window.confirm('Ativar snapshot APENAS no portfólio simulado?')) return;
    await this.run(async () => {
      const raw=await this.workflow({action:'publish-snapshot',articleId:base.articleId,expectedRevision:base.revision,sourceDigest:base.sourceDigest,maturity:this.maturity()});
      if (this.dead) return;
      if (!record(raw) || raw['projectId'] !== this.draft()?.projectId || raw['sourceRevision'] !== base.revision || raw['state'] !== 'published') throw new Error('INVALID_SNAPSHOT');
      await this.loadSnapshots(); this.notice.set('Snapshot ativado somente na simulação local.');
    });
  }
  async rollbackStored(snapshotId:string): Promise<void> {
    const projectId=this.draft()?.projectId;
    if (!projectId || this.locked() || !this.simulation() || !this.snapshots().some(x=>x.snapshotId===snapshotId) || !window.confirm('Restaurar este snapshot no simulador local?')) return;
    await this.run(async () => {
      const raw=await this.workflow({action:'rollback-snapshot',projectId,snapshotId});
      if (this.dead) return;
      if (!record(raw) || raw['projectId']!==projectId || raw['activeSnapshotId']!==snapshotId) throw new Error('INVALID_ROLLBACK');
      await this.loadSnapshots(); this.notice.set('Snapshot anterior restaurado no simulador local.');
    });
  }
  async refreshPersistedHistory(): Promise<void> {
    const base=this.stored();
    if (!base || this.locked() || !this.simulation()) return;
    await this.run(async () => { await this.loadPersistedHistory(base.articleId); });
  }
  private async loadPersistedHistory(articleId:string): Promise<void> {
    const raw=await this.workflow({action:'list-preparation-history',articleId});
    if (this.dead) return;
    if (!Array.isArray(raw) || !raw.every(x=>record(x) && x['articleId']===articleId && x['projectId']===this.draft()?.projectId &&
        x['state']==='PREPARED_LOCAL' && PUBLICATION_TARGETS.includes(x['target']) && ['pt','en'].includes(x['language']) &&
        typeof x['sourceDigest']==='string' && DIGEST.test(x['sourceDigest']) && typeof x['textDigest']==='string' && DIGEST.test(x['textDigest']) &&
        Number.isSafeInteger(x['revision']) && typeof x['preparedAt']==='string')) throw new Error('INVALID_PREPARATION_HISTORY');
    this.persistedHistory.set(raw.map(x=>({articleId:x.articleId,projectId:x.projectId,revision:x.revision,target:x.target,language:x.language,sourceDigest:x.sourceDigest,textDigest:x.textDigest,preparedAt:x.preparedAt,state:x.state})).reverse());
  }
  private normalizedDraft(): StudioDraft {
    const d = this.draft();
    if (!d) throw new Error('NO_DRAFT');
    const copy = structuredClone(d);
    for (const lang of ['pt','en'] as const) {
      copy.editorial[lang].title = copy.editorial[lang].title.trim();
      copy.editorial[lang].summary = copy.editorial[lang].summary.trim();
    }
    return copy;
  }
  async renderPreview(): Promise<void> {
    if (this.locked() || !this.draft()) return;
    const priorApproval = this.approved();
    this.invalidate();
    await this.run(async () => {
      const draft = this.normalizedDraft();
      const response = await this.request({ action: 'preview-article', article: draft });
      if (this.dead) return;
      const preview = readPreview(response,draft);
      this.preview.set(preview);
      if (priorApproval && !this.dirty() && this.stored()?.sourceDigest===preview.sourceDigest) this.approved.set(true);
    });
  }
  async reviewDraft(): Promise<void> {
    const preview = this.preview();
    if (this.locked() || !this.draft() || !preview) return;
    this.review.set(null); this.acknowledged.set(false); this.publicationPackage.set(null);
    await this.run(async () => {
      const draft = this.normalizedDraft();
      const raw = await this.request({ action: 'review-article', article: draft,
        sourceDigest: preview.sourceDigest, previewVersion: preview.previewVersion });
      if (this.dead) return;
      if (!envelope(raw,'EDITORIAL_REVIEW')) throw new Error('INVALID_REVIEW');
      const r = raw['review'];
      if (!record(r) || r['articleId'] !== draft.articleId || r['revision'] !== draft.revision ||
          r['previewVersion'] !== preview.previewVersion || r['sourceDigest'] !== preview.sourceDigest ||
          r['approval'] !== 'NOT_GRANTED' || r['evidenceVerification'] !== 'NOT_PERFORMED' ||
          !['BLOCKED','READY_FOR_MANUAL_REVIEW'].includes(r['status']) || !Array.isArray(r['issues']) ||
          !r['issues'].every((x: unknown) => typeof x === 'string' && /^[A-Z_]+$/.test(x)) ||
          (r['status'] === 'READY_FOR_MANUAL_REVIEW') !== (r['issues'].length === 0)) throw new Error('INVALID_REVIEW');
      this.review.set({ status: r['status'], issues: [...r['issues']], sourceDigest: r['sourceDigest'] });
    });
  }
  acknowledge(): void {
    if (!this.locked() && this.review()?.status === 'READY_FOR_MANUAL_REVIEW' && this.review()?.sourceDigest === this.preview()?.sourceDigest) this.acknowledged.set(true);
  }
  selectPublicationTarget(value: string): void {
    if (this.locked() || !PUBLICATION_TARGETS.includes(value as PublicationTarget)) return;
    this.publicationTarget.set(value as PublicationTarget);
    this.publicationPackage.set(null);
  }
  canPreparePublication(): boolean {
    return !this.locked() && !this.sessionExpired() && !!this.draft() && this.acknowledged() &&
      !!this.preview() && this.review()?.status === 'READY_FOR_MANUAL_REVIEW' &&
      this.review()?.sourceDigest === this.preview()?.sourceDigest;
  }
  async preparePublication(): Promise<void> {
    const preview = this.preview();
    if (!preview || !this.canPreparePublication()) return;
    const target = this.publicationTarget(), language = this.language();
    this.publicationPackage.set(null);
    await this.run(async () => {
      const draft = this.normalizedDraft();
      const base = this.stored();
      const persistent = this.simulation() && !this.dirty() && !!base && base.articleId === draft.articleId && base.revision === draft.revision && base.sourceDigest === preview.sourceDigest;
      let p:unknown;
      if (persistent) {
        p=await this.workflow({action:'prepare-persisted-publication',articleId:draft.articleId,expectedRevision:draft.revision,sourceDigest:preview.sourceDigest,target,language});
      } else {
        const raw=await this.request({ action:'prepare-publication',article:draft,sourceDigest:preview.sourceDigest,previewVersion:preview.previewVersion,target,language });
        if (!envelope(raw,'PUBLICATION_PACKAGE')) throw new Error('INVALID_PACKAGE');
        p=raw['publicationPackage'];
      }
      if (this.dead) return;
      if (!record(p) || p['packageVersion'] !== 1 || p['articleId'] !== draft.articleId ||
          p['projectId'] !== draft.projectId || p['revision'] !== draft.revision ||
          p['sourceDigest'] !== preview.sourceDigest || p['previewVersion'] !== preview.previewVersion ||
          p['target'] !== target || p['language'] !== language ||
          p['format'] !== (target === 'linkedin-post' ? 'text' : 'markdown') ||
          typeof p['text'] !== 'string' || !p['text'].trim() || p['text'].length > 52000 ||
          typeof p['textDigest'] !== 'string' || !DIGEST.test(p['textDigest']) ||
          typeof p['preparedAt'] !== 'string' || !Number.isFinite(Date.parse(p['preparedAt'])) ||
          new Date(p['preparedAt']).toISOString() !== p['preparedAt'] ||
          p['state'] !== 'PREPARED_LOCAL' || p['evidenceVerification'] !== 'NOT_PERFORMED' ||
          p['approval'] !== 'NOT_GRANTED' || p['publication'] !== 'NOT_PERFORMED') throw new Error('INVALID_PACKAGE');
      const pkg: PublicationPackage = { packageVersion:1, articleId:draft.articleId, projectId:draft.projectId,
        revision:draft.revision, sourceDigest:preview.sourceDigest, previewVersion:preview.previewVersion,
        target, language, format:p['format'], text:p['text'], textDigest:p['textDigest'], preparedAt:p['preparedAt'],
        state:'PREPARED_LOCAL', evidenceVerification:'NOT_PERFORMED', approval:'NOT_GRANTED', publication:'NOT_PERFORMED' };
      this.publicationPackage.set(pkg);
      const {articleId,projectId,revision,sourceDigest,textDigest,preparedAt,state} = pkg;
      this.preparationHistory.update(history => [{articleId,projectId,revision,target,language,sourceDigest,textDigest,preparedAt,state}, ...history].slice(0,100));
      if (persistent) await this.loadPersistedHistory(draft.articleId);
    });
  }
  exportPreparationHistory(): void {
    if (this.locked() || !this.preparationHistory().length) return;
    this.downloadLocal('rqs-preparation-history.json', JSON.stringify({ schemaVersion:1, source:'LOCAL_PREPARATION_ONLY', entries:this.preparationHistory() }, null, 2));
  }
  exportPublicationPackage(): void {
    const pkg = this.publicationPackage();
    if (!pkg || this.locked()) return;
    this.downloadLocal(`rqs-package-${pkg.articleId}-${pkg.target}-${pkg.language}.json`, JSON.stringify(pkg,null,2));
  }
  private downloadLocal(filename: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], {type:'application/json'}));
    try { const link=document.createElement('a'); link.href=url; link.download=filename; link.click();
      this.notice.set('Exportação solicitada. Confirme o arquivo baixado. Nenhuma publicação realizada.');
    } finally { setTimeout(() => URL.revokeObjectURL(url),1000); }
  }
  discard(): void {
    if (this.locked() || !this.canLeave()) return;
    this.draft.set(null); this.stored.set(null); this.persistedHistory.set([]); this.snapshots.set([]); this.activeSnapshot.set(null); this.dirty.set(false); this.invalidate(); this.error.set(''); this.notice.set('');
  }
  exportDraft(): void {
    const draft = this.draft();
    if (!draft || this.locked()) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url; link.download = `rqs-article-${draft.articleId}.json`; link.click();
      this.notice.set('Exportação solicitada. Confirme o arquivo baixado; o draft não foi salvo no servidor.');
      // Keep the warning active: a download click is not proof of a saved file.
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file || this.locked() || !this.canLeave()) return;
    if (file.size > 768 * 1024) { this.error.set('Arquivo JSON muito grande.'); return; }
    await this.run(async () => { await this.importText(await file.text()); });
  }
  // Called only inside the serialized import operation.
  private async importText(text: string): Promise<void> {
    const candidate: unknown = JSON.parse(text);
    if (!validDraft(candidate) || !this.projects.some(p => p.id === candidate.projectId)) throw new Error('INVALID_IMPORT');
    const normalized = structuredClone(candidate);
    for (const lang of ['pt','en'] as const) {
      normalized.editorial[lang].title = normalized.editorial[lang].title.trim();
      normalized.editorial[lang].summary = normalized.editorial[lang].summary.trim();
    }
    const response = await this.request({ action: 'preview-article', article: normalized });
    if (this.dead) return;
    const p = readPreview(response, normalized);
    this.accept(candidate, false); this.preview.set(p);
    this.notice.set('Draft local importado. Referência de evidência não verificada; nenhuma aprovação recuperada.');
  }
  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.sessionExpired()) { this.error.set('Sessão expirada. Exporte o draft antes de retornar ao Admin.'); return; }
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try { await operation(); }
    catch (error) {
      if (!this.dead) {
        if (error instanceof Error && 'status' in error && error.status === 401) {
          this.sessionExpired.set(true);
          this.error.set('Sessão expirada. Exporte o draft antes de retornar ao Admin.');
        } else {
          this.error.set('Operação não concluída. Verifique o conteúdo, a sessão e a conexão. O estado pode exigir reconciliação no simulador; não houve publicação externa.');
        }
      }
    }
    finally { if (!this.dead) this.busy.set(false); }
  }
}
