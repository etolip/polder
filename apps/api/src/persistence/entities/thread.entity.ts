/**
 * Thread entity. One row per chat thread, owned by a single user.
 *
 * `messageCount` is denormalized so the listing endpoint avoids a JOIN +
 * COUNT per row. The threads.service.ts keeps it in sync on insert/delete.
 */

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'threads' })
@Index('idx_threads_user_updated', ['userId', 'updatedAt'])
export class ThreadEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text', name: 'user_id' })
  userId!: string;

  @Column({ type: 'text' })
  title!: string;

  @Column({ type: 'integer', name: 'created_at' })
  createdAt!: number;

  @Column({ type: 'integer', name: 'updated_at' })
  updatedAt!: number;

  @Column({ type: 'integer', name: 'message_count', default: 0 })
  messageCount!: number;

  /**
   * Legacy column (migration 000001) of a removed answer mode. New rows get
   * 0; it is never read and not part of the wire contract any more.
   */
  @Column({ type: 'integer', name: 'has_special', default: 0 })
  hasSpecial!: number;
}
