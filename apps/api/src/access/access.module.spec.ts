/**
 * AccessModule in a Nest application: global wiring, the seed on bootstrap,
 * and @RequireFeature on a controller of ANOTHER module (as documents/ uses
 * it) answering a real 403 with the AccessDeniedBody.
 */

import { Controller, Get, INestApplication, Logger, Module } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { validateAccess } from '../config/configuration';
import { PersistenceModule } from '../persistence/persistence.module';
import { createInMemoryDataSource } from '../persistence/test-utils';

import { AccessModule } from './access.module';
import { AccessPolicyService } from './access-policy.service';
import { RequireFeature } from './require-feature.decorator';
import { ROLE_GROUP_PREFIXES } from './access.test-utils';

const agent = { endpoint: 'http://127.0.0.1:1', timeoutMs: 1, topK: 1 };

function config(enabled: boolean) {
  return () => ({
    access: validateAccess({ enabled, roleGroupPrefixes: [...ROLE_GROUP_PREFIXES] }),
    identity: {
      cookieName: 'uid',
      cookieMaxAgeMs: 1,
      requireHttps: false,
      keycloak: { enabled: true, requiredGroup: 'Polder_Users', adminGroup: 'Polder_Admins' },
    },
    agents: { confluence: agent, jira: agent, filesystem: agent },
  });
}

@RequireFeature('documents')
@Controller('api/docs-like')
class DocsLikeController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }
}

/** Stands in for the AuthGuard: the session groups come from a test header. */
function fakeSession(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header('x-test-groups');
  if (header !== undefined) {
    (req as Request & { session?: unknown }).session = {
      sub: 'u1',
      authorized: true,
      groups: header ? header.split(',') : [],
      iat: 0,
      exp: 0,
    };
  }
  next();
}

@Module({ controllers: [DocsLikeController] })
class DocsLikeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(fakeSession).forRoutes('*');
  }
}

describe('AccessModule (Nest wiring)', () => {
  let ds: DataSource;
  let app: INestApplication;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  async function boot(enabled: boolean): Promise<void> {
    ds = await createInMemoryDataSource();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [config(enabled)] }),
        PersistenceModule.forTesting(ds),
        AccessModule,
        DocsLikeModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  }

  afterEach(async () => {
    await app.close();
    if (ds.isInitialized) await ds.destroy();
  });

  it('seeds the system roles on bootstrap and reports them in the boot line', async () => {
    await boot(false);
    const policy = app.get(AccessPolicyService);
    expect((await policy.listRoles()).map((r) => r.kind)).toEqual(['admin', 'default']);
    expect(policy.statusLine()).toBe('access: enabled=false admission=requiredGroupOrRole roles=2');
  });

  it('flag on: 403 with the AccessDeniedBody for a user without the feature', async () => {
    await boot(true);
    const policy = app.get(AccessPolicyService);
    await policy.createRole(
      {
        groupName: 'Team_Finance',
        label: 'Finance',
        description: '',
        enabled: true,
        sources: ['filesystem'],
        features: { localChat: true, documents: false },
      },
      { sub: 'admin', name: 'admin', requestId: '' },
    );

    const denied = await request(app.getHttpServer())
      .get('/api/docs-like')
      .set('x-test-groups', 'Team_Finance');
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({
      statusCode: 403,
      code: 'feature_not_granted',
      message: 'Your role does not grant access to document analysis.',
      feature: 'documents',
    });

    const allowed = await request(app.getHttpServer())
      .get('/api/docs-like')
      .set('x-test-groups', 'Polder_Users');
    expect(allowed.status).toBe(200);

    const none = await request(app.getHttpServer()).get('/api/docs-like').set('x-test-groups', '');
    expect(none.status).toBe(403);
    expect(none.body.code).toBe('no_access_role');
  });

  it('flag off: the same route is open to everyone', async () => {
    await boot(false);
    const res = await request(app.getHttpServer())
      .get('/api/docs-like')
      .set('x-test-groups', 'Team_Finance');
    expect(res.status).toBe(200);
  });
});
