/**
 * HttpsEnforceMiddleware: opt-in HTTPS redirect.
 *
 * Default off: loopback keeps working over plain HTTP. When
 * `identity.requireHttps` is true and the incoming request looks
 * like plaintext HTTP (req.protocol === 'http' AND X-Forwarded-Proto is
 * not 'https'), we issue a 301 redirect to the equivalent https:// URL.
 *
 * The Secure cookie flag is set in IdentityMiddleware based on the same
 * config switch; together these two pieces guarantee that an HTTPS
 * deployment never ships an identity cookie over plaintext.
 */

import { Injectable, NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';

import type { IdentityConfig } from '../config/configuration';

@Injectable()
export class HttpsEnforceMiddleware implements NestMiddleware {
  constructor(private readonly cfg: ConfigService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const identity = this.cfg.get<IdentityConfig>('identity');
    if (!identity?.requireHttps) {
      return next();
    }
    const fwd = req.headers['x-forwarded-proto'];
    const fwdProto = Array.isArray(fwd) ? fwd[0] : fwd;
    const isHttps = req.protocol === 'https' || fwdProto === 'https';
    if (isHttps) {
      return next();
    }
    const host = req.headers.host ?? '127.0.0.1';
    const target = `https://${host}${req.originalUrl ?? req.url}`;
    res.redirect(301, target);
    return;
  }
}
