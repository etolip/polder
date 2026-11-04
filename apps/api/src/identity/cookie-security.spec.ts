/**
 * Cookie security contract test: boots a minimal NestJS app with only the
 * identity middleware + whoami controller, then asserts the Set-Cookie header
 * shape for a fresh client. Confirms HttpOnly + SameSite=Strict are
 * always present, and that Secure is added only when requireHttps=true.
 *
 * Uses an in-memory SQLite DataSource via PersistenceModule.forTesting()
 * to avoid the on-disk DB file precondition.
 */

import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { IdentityModule } from './identity.module';
import { IdentityMiddleware } from './identity.middleware';
import { HttpsEnforceMiddleware } from './https-enforce.middleware';
import { PersistenceModule } from '../persistence/persistence.module';
import { createInMemoryDataSource } from '../persistence/test-utils';

function configFactory(requireHttps: boolean): () => Record<string, unknown> {
  return () => ({
    identity: {
      cookieName: 'polder_uid',
      cookieMaxAgeMs: 31_536_000_000,
      requireHttps,
    },
    threads: {
      databasePath: ':memory:',
      lastN: 10,
      followupContextTurns: 1,
      autoTitleMaxChars: 60,
    },
  });
}

async function bootApp(requireHttps: boolean): Promise<INestApplication> {
  const ds = await createInMemoryDataSource();

  @Module({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [configFactory(requireHttps)] }),
      PersistenceModule.forTesting(ds),
      IdentityModule,
    ],
  })
  class TestRootModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
      consumer.apply(HttpsEnforceMiddleware, IdentityMiddleware).forRoutes('*');
    }
  }

  const moduleRef = await Test.createTestingModule({ imports: [TestRootModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.use(cookieParser());
  await app.init();
  return app;
}

describe('identity cookie security contract', () => {
  it('Set-Cookie includes HttpOnly + SameSite=Strict and omits Secure by default', async () => {
    const app = await bootApp(false);
    try {
      const res = await request(app.getHttpServer()).get('/api/whoami').expect(200);
      const setCookie = res.headers['set-cookie'];
      expect(setCookie).toBeDefined();
      const header = Array.isArray(setCookie) ? setCookie[0] : (setCookie as unknown as string);
      expect(header).toContain('HttpOnly');
      expect(header).toContain('SameSite=Strict');
      expect(header).not.toContain('Secure');
      expect(res.body.userId).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.body.newIdentity).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('Set-Cookie includes Secure when requireHttps=true (HTTPS-detected via X-Forwarded-Proto)', async () => {
    const app = await bootApp(true);
    try {
      const res = await request(app.getHttpServer())
        .get('/api/whoami')
        .set('X-Forwarded-Proto', 'https')
        .expect(200);
      const setCookie = res.headers['set-cookie'];
      const header = Array.isArray(setCookie) ? setCookie[0] : (setCookie as unknown as string);
      expect(header).toContain('HttpOnly');
      expect(header).toContain('SameSite=Strict');
      expect(header).toContain('Secure');
    } finally {
      await app.close();
    }
  });
});
