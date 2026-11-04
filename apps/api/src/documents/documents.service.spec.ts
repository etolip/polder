/**
 * Unit tests for DocumentsService — covers the validation gates
 * (size cap, MIME allow-list, magic-bytes), audit-log shape (sha256
 * present, no filename) and the 60s tools-cache.
 */

import { Logger } from '@nestjs/common';

import type { DocumentToolsConfig } from '../config/configuration';

import { DocumentsClient, DocumentsSidecarUnreachableError } from './documents.client';
import { DocumentsService, DocumentValidationError } from './documents.service';
import { isPdfMagic } from './magic-bytes';

const PDF_PREFIX = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
const PNG_PREFIX = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function makePdfBuffer(sizeBytes: number): Buffer {
  const padding = Buffer.alloc(Math.max(0, sizeBytes - PDF_PREFIX.length), 0x20);
  return Buffer.concat([PDF_PREFIX, padding]);
}

function buildCfg(overrides: Partial<DocumentToolsConfig> = {}): DocumentToolsConfig {
  return {
    endpoint: 'http://127.0.0.1:8007',
    timeoutMs: 1000,
    pollIntervalMs: 500,
    maxFileSizeMb: 25,
    allowedMimeTypes: ['application/pdf'],
    ...overrides,
  };
}

describe('isPdfMagic', () => {
  it('returns true for "%PDF-" prefix', () => {
    expect(isPdfMagic(PDF_PREFIX)).toBe(true);
    expect(isPdfMagic(makePdfBuffer(100))).toBe(true);
  });

  it('returns false for PNG / empty / short buffers', () => {
    expect(isPdfMagic(PNG_PREFIX)).toBe(false);
    expect(isPdfMagic(Buffer.alloc(0))).toBe(false);
    expect(isPdfMagic(Buffer.from([0x25, 0x50]))).toBe(false);
  });
});

describe('DocumentsService', () => {
  function build(client?: Partial<DocumentsClient>): {
    service: DocumentsService;
    client: jest.Mocked<DocumentsClient>;
  } {
    const mockClient = {
      listTools: jest.fn(),
      extract: jest.fn(),
      getJob: jest.fn(),
      ...client,
    } as unknown as jest.Mocked<DocumentsClient>;
    const service = new DocumentsService(buildCfg(), mockClient);
    return { service, client: mockClient };
  }

  describe('validateUpload', () => {
    it('accepts a valid small PDF', () => {
      const { service } = build();
      expect(() => service.validateUpload(makePdfBuffer(100), 'application/pdf')).not.toThrow();
    });

    it('rejects empty buffer with 400', () => {
      const { service } = build();
      expect(() => service.validateUpload(Buffer.alloc(0), 'application/pdf')).toThrow(
        DocumentValidationError,
      );
    });

    it('rejects oversize file with 413', () => {
      const { service } = build();
      const tooBig = makePdfBuffer(26 * 1024 * 1024);
      try {
        service.validateUpload(tooBig, 'application/pdf');
        fail('expected DocumentValidationError');
      } catch (err) {
        expect(err).toBeInstanceOf(DocumentValidationError);
        expect((err as DocumentValidationError).status).toBe(413);
        expect((err as DocumentValidationError).code).toBe('document_too_large');
      }
    });

    it('rejects non-allowed MIME with 415', () => {
      const { service } = build();
      try {
        service.validateUpload(makePdfBuffer(100), 'image/png');
        fail('expected DocumentValidationError');
      } catch (err) {
        expect(err).toBeInstanceOf(DocumentValidationError);
        expect((err as DocumentValidationError).status).toBe(415);
        expect((err as DocumentValidationError).code).toBe('document_type_not_allowed');
      }
    });

    it('rejects PDF MIME with non-PDF magic-bytes (415)', () => {
      const { service } = build();
      const fakePdf = Buffer.concat([PNG_PREFIX, Buffer.alloc(50)]);
      try {
        service.validateUpload(fakePdf, 'application/pdf');
        fail('expected DocumentValidationError');
      } catch (err) {
        expect((err as DocumentValidationError).status).toBe(415);
        expect((err as DocumentValidationError).code).toBe('document_content_mismatch');
      }
    });
  });

  describe('extract — audit logging', () => {
    it('emits an info log with sha256 and size, never the filename', async () => {
      const { service, client } = build();
      client.extract.mockResolvedValueOnce({
        jobId: '11111111-1111-4111-8111-111111111111',
        toolId: 'pdf-origin',
        status: 'queued',
        position: 0,
        queueSize: 1,
        message: 'queued',
      });

      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

      const buffer = makePdfBuffer(2048);
      await service.extract({
        userId: 'user-42',
        toolId: 'pdf-origin',
        mimeType: 'application/pdf',
        buffer,
      });

      expect(logSpy).toHaveBeenCalledTimes(1);
      const payload = logSpy.mock.calls[0][0] as Record<string, unknown>;
      expect(payload['userId']).toBe('user-42');
      expect(payload['toolId']).toBe('pdf-origin');
      expect(payload['fileSizeBytes']).toBe(buffer.length);
      expect(typeof payload['fileSha256']).toBe('string');
      expect((payload['fileSha256'] as string).length).toBe(64);
      // Crucial: never any filename or content fields.
      expect(payload).not.toHaveProperty('filename');
      expect(payload).not.toHaveProperty('originalname');
      expect(payload).not.toHaveProperty('content');
      logSpy.mockRestore();
    });

    it('logs an error record when the sidecar is unreachable, then rethrows', async () => {
      const { service, client } = build();
      client.extract.mockRejectedValueOnce(new DocumentsSidecarUnreachableError());
      const errSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await expect(
        service.extract({
          userId: 'u',
          toolId: 'pdf-origin',
          mimeType: 'application/pdf',
          buffer: makePdfBuffer(10),
        }),
      ).rejects.toBeInstanceOf(DocumentsSidecarUnreachableError);
      expect(errSpy).toHaveBeenCalledTimes(1);
      const payload = errSpy.mock.calls[0][0] as Record<string, unknown>;
      expect(payload['outcome']).toBe('sidecar_unreachable');
      expect(payload).not.toHaveProperty('filename');
      errSpy.mockRestore();
    });
  });

  describe('listTools — 60s in-memory cache', () => {
    it('hits the client only once within the TTL', async () => {
      const { service, client } = build();
      client.listTools.mockResolvedValue({ tools: [] });
      await service.listTools();
      await service.listTools();
      await service.listTools();
      expect(client.listTools).toHaveBeenCalledTimes(1);
    });
  });
});
