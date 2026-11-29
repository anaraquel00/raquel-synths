import {
  EvidenceObservation,
  EvidenceComparison,
  compareEvidence,
  validateEvidenceResponse
} from './evidence-contract';

import { isPlatformBrowser } from '@angular/common';
import { EngineeringContentStudioComponent } from './engineering-content-studio';

import {
  Component,
  Inject,
  OnInit,
  OnDestroy,
  ViewChild,
  PLATFORM_ID,
  computed,
  signal
} from '@angular/core';

import {
  Router,
  RouterLink
} from '@angular/router';

interface ProjectIdentity {
  id: string;
  repositoryId: number;
  title: string;
  icon: string;
  license: string;
  repositoryFullName: string;
  repositoryUrl: string;
}

interface ProjectRecord {
  projectId: string;
  revision: number;
  maturity: string;
  publicationStatus: string;
  evidence: {
    commitSha: string;
    releaseTag: string | null;
  } | null;
  publishedSnapshotId: string | null;
}

interface StoredProject {
  project: ProjectIdentity;
  storageStatus: 'STORED' | 'NOT_INITIALIZED';
  record: ProjectRecord | null;
  updateTime: string | null;
}

interface SessionResult {
  authenticated: boolean;
  csrfToken?: string;
}

interface RegistryResult {
  schemaVersion: number;
  source: string;
  persistence: string;
  writesEnabled: boolean;
  projects: ProjectIdentity[];
}

interface StorageResult {
  schemaVersion: number;
  source: string;
  persistence: string;
  projectId: string;
  databaseId: string;
  writesEnabled: boolean;
  projects: StoredProject[];
}

class AdminRequestError extends Error {
  constructor(readonly status: number) {
    super('ADMIN_REQUEST_FAILED');
  }
}

@Component({
  selector: 'app-engineering-portfolio-admin',
  standalone: true,
  imports: [RouterLink, EngineeringContentStudioComponent],
  templateUrl: './engineering-portfolio-admin.html',
  styleUrl: './engineering-portfolio-admin.scss'
})
export class EngineeringPortfolioAdminComponent
  implements OnInit, OnDestroy {

  readonly checked = signal(false);
  readonly authenticated = signal(false);
  readonly busy = signal(false);

  readonly projects = signal<ProjectIdentity[]>([]);
  readonly storage = signal<StoredProject[] | null>(null);

  readonly error = signal('');

  readonly observations = signal<
    Record<string, EvidenceObservation>
  >({});

  readonly evidenceErrors = signal<
    Record<string, string>
  >({});

  readonly observingProject = signal<string | null>(
    null
  );

  readonly initializedCount = computed(() => {
    const records = this.storage();

    return records === null
      ? null
      : records.filter(
          item => item.storageStatus === 'STORED'
        ).length;
  });

  @ViewChild(EngineeringContentStudioComponent)
  private contentStudio?: EngineeringContentStudioComponent;

  canLeaveContentStudio(): boolean {
    return !isPlatformBrowser(this.platformId) || !this.authenticated() ||
      !this.contentStudio || this.contentStudio.canLeave();
  }

  readonly contentRequest = async (body: object): Promise<unknown> => {
    if (!this.authenticated() || this.busy() || this.destroyed) throw new Error('ADMIN_UNAVAILABLE');
    this.busy.set(true);
    try {
      return await this.request<unknown>('/api/admin/engineering-portfolio', body);
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  };

  readonly contentBusy = (): boolean => this.busy();
  readonly contentObserveEvidence = async (projectId: string) => { await this.observeProjectEvidence(projectId); return this.observations()[projectId]?.evidenceCandidate ?? null; };

  private csrf = '';
  private destroyed = false;

  private readonly controller = new AbortController();

  constructor(
    @Inject(PLATFORM_ID)
    private readonly platformId: object,

    private readonly router: Router
  ) {}

  async ngOnInit(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;

    this.busy.set(true);

    try {
      const session = await this.request<SessionResult>(
        '/api/admin/system-logs',
        { action: 'session' },
        false
      );

      if (this.destroyed) return;

      if (
        !session.authenticated ||
        typeof session.csrfToken !== 'string' ||
        !session.csrfToken
      ) {
        await this.clearSession();
        return;
      }

      this.csrf = session.csrfToken;
      this.authenticated.set(true);

      await this.loadRegistry();

    } catch (error) {
      await this.handleError(error);
    } finally {
      if (!this.destroyed) {
        this.checked.set(true);
        this.busy.set(false);
      }
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.controller.abort();
    this.csrf = '';
  }

  private async loadRegistry(): Promise<void> {
    const result = await this.request<RegistryResult>(
      '/api/admin/engineering-portfolio',
      { action: 'registry' }
    );

    if (this.destroyed) return;

    if (
      result.schemaVersion !== 1 ||
      result.source !== 'STATIC_REGISTRY' ||
      result.persistence !== 'NOT_QUERIED' ||
      result.writesEnabled !== false ||
      !Array.isArray(result.projects) ||
      result.projects.length !== 4 ||
      result.projects.some(project =>
        !project ||
        typeof project.id !== 'string' ||
        !Number.isSafeInteger(project.repositoryId) ||
        project.repositoryId <= 0 ||
        typeof project.title !== 'string' ||
        typeof project.license !== 'string' ||
        typeof project.repositoryFullName !== 'string' ||
        !/^anaraquel00\/[a-z0-9-]+$/.test(
          project.repositoryFullName
        ) ||
        project.repositoryUrl !==
          `https://github.com/${project.repositoryFullName}`
      ) ||
      new Set(result.projects.map(
        project => project.id
      )).size !== 4
    ) {
      throw new Error('INVALID_REGISTRY_RESPONSE');
    }

    this.projects.set(result.projects);
  }

  async refreshRegistry(): Promise<void> {
    if (
      !this.authenticated() ||
      this.busy() ||
      this.destroyed
    ) return;

    this.busy.set(true);
    this.error.set('');
    this.storage.set(null);
    this.projects.set([]);
    this.observations.set({});
    this.evidenceErrors.set({});

    try {
      await this.loadRegistry();
    } catch (error) {
      await this.handleError(error);
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }

  async queryStorage(): Promise<void> {
    if (
      !this.authenticated() ||
      this.busy() ||
      this.destroyed ||
      this.projects().length !== 4
    ) return;

    this.busy.set(true);
    this.error.set('');
    this.storage.set(null);

    try {
      const result = await this.request<StorageResult>(
        '/api/admin/engineering-portfolio',
        { action: 'list-projects' }
      );

      if (this.destroyed) return;

      if (
        result.schemaVersion !== 1 ||
        result.source !== 'FIRESTORE' ||
        result.persistence !== 'QUERIED' ||
        result.projectId !== 'rqs-engineering-portfolio' ||
        result.databaseId !== '(default)' ||
        result.writesEnabled !== false ||
        !Array.isArray(result.projects) ||
        result.projects.length !== 4 ||
        new Set(result.projects.map(
          item => item?.project?.id
        )).size !== 4 ||
        result.projects.some(item => {
          if (!item?.project) return true;

          const identity = this.projects().find(
            project => project.id === item.project.id
          );

          if (
            !identity ||
            identity.repositoryId !==
              item.project.repositoryId ||
            identity.repositoryFullName !==
              item.project.repositoryFullName
          ) return true;

          if (item.storageStatus === 'NOT_INITIALIZED') {
            return (
              item.record !== null ||
              item.updateTime !== null
            );
          }

          if (item.storageStatus === 'STORED') {
            return (
              !item.record ||
              item.record.projectId !== identity.id ||
              !Number.isSafeInteger(item.record.revision) ||
              item.record.revision < 1 ||
              typeof item.record.maturity !== 'string' ||
              typeof item.record.publicationStatus !== 'string' ||
              typeof item.updateTime !== 'string'
            );
          }

          return true;
        })
      ) {
        throw new Error('INVALID_STORAGE_RESPONSE');
      }

      this.storage.set(result.projects);

    } catch (error) {
      if (!this.destroyed) {
        this.storage.set(null);

        await this.handleError(error, true);
      }
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }

  evidenceComparison(id: string): EvidenceComparison {
    return compareEvidence(
      this.observations()[id],
      this.storedProject(id)
    );
  }

  async observeProjectEvidence(
    projectId: string
  ): Promise<void> {
    if (
      !this.authenticated() ||
      this.busy() ||
      this.destroyed
    ) return;

    const project = this.projects().find(
      item => item.id === projectId
    );

    if (!project) return;

    this.busy.set(true);
    this.observingProject.set(project.id);

    // Remove the prior observation for this project
    // before requesting fresh evidence.
    this.observations.update(previous => {
      const next = { ...previous };
      delete next[project.id];
      return next;
    });

    this.evidenceErrors.update(previous => {
      const next = { ...previous };
      delete next[project.id];
      return next;
    });

    this.error.set('');

    try {
      const result = await this.request<unknown>(
        '/api/admin/engineering-portfolio',
        {
          action: 'observe-evidence',
          projectId: project.id
        }
      );

      if (this.destroyed) return;

      const observation = validateEvidenceResponse(
        result,
        project
      );

      this.observations.update(previous => ({
        ...previous,
        [project.id]: observation
      }));

    } catch (error) {
      if (this.destroyed) return;

      if (
        error instanceof AdminRequestError &&
        error.status === 401
      ) {
        await this.clearSession();
        return;
      }

      let message =
        'Não foi possível verificar as evidências GitHub.';

      if (error instanceof AdminRequestError) {
        if (error.status === 429) {
          message =
            'Limite de consultas GitHub atingido. Tente novamente mais tarde.';
        } else if (error.status === 409) {
          message =
            'A identidade do repositório não corresponde ao registro autorizado.';
        } else if (error.status === 404) {
          message =
            'Recurso GitHub não encontrado. Evidência não confirmada.';
        } else if (error.status === 403) {
          message =
            'Consulta não autorizada. Retorne ao Admin para verificar a sessão.';
        }
      }

      this.evidenceErrors.update(previous => ({
        ...previous,
        [project.id]: message
      }));

    } finally {
      if (!this.destroyed) {
        this.observingProject.set(null);
        this.busy.set(false);
      }
    }
  }

  storedProject(id: string): StoredProject | undefined {
    return this.storage()?.find(
      item => item.project.id === id
    );
  }

  private async clearSession(): Promise<void> {
    if (this.destroyed) return;

    this.authenticated.set(false);
    this.projects.set([]);
    this.storage.set(null);
    this.observations.set({});
    this.evidenceErrors.set({});
    this.observingProject.set(null);
    this.csrf = '';

    await this.router.navigate(['/admin']);
  }

  private async handleError(
    error: unknown,
    storageRequest = false
  ): Promise<void> {
    if (this.destroyed) return;

    if (
      error instanceof AdminRequestError &&
      error.status === 401
    ) {
      await this.clearSession();
      return;
    }

    if (!this.authenticated()) {
      await this.clearSession();
      return;
    }

    this.error.set(
      storageRequest
        ? 'Persistência não verificada. Consulte a configuração do ambiente e a conexão OIDC.'
        : 'Não foi possível consultar o registro autorizado.'
    );
  }

  private async request<T>(
    url: string,
    body: object,
    useCsrf = true
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (useCsrf && this.csrf) {
      headers['X-RQS-CSRF'] = this.csrf;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: this.controller.signal
    });

    if (!response.ok) {
      throw new AdminRequestError(response.status);
    }

    return await response.json() as T;
  }
}
