/**
 * FeatureGuard + @RequireFeature / @RequireSource, with the flag on and off,
 * on a real policy service over an in-memory database.
 */

import { Controller, Get, Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';

import { AccessDeniedException } from './access.errors';
import {
  accessHarness,
  customRole,
  requestAs,
  ACTOR,
  REQUIRED_GROUP,
  testSettings,
} from './access.test-utils';
import type { AccessHarness } from './access.test-utils';
import { FeatureGuard } from './feature.guard';
import { RequireFeature, RequireSource } from './require-feature.decorator';

@RequireFeature('documents')
@Controller('api/documents')
class DocumentsLike {
  @Get('tools')
  tools(): void {}

  @RequireSource('jira')
  @Get('both')
  both(): void {}
}

@Controller('api/sources')
class SourcesLike {
  @RequireSource('filesystem')
  @Get('status')
  status(): void {}

  @Get('open')
  open(): void {}
}

function context(
  cls: new () => object,
  handler: string,
  req: ReturnType<typeof requestAs>,
): ExecutionContext {
  return {
    getClass: () => cls,
    getHandler: () => (cls.prototype as Record<string, unknown>)[handler],
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('FeatureGuard', () => {
  let h: AccessHarness;
  let guard: FeatureGuard;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });
  afterEach(async () => {
    if (h?.ds.isInitialized) await h.ds.destroy();
  });

  it('the decorators attach the guard themselves', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DocumentsLike)).toEqual([FeatureGuard]);
    expect(Reflect.getMetadata(GUARDS_METADATA, SourcesLike.prototype.status)).toEqual([
      FeatureGuard,
    ]);
  });

  describe('flag on', () => {
    beforeEach(async () => {
      h = await accessHarness();
      guard = new FeatureGuard(new Reflector(), h.policy);
      // FINANCE: filesystem + local chat only.
      await h.policy.createRole(customRole(), ACTOR);
    });

    it('allows a granted feature (class-level marker)', async () => {
      const req = requestAs([REQUIRED_GROUP]);
      await expect(guard.canActivate(context(DocumentsLike, 'tools', req))).resolves.toBe(true);
    });

    it('refuses a missing feature with a 403 AccessDeniedBody', async () => {
      const req = requestAs(['Team_Finance']);
      const err = await guard.canActivate(context(DocumentsLike, 'tools', req)).catch((e) => e);
      expect(err).toBeInstanceOf(AccessDeniedException);
      expect(err.getStatus()).toBe(403);
      expect(err.getResponse()).toMatchObject({
        code: 'feature_not_granted',
        feature: 'documents',
      });
    });

    it('class and method markers add up', async () => {
      await h.policy.createRole(
        customRole({
          groupName: 'Team_Docs',
          label: 'Documenten',
          features: { localChat: true, documents: true },
        }),
        ACTOR,
      );
      // Team_Docs passes the class marker (documents) but not the method's (jira).
      await expect(
        guard.canActivate(context(DocumentsLike, 'tools', requestAs(['Team_Docs']))),
      ).resolves.toBe(true);
      const err = await guard
        .canActivate(context(DocumentsLike, 'both', requestAs(['Team_Docs'])))
        .catch((e) => e);
      expect(err).toBeInstanceOf(AccessDeniedException);
      expect(err.getResponse()).toMatchObject({ code: 'source_not_granted', source: 'jira' });
    });

    it('@RequireSource checks the source', async () => {
      await expect(
        guard.canActivate(context(SourcesLike, 'status', requestAs(['Team_Finance']))),
      ).resolves.toBe(true);
      await h.policy.createRole(
        customRole({ groupName: 'Team_Jira', label: 'Jira-team', sources: ['jira'] }),
        ACTOR,
      );
      const err = await guard
        .canActivate(context(SourcesLike, 'status', requestAs(['Team_Jira'])))
        .catch((e) => e);
      expect(err.getResponse()).toMatchObject({ code: 'source_not_granted', source: 'filesystem' });
    });

    it('a user with no access at all gets no_access_role', async () => {
      const err = await guard
        .canActivate(context(DocumentsLike, 'tools', requestAs(['nobody'])))
        .catch((e) => e);
      expect(err.getResponse()).toMatchObject({ code: 'no_access_role' });
    });

    it('a route without markers is not resolved at all', async () => {
      const spy = jest.spyOn(h.policy, 'forRequest');
      await expect(
        guard.canActivate(context(SourcesLike, 'open', requestAs(['nobody']))),
      ).resolves.toBe(true);
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('flag off', () => {
    beforeEach(async () => {
      h = await accessHarness(testSettings({ access: { enabled: false } }));
      guard = new FeatureGuard(new Reflector(), h.policy);
    });

    it('lets everything through (legacy full access)', async () => {
      for (const [cls, handler] of [
        [DocumentsLike, 'tools'],
        [DocumentsLike, 'both'],
        [SourcesLike, 'status'],
      ] as const) {
        await expect(guard.canActivate(context(cls, handler, requestAs(['nobody'])))).resolves.toBe(
          true,
        );
      }
    });
  });
});
