/**
 * Minimal user entity. The id is either the UUID the identity middleware
 * mints per browser cookie (anonymous single-user mode) or the OIDC `sub` of
 * a signed-in user.
 */

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'users' })
export class UserEntity {
  /** UUID v4 minted by the identity middleware, or the OIDC `sub`. */
  @PrimaryColumn({ type: 'text' })
  id!: string;

  /** Epoch millis. */
  @Column({ type: 'integer', name: 'created_at' })
  @Index('idx_users_created_at')
  createdAt!: number;

  /** Epoch millis, bumped (at most every 30 s) on requests of this user. */
  @Column({ type: 'integer', name: 'last_seen_at' })
  lastSeenAt!: number;
}
