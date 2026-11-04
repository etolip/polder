/**
 * POST /api/ask under roles and permissions, flag on and off, plus the
 * AskRequest source validation.
 *
 * The controller is called directly, over the real AskService and
 * ThreadsService on an in-memory database and the real AccessPolicyService
 * on that same database; the gateway is mocked and returns no snippets, so
 * an allowed question ends with the no-results answer without fusion.
 */

import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import type { AgentSource } from '@polder-ai/shared-types';

import { AccessDeniedException } from '../access/access.errors';
import {
  ACTOR,
  REQUIRED_GROUP,
  accessHarness,
  customRole,
  requestAs,
  testSettings,
} from '../access/access.test-utils';
import type { FusionService } from '../fusion/fusion.service';
import type { FanOutResult, GatewayService } from '../gateway/gateway.service';
import { createInMemoryDataSource } from '../persistence/test-utils';
import { MessageEntity } from '../persistence/entities/message.entity';
import { ThreadEntity } from '../persistence/entities/thread.entity';
import { UserEntity } from '../persistence/entities/user.entity';
import type { RerankService } from '../rerank/rerank.service';
import { ThreadsService } from '../threads/threads.service';

import { AskController } from './ask.controller';
import { AskRequestValidationError, parseAskRequest } from './ask.dto';
import { AskService } from './ask.service';

const USER_ID = 'user-a';
const FINANCE = 'Team_Finance';
const DOCS_ONLY = 'Team_Docs';
const ALL_SOURCES: AgentSource[] = ['confluence', 'jira', 'filesystem'];

const passthroughRerank = {
  rerank: jest.fn(),
} as unknown as RerankService;

function threadsService(ds: DataSource): ThreadsService {
  const cfg = {
    get: (k: string) =>
      k === 'threads'
        ? { databasePath: ':memory:', lastN: 10, followupContextTurns: 1, autoTitleMaxChars: 60 }
        : undefined,
  } as unknown as ConfigService;
  return new ThreadsService(cfg, ds.getRepository(ThreadEntity), ds.getRepository(MessageEntity));
}

describe('AskController — roles and permissions', () => {
  let ds: DataSource;
  let fanOut: jest.Mock;
  let controller: AskController;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  async function build(enabled: boolean): Promise<void> {
    ds = await createInMemoryDataSource();
    await ds.getRepository(UserEntity).insert({ id: USER_ID, createdAt: 1, lastSeenAt: 1 });
    const h = await accessHarness(testSettings({ access: { enabled } }), { ds });
    if (enabled) {
      await h.policy.createRole(customRole({ groupName: FINANCE }), ACTOR);
      await h.policy.createRole(
        customRole({
          groupName: DOCS_ONLY,
          label: 'Documents only',
          sources: ['confluence'],
          features: { localChat: false, documents: true },
        }),
        ACTOR,
      );
    }
    const empty: FanOutResult = { snippets: [], latencies: {}, errors: {} };
    fanOut = jest.fn().mockResolvedValue(empty);
    const gateway = { fanOut } as unknown as GatewayService;
    const fusion = { synthesize: jest.fn() } as unknown as FusionService;
    const ask = new AskService(gateway, fusion, passthroughRerank, threadsService(ds));
    controller = new AskController(ask, h.policy);
  }

  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  function req(groups: string[]): Request {
    return Object.assign(requestAs(groups, { url: '/api/ask' }), { userId: USER_ID });
  }

  async function stored(): Promise<{ threads: number; messages: number }> {
    return {
      threads: await ds.getRepository(ThreadEntity).count(),
      messages: await ds.getRepository(MessageEntity).count(),
    };
  }

  function fanOutSources(): AgentSource[] | undefined {
    expect(fanOut).toHaveBeenCalledTimes(1);
    return (fanOut.mock.calls[0] as [string, { sources?: AgentSource[] }])[1].sources;
  }

  async function denial(p: Promise<unknown>): Promise<AccessDeniedException> {
    const err = await p.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AccessDeniedException);
    const denied = err as AccessDeniedException;
    expect(denied.getStatus()).toBe(403);
    // What Nest's exception filter serialises: the AccessDeniedBody itself.
    expect(denied.getResponse()).toEqual(denied.body);
    return denied;
  }

  describe('flag on', () => {
    beforeEach(() => build(true));

    it('manipulation: Finance asking for jira gets 403 source_not_granted, and nothing is stored', async () => {
      const denied = await denial(
        controller.post({ question: 'q', sources: ['jira'] }, req([FINANCE])),
      );

      expect(denied.body).toEqual({
        statusCode: 403,
        code: 'source_not_granted',
        message: 'Your role does not grant access to the source Jira.',
        source: 'jira',
      });
      expect(fanOut).not.toHaveBeenCalled();
      expect(await stored()).toEqual({ threads: 0, messages: 0 });
    });

    it('Finance without sources fans out to filesystem only', async () => {
      const res = await controller.post({ question: 'Which law applies?' }, req([FINANCE]));

      expect(res.answer).toBe('No information found in the sources.');
      expect(fanOutSources()).toEqual(['filesystem']);
      expect(await stored()).toEqual({ threads: 1, messages: 2 });
    });

    it('a role without localChat gets 403 feature_not_granted, nothing stored', async () => {
      const denied = await denial(controller.post({ question: 'q' }, req([DOCS_ONLY])));

      expect(denied.body).toMatchObject({ code: 'feature_not_granted', feature: 'localChat' });
      expect(fanOut).not.toHaveBeenCalled();
      expect(await stored()).toEqual({ threads: 0, messages: 0 });
    });

    it('a user without any access gets 403 no_access_role, nothing stored', async () => {
      const denied = await denial(controller.post({ question: 'q' }, req(['Some_Other_Group'])));

      expect(denied.body.code).toBe('no_access_role');
      expect(await stored()).toEqual({ threads: 0, messages: 0 });
    });

    it('the Standard role fans out to every configured agent', async () => {
      await controller.post({ question: 'q' }, req([REQUIRED_GROUP]));
      expect(fanOutSources()).toEqual(ALL_SOURCES);
    });

    it('filesystem is a valid source name', async () => {
      await controller.post({ question: 'q', sources: ['filesystem'] }, req([REQUIRED_GROUP]));
      expect(fanOutSources()).toEqual(['filesystem']);
    });
  });

  describe('flag off (legacy full access)', () => {
    beforeEach(() => build(false));

    it('any group may name any source', async () => {
      await controller.post({ question: 'q', sources: ['jira'] }, req([FINANCE]));
      expect(fanOutSources()).toEqual(['jira']);
    });

    it('omitted sources fan out to every configured agent, as before', async () => {
      await controller.post({ question: 'q' }, req(['Some_Other_Group']));
      expect(fanOutSources()).toEqual(ALL_SOURCES);
    });

    it('an unknown source name is a 400', async () => {
      await expect(
        controller.post({ question: 'q', sources: ['sharepoint'] }, req([FINANCE])),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fanOut).not.toHaveBeenCalled();
    });
  });
});

describe('parseAskRequest — sources', () => {
  it('accepts every agent source, filesystem included', () => {
    expect(parseAskRequest({ question: 'q', sources: ALL_SOURCES }).sources).toEqual(ALL_SOURCES);
  });

  it('rejects an unknown source name', () => {
    expect(() => parseAskRequest({ question: 'q', sources: ['sharepoint'] })).toThrow(
      AskRequestValidationError,
    );
  });
});
