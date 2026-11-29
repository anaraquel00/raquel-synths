import { Router } from '@angular/router';

import {
  EngineeringPortfolioAdminComponent
} from './engineering-portfolio-admin';

describe('Engineering Portfolio Admin', () => {
  let component: EngineeringPortfolioAdminComponent;
  let network: jasmine.Spy;
  let navigate: jasmine.Spy;

  const projects = [
    ['ai-evaluation', 'ai-coding-evaluation-lab'],
    ['angular-qa', 'angular-qa-playground'],
    ['web-audio', 'web-audio-playground'],
    ['case-studies', 'engineering-case-studies']
  ].map(([id, repository], index) => ({
    id,
    repositoryId: [
      1473390489,
      1473390576,
      1473390654,
      1473390771
    ][index],
    title: repository,
    icon: 'code',
    license: 'MIT',
    repositoryFullName: `anaraquel00/${repository}`,
    repositoryUrl:
      `https://github.com/anaraquel00/${repository}`
  }));

  const registry = {
    schemaVersion: 1,
    source: 'STATIC_REGISTRY',
    persistence: 'NOT_QUERIED',
    writesEnabled: false,
    projects
  };

  const emptyStorage = {
    schemaVersion: 1,
    source: 'FIRESTORE',
    persistence: 'QUERIED',
    projectId: 'rqs-engineering-portfolio',
    databaseId: '(default)',
    writesEnabled: false,
    projects: projects.map(project => ({
      project,
      storageStatus: 'NOT_INITIALIZED',
      record: null,
      updateTime: null
    }))
  };

  function response(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json'
      }
    });
  }

  function instance(platform: string) {
    return new EngineeringPortfolioAdminComponent(
      platform as unknown as object,
      { navigate } as unknown as Router
    );
  }

  function prepareSession() {
    network.and.returnValues(
      Promise.resolve(response({
        authenticated: true,
        csrfToken: 'mock-csrf'
      })),
      Promise.resolve(response(registry))
    );
  }

  beforeEach(() => {
    navigate = jasmine.createSpy('navigate')
      .and.resolveTo(true);

    network = spyOn(window, 'fetch');

    component = instance('browser');
  });

  afterEach(() => {
    component.ngOnDestroy();
  });

  it('does not request administrative data during SSR', async () => {
    const server = instance('server');

    await server.ngOnInit();

    expect(network).not.toHaveBeenCalled();
    expect(server.projects().length).toBe(0);

    server.ngOnDestroy();
  });

  it('redirects an unauthenticated session to the Admin', async () => {
    network.and.resolveTo(response({
      authenticated: false
    }));

    await component.ngOnInit();

    expect(navigate).toHaveBeenCalledWith(['/admin']);
    expect(component.authenticated()).toBeFalse();
    expect(network.calls.count()).toBe(1);
  });

  it('loads only the static registry after authentication', async () => {
    prepareSession();

    await component.ngOnInit();

    expect(component.authenticated()).toBeTrue();
    expect(component.projects().length).toBe(4);
    expect(component.storage()).toBeNull();
    expect(component.initializedCount()).toBeNull();
    expect(network.calls.count()).toBe(2);

    const [url, options] = network.calls.argsFor(1);

    expect(url).toBe(
      '/api/admin/engineering-portfolio'
    );

    expect(JSON.parse(options.body)).toEqual({
      action: 'registry'
    });

    expect(options.headers['X-RQS-CSRF'])
      .toBe('mock-csrf');

    expect(options.cache).toBe('no-store');
    expect(options.credentials).toBe('same-origin');
  });

  it('distinguishes an empty database from an unqueried database', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(response(emptyStorage));

    await component.queryStorage();

    expect(component.initializedCount()).toBe(0);

    expect(
      component.storedProject('web-audio')?.storageStatus
    ).toBe('NOT_INITIALIZED');
  });

  it('does not convert connection failures into empty database results', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(response({}, 503));

    await component.queryStorage();

    expect(component.projects().length).toBe(4);
    expect(component.storage()).toBeNull();
    expect(component.initializedCount()).toBeNull();
    expect(component.error()).toContain(
      'Persistência não verificada'
    );
  });

  it('blocks concurrent storage queries', async () => {
    prepareSession();

    await component.ngOnInit();

    let resolve!: (value: Response) => void;

    network.and.returnValue(
      new Promise<Response>(done => {
        resolve = done;
      })
    );

    const first = component.queryStorage();

    await component.queryStorage();

    expect(network.calls.count()).toBe(3);

    resolve(response(emptyStorage));

    await first;

    expect(component.busy()).toBeFalse();
    expect(component.initializedCount()).toBe(0);
  });

  it('rejects storage responses from the wrong project', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(response({
      ...emptyStorage,
      projectId: 'raquel-synths-platform'
    }));

    await component.queryStorage();

    expect(component.storage()).toBeNull();
    expect(component.error()).not.toBe('');
  });

  it('clears administrative data on session expiry', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(response({}, 401));

    await component.queryStorage();

    expect(component.authenticated()).toBeFalse();
    expect(component.projects()).toEqual([]);
    expect(component.storage()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/admin']);
  });

  it('rejects malformed static registry responses', async () => {
    network.and.returnValues(
      Promise.resolve(response({
        authenticated: true,
        csrfToken: 'mock-csrf'
      })),
      Promise.resolve(response({
        ...registry,
        projects: []
      }))
    );

    await component.ngOnInit();

    expect(component.projects()).toEqual([]);
    expect(component.error()).not.toBe('');
  });

  const OBSERVED_AT =
    '2026-11-27T14:00:00.000Z';

  function evidenceResponse(
    overrides: Record<string, unknown> = {}
  ) {
    const project = projects[2];

    const sha = 'a'.repeat(40);

    return {
      schemaVersion: 1,
      source: 'GITHUB_PUBLIC_API',
      persistence: 'NOT_WRITTEN',
      publication: 'UNCHANGED',
      writesEnabled: false,

      observation: {
        projectId: project.id,
        repositoryId: project.repositoryId,
        repositoryFullName: project.repositoryFullName,

        defaultBranch: 'main',
        archived: false,

        commitSha: sha,
        commitUrl: `${project.repositoryUrl}/commit/${sha}`,

        expectedLicense: project.license,
        observedLicense: project.license,
        licenseMatches: true,

        verifiedAt: OBSERVED_AT,

        releaseStatus: 'LATEST_RELEASE_NOT_FOUND',
        release: null,

        evidenceCandidate: {
          repositoryFullName: project.repositoryFullName,
          commitSha: sha,
          releaseTag: null as string | null,
          verifiedAt: OBSERVED_AT
        },

        ...overrides
      }
    };
  }

  it('observes GitHub evidence without accessing Firestore', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    const result =
      component.observations()['web-audio'];

    expect(result.commitSha).toBe('a'.repeat(40));

    expect(
      component.evidenceComparison('web-audio')
    ).toBe('STORAGE_NOT_QUERIED');

    expect(component.storage()).toBeNull();

    expect(network.calls.count()).toBe(3);

    const [url, options] =
      network.calls.argsFor(2);

    expect(url).toBe(
      '/api/admin/engineering-portfolio'
    );

    expect(JSON.parse(options.body)).toEqual({
      action: 'observe-evidence',
      projectId: 'web-audio'
    });

    expect(options.headers['X-RQS-CSRF'])
      .toBe('mock-csrf');
  });

  it('does not query an unauthorized project', async () => {
    prepareSession();

    await component.ngOnInit();

    await component.observeProjectEvidence(
      'unexpected-project'
    );

    expect(network.calls.count()).toBe(2);
    expect(component.observations()).toEqual({});
  });

  it('rejects evidence with a different repository identity', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse({
        repositoryId: 999999
      }))
    );

    await component.observeProjectEvidence('web-audio');

    expect(
      component.observations()['web-audio']
    ).toBeUndefined();

    expect(
      component.evidenceErrors()['web-audio']
    ).toBeTruthy();
  });

  it('rejects an arbitrary commit URL', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse({
        commitUrl: 'https://example.com/'
      }))
    );

    await component.observeProjectEvidence('web-audio');

    expect(
      component.observations()['web-audio']
    ).toBeUndefined();
  });

  it('preserves license mismatch as a blocked candidate', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse({
        observedLicense: 'Apache-2.0',
        licenseMatches: false,
        evidenceCandidate: null
      }))
    );

    await component.observeProjectEvidence('web-audio');

    expect(
      component.evidenceComparison('web-audio')
    ).toBe('CANDIDATE_BLOCKED');
  });

  it('does not associate an unrelated release with HEAD', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse({
        releaseStatus: 'DIFFERS_FROM_HEAD',

        release: {
          tagName: 'v1.0.0',
          commitSha: 'b'.repeat(40),
          publishedAt: OBSERVED_AT,
          verifiedAt: OBSERVED_AT,
          matchesHead: false
        }
      }))
    );

    await component.observeProjectEvidence('web-audio');

    const result =
      component.observations()['web-audio'];

    expect(result.release?.commitSha)
      .toBe('b'.repeat(40));

    expect(result.evidenceCandidate?.releaseTag)
      .toBeNull();
  });

  it('rejects a candidate with an unrelated release tag', async () => {
    prepareSession();

    await component.ngOnInit();

    const payload = evidenceResponse();

    payload.observation.evidenceCandidate.releaseTag =
      'v1.0.0';

    network.and.resolveTo(response(payload));

    await component.observeProjectEvidence('web-audio');

    expect(
      component.observations()['web-audio']
    ).toBeUndefined();
  });

  it('clears stale evidence after rate limiting', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    expect(
      component.observations()['web-audio']
    ).toBeTruthy();

    network.and.resolveTo(response({}, 429));

    await component.observeProjectEvidence('web-audio');

    expect(
      component.observations()['web-audio']
    ).toBeUndefined();

    expect(
      component.evidenceErrors()['web-audio']
    ).toContain('Limite de consultas');
  });

  it('serializes evidence and storage requests', async () => {
    prepareSession();

    await component.ngOnInit();

    let resolve!: (value: Response) => void;

    network.and.returnValue(
      new Promise<Response>(done => {
        resolve = done;
      })
    );

    const first =
      component.observeProjectEvidence('web-audio');

    await component.observeProjectEvidence('angular-qa');

    await component.queryStorage();

    expect(network.calls.count()).toBe(3);

    resolve(response(evidenceResponse()));

    await first;

    expect(component.busy()).toBeFalse();
    expect(component.observingProject()).toBeNull();
  });

  it('distinguishes uninitialized storage from unqueried storage', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    network.and.resolveTo(response(emptyStorage));

    await component.queryStorage();

    expect(
      component.evidenceComparison('web-audio')
    ).toBe('PROJECT_NOT_INITIALIZED');
  });

  it('compares observed and persisted SHA and release tag', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    function storedEvidence(sha: string) {
      return {
        ...emptyStorage,

        projects: emptyStorage.projects.map(item =>
          item.project.id !== 'web-audio'
            ? item
            : {
                ...item,
                storageStatus: 'STORED',
                updateTime: OBSERVED_AT,

                record: {
                  projectId: 'web-audio',
                  revision: 1,
                  maturity: 'foundation',
                  publicationStatus: 'draft',
                  publishedSnapshotId: null,

                  evidence: {
                    commitSha: sha,
                    releaseTag: null
                  }
                }
              }
        )
      };
    }

    network.and.resolveTo(
      response(storedEvidence('a'.repeat(40)))
    );

    await component.queryStorage();

    expect(
      component.evidenceComparison('web-audio')
    ).toBe('MATCH');

    network.and.resolveTo(
      response(storedEvidence('b'.repeat(40)))
    );

    await component.queryStorage();

    expect(
      component.evidenceComparison('web-audio')
    ).toBe('CHANGED');
  });

  it('clears all evidence when the session expires', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    network.and.resolveTo(response({}, 401));

    await component.observeProjectEvidence('angular-qa');

    expect(component.authenticated()).toBeFalse();
    expect(component.observations()).toEqual({});
    expect(component.evidenceErrors()).toEqual({});
    expect(component.projects()).toEqual([]);

    expect(navigate).toHaveBeenCalledWith(['/admin']);
  });

  it('does not accept observations after component destruction', async () => {
    prepareSession();

    await component.ngOnInit();

    let resolve!: (value: Response) => void;

    network.and.returnValue(
      new Promise<Response>(done => {
        resolve = done;
      })
    );

    const pending =
      component.observeProjectEvidence('web-audio');

    component.ngOnDestroy();

    resolve(response(evidenceResponse()));

    await pending;

    expect(component.observations()).toEqual({});
  });

  it('clears observations when the registry is refreshed', async () => {
    prepareSession();

    await component.ngOnInit();

    network.and.resolveTo(
      response(evidenceResponse())
    );

    await component.observeProjectEvidence('web-audio');

    network.and.resolveTo(response(registry));

    await component.refreshRegistry();

    expect(component.observations()).toEqual({});
    expect(component.evidenceErrors()).toEqual({});
    expect(component.projects().length).toBe(4);
  });

});
