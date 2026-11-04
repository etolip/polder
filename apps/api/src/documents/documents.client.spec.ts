/**
 * Unit tests for DocumentsClient against the wire contract of the
 * document-tools service (services/document-tools): `GET /tools` with
 * `label`/`description`, multipart `POST /extract` without the original
 * filename, `GET /jobs/{jobId}` with the `pdf-origin` payload, and the
 * unreachable / non-2xx mapping.
 */

import type { DocumentJobStatus, DocumentToolsRegistryResponse } from '@polder-ai/shared-types';

import type { DocumentToolsConfig } from '../config/configuration';

import {
  DocumentsClient,
  DocumentsSidecarHttpError,
  DocumentsSidecarUnreachableError,
} from './documents.client';

const cfg: DocumentToolsConfig = {
  endpoint: 'http://127.0.0.1:8007',
  timeoutMs: 1000,
  pollIntervalMs: 500,
  maxFileSizeMb: 25,
  allowedMimeTypes: ['application/pdf'],
};

const JOB_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('DocumentsClient', () => {
  let fetchMock: jest.SpyInstance;
  afterEach(() => fetchMock?.mockRestore());

  it('GET /tools returns the registry with label and description', async () => {
    const registry: DocumentToolsRegistryResponse = {
      tools: [
        {
          id: 'pdf-origin',
          label: 'Determine countries of origin and dispatch',
          description: 'Deterministically detects the countries of origin and dispatch in a PDF.',
          supportedMime: ['application/pdf'],
          kind: 'deterministic',
          estimatedSeconds: 8,
          extractionVersion: 1,
        },
      ],
    };
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(registry));
    const res = await new DocumentsClient(cfg).listTools('req-1');
    expect(res).toEqual(registry);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8007/tools');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>)['X-Request-ID']).toBe('req-1');
  });

  it('POST /extract sends tool_id, options and the file under a generic name', async () => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        jobId: JOB_ID,
        toolId: 'pdf-origin',
        status: 'queued',
        position: 0,
        queueSize: 1,
        message: `Queued. Use GET /jobs/${JOB_ID} to poll status.`,
      }),
    );
    const res = await new DocumentsClient(cfg).extract({
      toolId: 'pdf-origin',
      filename: 'upload.bin',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7'),
      options: '{"ocr":true}',
    });
    expect(res.jobId).toBe(JOB_ID);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8007/extract');
    expect(init.method).toBe('POST');
    const form = init.body as FormData;
    expect(form.get('tool_id')).toBe('pdf-origin');
    expect(form.get('options')).toBe('{"ocr":true}');
    const file = form.get('file') as File;
    expect(file.name).toBe('upload.bin');
    expect(file.type).toBe('application/pdf');
  });

  it('GET /jobs/{jobId} returns the pdf-origin result with originCountries and dispatchCountries', async () => {
    const status: DocumentJobStatus = {
      jobId: JOB_ID,
      toolId: 'pdf-origin',
      status: 'done',
      fileSha256: 'a'.repeat(64),
      fileSizeBytes: 2048,
      createdAt: 1,
      startedAt: 2,
      finishedAt: 3,
      queueSeconds: 0.001,
      runSeconds: 0.001,
      totalSeconds: 0.002,
      position: 0,
      queueSize: 0,
      isBusy: false,
      result: {
        toolId: 'pdf-origin',
        bestConfidence: 0.82,
        evidence: [{ page: 1, confidence: 0.82, snippet: 'Country of origin: Germany' }],
        extractionVersion: 1,
        payload: { originCountries: ['DE'], dispatchCountries: ['GB'] },
      },
      error: null,
    };
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(status));
    const res = await new DocumentsClient(cfg).getJob(JOB_ID);
    expect(fetchMock.mock.calls[0][0]).toBe(`http://127.0.0.1:8007/jobs/${JOB_ID}`);
    expect(res.result?.payload).toEqual({ originCountries: ['DE'], dispatchCountries: ['GB'] });
  });

  it('maps a connection failure to DocumentsSidecarUnreachableError', async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(new DocumentsClient(cfg).listTools()).rejects.toBeInstanceOf(
      DocumentsSidecarUnreachableError,
    );
  });

  it('maps a non-2xx answer to DocumentsSidecarHttpError with the status and body', async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ detail: 'job not found' }, 404));
    const err = await new DocumentsClient(cfg).getJob(JOB_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DocumentsSidecarHttpError);
    expect((err as DocumentsSidecarHttpError).status).toBe(404);
    expect((err as DocumentsSidecarHttpError).bodyText).toContain('job not found');
  });
});
