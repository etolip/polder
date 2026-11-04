/**
 * Unit tests for `DocumentToolsService`.
 *
 * The service uses raw `fetch` (not HttpClient) so we spy on the global,
 * mirroring the approach in api.service.spec.ts for the SSE plumbing.
 */

import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  AccessDeniedBody,
  DocumentExtractResponse,
  DocumentJobStatus,
  DocumentToolsRegistryResponse,
} from '@polder-ai/shared-types';

import { environment } from '../../environments/environment';
import { ACCESS_DENIALS, AccessDeniedError } from './access.util';
import { DocumentToolsError, DocumentToolsService } from './document-tools.service';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('DocumentToolsService', () => {
  let service: DocumentToolsService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.setItem('polder.uid', 'uid-test');
    TestBed.configureTestingModule({
      providers: [DocumentToolsService, provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    service = TestBed.inject(DocumentToolsService);
    http = TestBed.inject(HttpTestingController);
    // IdentityService bootstraps a whoami call on construction; consume it so
    // it doesn't pollute later expectOne() assertions.
    const whoami = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    whoami.flush({ userId: 'uid-test', newIdentity: false });
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem('polder.uid');
    service.resetCache();
    // Puts the real fetch back.
    vi.restoreAllMocks();
  });

  it('listTools fetches /api/documents/tools and memoises the result', async () => {
    const body: DocumentToolsRegistryResponse = {
      tools: [
        {
          id: 'pdf-origin',
          label: 'Countries of origin and dispatch',
          description: 'Detects ISO country codes.',
          supportedMime: ['application/pdf'],
          kind: 'deterministic',
          estimatedSeconds: 5,
          extractionVersion: 1,
        },
      ],
    };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => jsonResponse(body));

    const first = await service.listTools();
    const second = await service.listTools();

    expect(first.length).toBe(1);
    expect(first[0]!.id).toBe('pdf-origin');
    expect(second).toBe(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = String(fetchSpy.mock.calls[0]?.[0]);
    expect(url).toContain('/api/documents/tools');
  });

  it('submit POSTs FormData with file + tool_id', async () => {
    const ack: DocumentExtractResponse = {
      jobId: 'job-1',
      toolId: 'pdf-origin',
      status: 'queued',
      position: 0,
      queueSize: 1,
      message: 'queued',
    };
    let capturedInit: RequestInit | undefined;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init?: RequestInit) => {
        capturedInit = init;
        return jsonResponse(ack);
      });
    const file = new File([new Uint8Array([1, 2, 3])], 'doc.pdf', {
      type: 'application/pdf',
    });

    const out = await service.submit(file, 'pdf-origin');

    expect(out.jobId).toBe('job-1');
    expect(fetchSpy).toHaveBeenCalled();
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.body instanceof FormData).toBe(true);
    const fd = capturedInit?.body as FormData;
    expect(fd.get('tool_id')).toBe('pdf-origin');
    expect(fd.get('file') instanceof File).toBe(true);
  });

  it('submit raises DocumentToolsError with the HTTP status on failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('too big', { status: 413 }),
    );
    const file = new File([new Uint8Array([1])], 'big.pdf', { type: 'application/pdf' });

    let caught: unknown = null;
    try {
      await service.submit(file, 'pdf-origin');
    } catch (err) {
      caught = err;
    }
    expect(caught instanceof DocumentToolsError).toBe(true);
    expect((caught as DocumentToolsError).status).toBe(413);
  });

  describe('a policy 403 (roles and permissions, plan §4.3/§4.6)', () => {
    const DENIED: AccessDeniedBody = {
      statusCode: 403,
      code: 'feature_not_granted',
      message: 'Your role does not give access to document analysis.',
      feature: 'documents',
    };

    async function caught(call: () => Promise<unknown>): Promise<unknown> {
      try {
        await call();
      } catch (err) {
        return err;
      }
      return null;
    }

    it('listTools reads the body, reports the denial and throws AccessDeniedError', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => jsonResponse(DENIED, 403));
      const denials = TestBed.inject(ACCESS_DENIALS);

      const err = await caught(() => service.listTools());

      expect(err).toBeInstanceOf(AccessDeniedError);
      expect((err as AccessDeniedError).body).toEqual(DENIED);
      // Reported, so CapabilitiesService loads the capabilities again.
      expect(denials()).toEqual({ seq: 1, body: DENIED });
      // A refusal is not memoised: the next call asks the gateway again.
      fetchSpy.mockImplementation(async () => jsonResponse({ tools: [] }));
      expect(await service.listTools()).toEqual([]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('submit and pollJob recognise it too', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(DENIED, 403));
      const file = new File([new Uint8Array([1])], 'a.pdf', { type: 'application/pdf' });

      expect(await caught(() => service.submit(file, 'pdf-origin'))).toBeInstanceOf(
        AccessDeniedError,
      );
      expect(await caught(() => service.pollJob('job-1'))).toBeInstanceOf(AccessDeniedError);
      expect(TestBed.inject(ACCESS_DENIALS)()?.seq).toBe(2);
    });

    it('keeps a 403 of another kind a DocumentToolsError, unreported', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        jsonResponse({ statusCode: 403, message: 'Forbidden resource' }, 403),
      );

      const err = await caught(() => service.listTools());

      expect(err).toBeInstanceOf(DocumentToolsError);
      expect((err as DocumentToolsError).status).toBe(403);
      expect(TestBed.inject(ACCESS_DENIALS)()).toBeNull();
    });
  });

  it('pollJob resolves on a terminal `done` status', async () => {
    const status: DocumentJobStatus = {
      jobId: 'job-1',
      toolId: 'pdf-origin',
      status: 'done',
      fileSha256: 'abc',
      fileSizeBytes: 100,
      createdAt: 0,
      startedAt: 0,
      finishedAt: 0,
      queueSeconds: 0,
      runSeconds: 1,
      totalSeconds: 1,
      position: 0,
      queueSize: 0,
      isBusy: false,
      result: {
        toolId: 'pdf-origin',
        bestConfidence: 0.95,
        evidence: [],
        extractionVersion: 1,
        payload: { originCountries: ['DE'], dispatchCountries: [] },
      },
      error: null,
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(status));

    const out = await service.pollJob('job-1');
    expect(out.status).toBe('done');
    expect(out.result?.toolId).toBe('pdf-origin');
  });
});
