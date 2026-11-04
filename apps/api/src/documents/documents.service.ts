/**
 * DocumentsService — request validation, audit logging and delegation to the
 * DocumentsClient. Validates uploads in defense-in-depth fashion:
 *   1. size cap (`documentTools.maxFileSizeMb`)
 *   2. MIME allow-list (`documentTools.allowedMimeTypes`)
 *   3. magic-bytes sniff (`isPdfMagic`) — extension/MIME alone is spoofable
 *
 * Audit-log emits a structured pino record per /extract call with
 * `{userId, toolId, fileSizeBytes, fileSha256, durationMs}` — never the
 * filename, never the file bytes (data sovereignty).
 *
 * Listing the tool registry is cached in-process for 60 s to spare the
 * document-tools service a request each time a user opens the picker.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type {
  ApiErrorCode,
  DocumentExtractResponse,
  DocumentJobStatus,
  DocumentToolsRegistryResponse,
} from '@polder-ai/shared-types';

import type { DocumentToolsConfig } from '../config/configuration';

import {
  DocumentsClient,
  DocumentsSidecarHttpError,
  DocumentsSidecarUnreachableError,
} from './documents.client';
import { DOCUMENT_TOOLS_CONFIG } from './documents.tokens';
import { isPdfMagic } from './magic-bytes';

export class DocumentValidationError extends Error {
  constructor(
    public readonly status: 413 | 415 | 400,
    public readonly code: ApiErrorCode,
    public readonly userMessage: string,
  ) {
    super(userMessage);
    this.name = 'DocumentValidationError';
  }
}

export interface ExtractCommand {
  userId: string;
  toolId: string;
  options?: string;
  mimeType: string;
  buffer: Buffer;
}

const TOOLS_CACHE_TTL_MS = 60_000;

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  private toolsCache: { at: number; payload: DocumentToolsRegistryResponse } | null = null;

  constructor(
    @Inject(DOCUMENT_TOOLS_CONFIG) private readonly cfg: DocumentToolsConfig,
    private readonly client: DocumentsClient,
  ) {}

  /** Internal helper used by both validation logic and unit tests. */
  validateUpload(buffer: Buffer | undefined, mimeType: string | undefined): void {
    if (!buffer || buffer.length === 0) {
      throw new DocumentValidationError(400, 'document_file_missing', 'No file received.');
    }
    const cap = this.cfg.maxFileSizeMb * 1024 * 1024;
    if (buffer.length > cap) {
      throw new DocumentValidationError(
        413,
        'document_too_large',
        `The file is larger than the allowed ${this.cfg.maxFileSizeMb} MB.`,
      );
    }
    if (!mimeType || !this.cfg.allowedMimeTypes.includes(mimeType)) {
      throw new DocumentValidationError(
        415,
        'document_type_not_allowed',
        'This file type is not allowed.',
      );
    }
    // Only PDFs are allowed today; the magic-bytes check is keyed off the
    // MIME type so a future "image/png" allow-list addition can plug in its
    // own sniffer here without touching the controller.
    if (mimeType === 'application/pdf' && !isPdfMagic(buffer)) {
      throw new DocumentValidationError(
        415,
        'document_content_mismatch',
        'The file content does not match the PDF format.',
      );
    }
  }

  async listTools(requestId?: string): Promise<DocumentToolsRegistryResponse> {
    const now = Date.now();
    if (this.toolsCache && now - this.toolsCache.at < TOOLS_CACHE_TTL_MS) {
      return this.toolsCache.payload;
    }
    try {
      const payload = await this.client.listTools(requestId);
      this.toolsCache = { at: now, payload };
      return payload;
    } catch (err) {
      if (err instanceof DocumentsSidecarUnreachableError) {
        // Re-throw — controller maps this to 503. Do not poison the cache.
        throw err;
      }
      throw err;
    }
  }

  async extract(cmd: ExtractCommand, requestId?: string): Promise<DocumentExtractResponse> {
    this.validateUpload(cmd.buffer, cmd.mimeType);

    const fileSha256 = sha256(cmd.buffer);
    const fileSizeBytes = cmd.buffer.length;
    const startedAt = Date.now();

    let response: DocumentExtractResponse;
    try {
      response = await this.client.extract(
        {
          toolId: cmd.toolId,
          filename: 'upload.bin',
          mimeType: cmd.mimeType,
          buffer: cmd.buffer,
          options: cmd.options,
        },
        requestId,
      );
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      // Audit-log even on failure — never the filename or content. The
      // logger is pino through nestjs-pino; logger.log is INFO-level.
      this.logger.error({
        msg: 'document-extract failed',
        userId: cmd.userId,
        toolId: cmd.toolId,
        fileSizeBytes,
        fileSha256,
        durationMs,
        outcome: classifyError(err),
      });
      throw err;
    }

    const durationMs = Date.now() - startedAt;
    this.logger.log({
      msg: 'document-extract accepted',
      userId: cmd.userId,
      toolId: cmd.toolId,
      fileSizeBytes,
      fileSha256,
      durationMs,
      jobId: response.jobId,
    });
    return response;
  }

  async getJob(jobId: string, requestId?: string): Promise<DocumentJobStatus> {
    return this.client.getJob(jobId, requestId);
  }
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function classifyError(err: unknown): string {
  if (err instanceof DocumentsSidecarUnreachableError) return 'sidecar_unreachable';
  if (err instanceof DocumentsSidecarHttpError) return `sidecar_http_${err.status}`;
  return 'unknown';
}
