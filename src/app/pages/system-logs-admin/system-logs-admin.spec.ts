import { Router } from '@angular/router';

import {
  SystemLogsAdminComponent
} from './system-logs-admin';

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>(done => {
    resolve = done;
  });

  return { promise, resolve };
}

describe('System Logs administrative concurrency', () => {
  let component: SystemLogsAdminComponent;
  let api: jasmine.Spy;

  const documentA = {
    documentId: 'mock-a',
    name: 'Document A',
    modifiedTime: '2026-11-27T10:00:00.000Z'
  };

  const documentB = {
    documentId: 'mock-b',
    name: 'Document B',
    modifiedTime: '2026-11-27T11:00:00.000Z'
  };

  const language = {
    title: 'Editorial title',
    description: 'Description',
    techContent: '<p>Content</p>',
    jonahComment: ''
  };

  const payload = {
    date: '2026-11-27',
    image: 'https://example.com/image.png',
    pt: { ...language },
    en: { ...language }
  };

  function dryResult() {
    return {
      checks: {
        documentId: '2026-11-27-log'
      },
      firestore: 'WOULD CREATE',
      dryRunToken: 'mock-signed-token',
      payload,
      source: {
        documentId: documentA.documentId,
        modifiedTime: documentA.modifiedTime
      }
    };
  }

  beforeEach(() => {
    const document = {
      defaultView: {
        confirm: () => true
      }
    } as unknown as Document;

    const router = {
      navigate: jasmine.createSpy('navigate')
        .and.resolveTo(true)
    } as unknown as Router;

    component = new SystemLogsAdminComponent(
      {},
      document,
      router
    );

    component.authenticated.set(true);

    api = spyOn<any>(component, 'call');
  });

  async function loadDocument() {
    api.and.resolveTo({
      parsed: payload,
      modifiedTime: documentA.modifiedTime
    });

    await component.load(documentA);

    api.calls.reset();
  }

  async function prepareDryRun() {
    await loadDocument();

    api.and.resolveTo(dryResult());

    await component.runDryRun();

    expect(component.dryRun()).not.toBeNull();

    api.calls.reset();
  }

  it('blocks concurrent document loads', async () => {
    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const first = component.load(documentA);

    await component.load(documentB);

    expect(api.calls.count()).toBe(1);
    expect(component.operation()).toBe('load');

    pending.resolve({
      parsed: payload,
      modifiedTime: documentA.modifiedTime
    });

    await first;

    expect(component.selected()?.documentId)
      .toBe(documentA.documentId);

    expect(component.operation()).toBeNull();
  });

  it('blocks concurrent dry runs', async () => {
    await loadDocument();

    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const first = component.runDryRun();

    await component.runDryRun();

    expect(api.calls.count()).toBe(1);
    expect(component.operation()).toBe('dry-run');

    pending.resolve(dryResult());

    await first;

    expect(component.operation()).toBeNull();
    expect(component.dryRun()).not.toBeNull();
  });

  it('invalidates the previous dry run on a new load', async () => {
    await prepareDryRun();

    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const loading = component.load(documentB);

    expect(component.dryRun()).toBeNull();
    expect(component.parsed()).toBeNull();

    pending.resolve({
      parsed: payload,
      modifiedTime: documentB.modifiedTime
    });

    await loading;

    expect(component.selected()?.documentId)
      .toBe(documentB.documentId);

    expect(component.dryRun()).toBeNull();
  });

  it('invalidates the old token before a new dry run', async () => {
    await prepareDryRun();

    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const running = component.runDryRun();

    expect(component.dryRun()).toBeNull();

    pending.resolve(dryResult());

    await running;
  });

  it('rejects dry run responses for another source', async () => {
    await loadDocument();

    api.and.resolveTo({
      ...dryResult(),
      source: {
        documentId: documentB.documentId,
        modifiedTime: documentB.modifiedTime
      }
    });

    await component.runDryRun();

    expect(component.dryRun()).toBeNull();
    expect(component.error()).toContain(
      'não corresponde'
    );

    expect(component.operation()).toBeNull();
  });

  it('prevents duplicate create requests', async () => {
    await prepareDryRun();

    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const first = component.create();

    expect(component.dryRun()).toBeNull();
    expect(component.operation()).toBe('create');

    await component.create();

    expect(api.calls.count()).toBe(1);

    pending.resolve({
      documentId: '2026-11-27-log'
    });

    await first;

    expect(component.operation()).toBeNull();

    expect(component.message()).toContain(
      'CREATED: logs/2026-11-27-log'
    );
  });

  it('blocks document switching during publication', async () => {
    await prepareDryRun();

    const pending = deferred<unknown>();

    api.and.returnValue(pending.promise);

    const creating = component.create();

    await component.load(documentB);

    expect(api.calls.count()).toBe(1);

    expect(component.selected()?.documentId)
      .toBe(documentA.documentId);

    pending.resolve({
      documentId: '2026-11-27-log'
    });

    await creating;
  });

  it('does not reuse a token after publication failure', async () => {
    await prepareDryRun();

    api.and.rejectWith(
      new Error('Execute o DRY RUN novamente.')
    );

    await component.create();

    expect(component.dryRun()).toBeNull();
    expect(component.operation()).toBeNull();

    await component.create();

    expect(api.calls.count()).toBe(1);
  });

  it('clears editorial state on logout', async () => {
    await prepareDryRun();

    api.and.resolveTo({ authenticated: false });

    await component.logout();

    expect(component.authenticated()).toBeFalse();
    expect(component.selected()).toBeNull();
    expect(component.parsed()).toBeNull();
    expect(component.dryRun()).toBeNull();
    expect(component.preview()).toBeNull();
    expect(component.operation()).toBeNull();
  });
});

// Gate 09C: confirm the existing reactive selection using the real Angular template.
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PLATFORM_ID } from '@angular/core';
describe('System Logs document selection template',()=>{
  it('enables CARREGAR immediately after changing the selected document',async()=>{
    await TestBed.configureTestingModule({imports:[SystemLogsAdminComponent],providers:[provideRouter([]),{provide:PLATFORM_ID,useValue:'server'}]}).compileComponents();
    const fixture=TestBed.createComponent(SystemLogsAdminComponent);
    const c=fixture.componentInstance; c.authenticated.set(true);c.checked.set(true);c.documents.set([{documentId:'fixture-a',name:'Fixture A'}]);
    const load=spyOn(c,'selectDocument');fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    const select=host.querySelector('select[aria-label="Documento dos Logs do Sistema"]') as HTMLSelectElement;
    const button=Array.from(host.querySelectorAll('button')).find(x=>x.textContent?.trim()==='CARREGAR')!;
    expect(button.disabled).toBeTrue();select.value='fixture-a';select.dispatchEvent(new Event('change'));fixture.detectChanges();
    expect(c.selectedDocumentId()).toBe('fixture-a');expect(button.disabled).toBeFalse();button.click();expect(load).toHaveBeenCalledOnceWith('fixture-a');fixture.destroy();
  });
});
