import { CommonModule, DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, Inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { EDITORIAL_TAGS, EditorialTag, editorialTagHashtag } from '../../data/system-log-tags';

interface TagRecord {
  documentId: string;
  date: string;
  title: string;
  scheduleStatus: 'PUBLIC' | 'SCHEDULED';
  revision: string;
  tags: EditorialTag[];
  tagsStatus: 'MISSING' | 'EMPTY' | 'INVALID' | 'CLASSIFIED';
}

interface TagDryRun {
  record: TagRecord;
  tags: EditorialTag[];
  validationOnly: boolean;
  firestore: 'NO CHANGE' | 'WOULD UPDATE TAGS';
  dryRunToken: string | null;
}

type ImportFormat =
  | 'markdown'
  | 'legacy-html'
  | 'native-rich-text';

interface ImportFormats {
  pt: ImportFormat;
  en: ImportFormat;
}

interface TechContentDiagnostic {
  sourceFormat: 'HTML' | 'PLAIN_TEXT';
  sanitization: 'PASS' | 'PASS WITH CHANGES' | 'FAIL';
  editorialContent: 'PASS' | 'FAIL';
  securityChanges: number;
  securityChangeDetails: string[];
  renderableContent: 'PASS' | 'FAIL';
  publishAllowed: 'YES' | 'NO';
}

interface LogLanguage {
  title: string;
  description: string;
  techContent: string;
  techContentDiagnostic?: TechContentDiagnostic;
  jonahComment: string;
}

interface LogPayload {
  tags?: string[];
  date: string;
  image: string;
  pt: LogLanguage;
  en: LogLanguage;
}

interface DriveDocument {
  documentId: string;
  name: string;
  modifiedTime?: string;
}

interface SessionResult {
  authenticated: boolean;
  csrfToken?: string;
  expiresAt?: number;
}

interface DryRunResult {
  checks: {
    documentId: string;
    sourceDocument: string;
    date: string;
    scheduleStatus: string;
    tags?: string[];
    tagsStatus?: string;
    image: string;
    pt: { techContent: TechContentDiagnostic };
    en: { techContent: TechContentDiagnostic };
  };
  firestore: string;
  validationOnly?: boolean;
  dryRunToken: string | null;
  preview: { pt: string; en: string };
  payload: LogPayload;
  source: { documentId: string; modifiedTime: string };
}

@Component({
  selector: 'app-system-logs-admin',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './system-logs-admin.html',
  styleUrl: './system-logs-admin.scss'
})
export class SystemLogsAdminComponent implements OnInit {
  readonly authenticated = signal(false);
  readonly checked = signal(false);
  readonly documents = signal<DriveDocument[]>([]);
  readonly selectedDocumentId = signal('');
  readonly selected = signal<DriveDocument | null>(null);
  readonly parsed = signal<LogPayload | null>(null);
  readonly dryRun = signal<DryRunResult | null>(null);
  readonly preview = signal<'pt' | 'en' | null>(null);
  readonly error = signal('');
  readonly message = signal('');
  readonly importFormats = signal<ImportFormats | null>(null);
  readonly tagDate = signal('');
  readonly tagRecord = signal<TagRecord | null>(null);
  readonly tagSelection = signal<EditorialTag[]>([]);
  readonly tagDryRun = signal<TagDryRun | null>(null);
  readonly tagValidationOnly = signal(true);
  readonly tagOptions = Object.keys(EDITORIAL_TAGS) as EditorialTag[];
  readonly tagDefinitions = EDITORIAL_TAGS;

  readonly operation = signal<
    'refresh' | 'load' | 'dry-run' | 'create' | 'logout' |
    'tags-load' | 'tags-dry-run' | 'tags-update' | null
  >(null);

  private loadGeneration = 0;
  private csrf = '';

  formatLabel(language: 'pt' | 'en'): string {
    const format = this.importFormats()?.[language];

    switch (format) {
      case 'markdown':
        return 'MARKDOWN';
      case 'legacy-html':
        return 'LEGACY HTML';
      case 'native-rich-text':
        return 'NATIVE / PLAIN TEXT';
      default:
        return 'IMPORTADOR LEGADO';
    }
  }

  constructor(
    @Inject(PLATFORM_ID) private readonly platformId: object,
    @Inject(DOCUMENT) private readonly document: Document,
    private readonly router: Router
  ) {}

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) void this.session();
  }

  async logout(): Promise<void> {
    if (this.operation()) return;

    this.operation.set('logout');
    this.dryRun.set(null);

    try {
      await this.call({ action: 'logout' });

      this.loadGeneration++;
      this.importFormats.set(null);
      this.authenticated.set(false);
      this.documents.set([]);
      this.selectedDocumentId.set('');
      this.selected.set(null);
      this.parsed.set(null);
      this.preview.set(null);
      this.resetTagEditor('');
      this.csrf = '';

      await this.router.navigate(['/admin']);
    } catch (error) {
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  async refresh(): Promise<void> {
    if (!this.authenticated() || this.operation()) return;

    this.operation.set('refresh');
    this.error.set('');

    try {
      const result = await this.call<{
        documents: DriveDocument[];
      }>({
        action: 'list'
      });

      this.documents.set(result.documents);
      if (!result.documents.some(item => item.documentId === this.selectedDocumentId())) {
        this.selectedDocumentId.set('');
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  async load(document: DriveDocument): Promise<void> {
    if (!this.authenticated() || this.operation()) return;

    this.operation.set('load');

    const generation = ++this.loadGeneration;

    this.error.set('');
    this.message.set('');
    this.importFormats.set(null);
    this.selected.set(document);
    this.parsed.set(null);
    this.dryRun.set(null);
    this.preview.set(null);

    try {
      const result = await this.call<{
        parsed: LogPayload;
        modifiedTime: string;
        importFormats?: ImportFormats;
      }>({
        action: 'load',
        documentId: document.documentId
      });

      if (generation !== this.loadGeneration) return;

      this.selected.set({
        ...document,
        modifiedTime: result.modifiedTime
      });

      this.parsed.set(result.parsed);
      this.importFormats.set(result.importFormats ?? null);

    } catch (error) {
      if (generation === this.loadGeneration) {
        this.fail(error);
      }
    } finally {
      this.operation.set(null);
    }
  }

  selectDocument(documentId: string): void {
    const document = this.documents().find(
      item => item.documentId === documentId
    );
    if (document) void this.load(document);
  }

  async runDryRun(): Promise<void> {
    if (!this.authenticated() || this.operation()) return;

    this.dryRun.set(null);

    const parsed = this.parsed();
    const source = this.selected();

    if (!parsed || !source?.modifiedTime) return;

    this.operation.set('dry-run');
    this.error.set('');
    this.message.set('');

    try {
      const result = await this.call<DryRunResult>({
        action: 'dry-run',
        payload: parsed,
        sourceDocument: source.name,
        sourceDocumentId: source.documentId,
        sourceModifiedTime: source.modifiedTime
      });

      if (
        result.source?.documentId !== source.documentId ||
        result.source?.modifiedTime !== source.modifiedTime ||
        this.selected()?.documentId !== source.documentId ||
        this.selected()?.modifiedTime !== source.modifiedTime
      ) {
        throw new Error(
          'A resposta do Dry Run não corresponde à fonte atual.'
        );
      }

      this.dryRun.set(result);

    } catch (error) {
      this.dryRun.set(null);
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  async create(): Promise<void> {
    if (!this.authenticated() || this.operation()) return;

    const result = this.dryRun();
    const source = this.selected();

    if (
      !result?.dryRunToken ||
      result.firestore !== 'WOULD CREATE'
    ) {
      return;
    }

    if (
      !source?.modifiedTime ||
      result.source.documentId !== source.documentId ||
      result.source.modifiedTime !== source.modifiedTime
    ) {
      this.dryRun.set(null);

      this.error.set(
        'A fonte editorial mudou. Execute um novo Dry Run.'
      );

      return;
    }

    if (!this.document.defaultView?.confirm(
      `Criar logs/${result.checks.documentId}?`
    )) return;

    this.operation.set('create');
    this.error.set('');
    this.message.set('');

    // Invalidate the UI token before sending the request.
    this.dryRun.set(null);

    try {
      const created = await this.call<{
        documentId: string;
      }>({
        action: 'create',
        payload: result.payload,
        dryRunToken: result.dryRunToken,
        source: result.source
      });

      this.message.set(
        `CREATED: logs/${created.documentId}`
      );

    } catch (error) {
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  resetTagEditor(date: string): void {
    this.tagDate.set(date);
    this.tagRecord.set(null);
    this.tagSelection.set([]);
    this.tagDryRun.set(null);
    this.tagValidationOnly.set(true);
  }

  tagHashtag(tag: EditorialTag, isPt: boolean): string {
    return editorialTagHashtag(tag, isPt);
  }

  toggleTag(tag: EditorialTag, checked: boolean): void {
    if (this.operation() || !this.tagRecord()) return;
    this.tagDryRun.set(null);
    this.tagSelection.update(tags => checked
      ? [...new Set([...tags, tag])]
      : tags.filter(item => item !== tag));
  }

  async loadTags(): Promise<void> {
    if (!this.authenticated() || this.operation() || !this.tagDate()) return;
    const date = this.tagDate();
    this.resetTagEditor(date);
    this.operation.set('tags-load');
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.call<{ record: TagRecord; validationOnly: boolean }>({
        action: 'tags-load', date
      });
      if (result.record.date !== date || result.record.documentId !== date + '-log') {
        throw new Error('A resposta não corresponde ao Log solicitado.');
      }
      this.tagRecord.set(result.record);
      this.tagSelection.set([...result.record.tags]);
      this.tagValidationOnly.set(result.validationOnly);
    } catch (error) {
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  async previewTags(): Promise<void> {
    const record = this.tagRecord();
    if (!this.authenticated() || this.operation() || !record) return;
    this.tagDryRun.set(null);
    this.operation.set('tags-dry-run');
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.call<TagDryRun>({
        action: 'tags-dry-run', date: record.date,
        revision: record.revision, tags: this.tagSelection()
      });
      if (result.record.documentId !== record.documentId ||
          result.record.revision !== record.revision) {
        throw new Error('O DRY RUN não corresponde à versão carregada.');
      }
      this.tagDryRun.set(result);
      this.tagValidationOnly.set(result.validationOnly);
    } catch (error) {
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  async updateTags(): Promise<void> {
    const result = this.tagDryRun();
    const record = this.tagRecord();
    if (!this.authenticated() || this.operation() || !record ||
        !result?.dryRunToken || result.validationOnly || this.tagValidationOnly() ||
        result.firestore !== 'WOULD UPDATE TAGS' ||
        result.record.documentId !== record.documentId || result.record.revision !== record.revision) return;
    const tags = result.tags.join(', ') || 'NENHUMA (limpar e desativar fallback)';
    if (!this.document.defaultView?.confirm(
      `Atualizar SOMENTE as tags de logs/${record.documentId}?\n${tags}`
    )) return;
    this.operation.set('tags-update');
    this.tagDryRun.set(null);
    this.error.set('');
    this.message.set('');
    try {
      const updated = await this.call<{ record: TagRecord; firestore: string; validationOnly: boolean }>({
        action: 'tags-update', dryRunToken: result.dryRunToken
      });
      if (updated.firestore !== 'TAGS UPDATED' || updated.record.documentId !== record.documentId ||
          JSON.stringify(updated.record.tags) !== JSON.stringify(result.tags)) {
        throw new Error('Atualização não confirmada. Recarregue o Log.');
      }
      this.tagRecord.set(updated.record);
      this.tagSelection.set([...updated.record.tags]);
      this.tagValidationOnly.set(updated.validationOnly);
      this.message.set('TAGS UPDATED: logs/' + updated.record.documentId);
    } catch (error) {
      this.resetTagEditor(record.date);
      this.fail(error);
    } finally {
      this.operation.set(null);
    }
  }

  viewPreview(language: 'pt' | 'en'): void {
    this.preview.set(this.preview() === language ? null : language);
  }

  private async session(): Promise<void> {
    try {
      this.applySession(await this.call<SessionResult>({
        action: 'session'
      }, false));
      if (this.authenticated()) {
        await this.refresh();
      } else {
        await this.router.navigate(['/admin']);
      }
    } catch {
      this.authenticated.set(false);
      await this.router.navigate(['/admin']);
    } finally {
      this.checked.set(true);
    }
  }

  private applySession(result: SessionResult): void {
    this.authenticated.set(Boolean(
      result.authenticated && result.csrfToken
    ));
    this.csrf = result.csrfToken || '';
  }

  private async call<T>(body: object, csrf = true): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (csrf && this.csrf) headers['X-RQS-CSRF'] = this.csrf;

    const response = await fetch('/api/admin/system-logs', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin'
    });
    const text = await response.text();
    const contentType = response.headers.get('content-type')?.toLowerCase() || '';
    const looksLikeJson = contentType.includes('json') || /^[\[{]/u.test(text.trim());
    let result: unknown;

    if (looksLikeJson && text.trim()) {
      try {
        result = JSON.parse(text);
      } catch {
        result = undefined;
      }
    }

    if (!response.ok) {
      const message = result && typeof result === 'object' &&
        'message' in result && typeof result.message === 'string'
        ? result.message
        : '';
      const reason = result &&
        typeof result === 'object' &&
        'reason' in result &&
        typeof result.reason === 'string' &&
        /^[A-Z][A-Z0-9_]{1,79}$/.test(result.reason)
          ? ` [${result.reason}]`
          : '';

      throw new Error(
        (message || `Falha no módulo Logs do Sistema (HTTP ${response.status}).`)
          + reason
      );
    }

    if (!result || typeof result !== 'object') {
      throw new Error('Resposta inválida do módulo Logs do Sistema.');
    }

    return result as T;
  }

  private fail(error: unknown): void {
    this.error.set(
      error instanceof Error ? error.message : 'Falha inesperada.'
    );
  }
}
