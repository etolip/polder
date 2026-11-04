/**
 * Correlation-ID middleware.
 *
 * Reads the `X-Request-ID` header if present, otherwise generates a UUID v4.
 * The id is attached to the response header and to `req.id` so pino-http
 * picks it up automatically as the per-request log binding.
 */

import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';

export const CORRELATION_HEADER = 'X-Request-ID';

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header(CORRELATION_HEADER);
    const id = incoming && incoming.length > 0 ? incoming : uuidv4();

    // pino-http reads req.id when configured with `genReqId: (req) => req.id`.
    (req as Request & { id: string }).id = id;
    res.setHeader(CORRELATION_HEADER, id);

    next();
  }
}
