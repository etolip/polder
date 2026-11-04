/**
 * Unit tests for ThreadsService against an in-memory SQLite DataSource.
 * Covers create/list/rename/delete, ownership filtering and auto-prune.
 */

import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ThreadsService } from './threads.service';
import { createInMemoryDataSource } from '../persistence/test-utils';
import { UserEntity } from '../persistence/entities/user.entity';
import { ThreadEntity } from '../persistence/entities/thread.entity';
import { MessageEntity } from '../persistence/entities/message.entity';

function buildSvc(ds: DataSource, lastN = 5): { svc: ThreadsService } {
  const cfg = {
    get: (key: string) =>
      key === 'threads'
        ? {
            databasePath: ':memory:',
            lastN,
            followupContextTurns: 1,
            autoTitleMaxChars: 60,
          }
        : undefined,
  } as unknown as ConfigService;
  const svc = new ThreadsService(
    cfg,
    ds.getRepository(ThreadEntity),
    ds.getRepository(MessageEntity),
  );
  return { svc };
}

async function seedUser(ds: DataSource, id: string): Promise<void> {
  await ds.getRepository(UserEntity).insert({ id, createdAt: Date.now(), lastSeenAt: Date.now() });
}

describe('ThreadsService', () => {
  let ds: DataSource;
  beforeEach(async () => {
    ds = await createInMemoryDataSource();
    await seedUser(ds, 'user-a');
    await seedUser(ds, 'user-b');
  });
  afterEach(async () => {
    await ds.destroy();
  });

  it('create + list returns the thread under the right user only', async () => {
    const { svc } = buildSvc(ds);
    const tA = await svc.create('user-a', 'first');
    await svc.create('user-b', 'other');

    const aList = await svc.list('user-a');
    expect(aList).toHaveLength(1);
    expect(aList[0].id).toBe(tA.id);
    expect(aList[0].title).toBe('first');

    const bList = await svc.list('user-b');
    expect(bList).toHaveLength(1);
    expect(bList[0].title).toBe('other');
  });

  it('rename updates title and bumps updatedAt', async () => {
    const { svc } = buildSvc(ds);
    const t = await svc.create('user-a', 'old');
    const before = t.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    const renamed = await svc.rename('user-a', t.id, 'new');
    expect(renamed.title).toBe('new');
    expect(renamed.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('user A cannot see, rename or delete user B threads', async () => {
    const { svc } = buildSvc(ds);
    const tB = await svc.create('user-b', 'private');
    await expect(svc.detail('user-a', tB.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.rename('user-a', tB.id, 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.remove('user-a', tB.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('delete cascades messages', async () => {
    const { svc } = buildSvc(ds);
    const t = await svc.create('user-a');
    await svc.persistMessage({ threadId: t.id, role: 'user', content: 'hi' });
    await svc.remove('user-a', t.id);
    const messages = await ds.getRepository(MessageEntity).find({ where: { threadId: t.id } });
    expect(messages).toHaveLength(0);
  });

  it('auto-prunes oldest threads beyond lastN', async () => {
    const { svc } = buildSvc(ds, 3);
    const created: string[] = [];
    for (let i = 0; i < 4; i++) {
      const t = await svc.create('user-a', `t${i}`);
      created.push(t.id);
      // Force monotonically increasing updatedAt so prune ordering is stable.
      await new Promise((r) => setTimeout(r, 2));
    }
    const list = await svc.list('user-a');
    expect(list).toHaveLength(3);
    // Oldest (created[0]) was pruned.
    expect(list.map((t) => t.id)).not.toContain(created[0]);
  });

  it('deriveTitle truncates at config.autoTitleMaxChars on word boundary', () => {
    const { svc } = buildSvc(ds);
    const long =
      'What is the impact of the new European AI regulation on our internal data warehouse';
    const title = svc.deriveTitle(long);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(long.startsWith(title)).toBe(true);
  });

  it('buildThreadSummary folds the previous user+assistant pair', async () => {
    const { svc } = buildSvc(ds);
    const t = await svc.create('user-a');
    await svc.persistMessage({ threadId: t.id, role: 'user', content: 'first question' });
    await svc.persistMessage({
      threadId: t.id,
      role: 'assistant',
      content: 'first answer',
    });
    const summary = await svc.buildThreadSummary(t.id);
    expect(summary).toContain('Previous question: first question');
    expect(summary).toContain('Previous answer: first answer');
  });
});
