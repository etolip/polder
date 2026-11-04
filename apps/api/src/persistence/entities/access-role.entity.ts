/**
 * AccessRole: one role of roles and permissions, an identity-provider group
 * bound to a policy of sources and features.
 *
 * Exactly one `admin` and one `default` row exist (system roles, seeded by
 * AccessSeedService); every other row is `custom` and carries a group name.
 * The policy parts are JSON in TEXT columns, like `messages.citations`: a role
 * is one atomic row whose `version` guards every update
 * (`UPDATE … WHERE id = ? AND version = ?`). Nothing queries across roles.
 *
 * Read and written through the access module (apps/api/src/access), which
 * maps a row to the shared `AccessRole` contract.
 */

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { AccessRoleKind } from '@polder-ai/shared-types';

@Entity({ name: 'access_roles' })
@Index('idx_access_roles_group', ['groupNameNorm'], {
  unique: true,
  where: '"group_name_norm" IS NOT NULL',
})
@Index('idx_access_roles_system', ['kind'], {
  unique: true,
  where: `"kind" IN ('admin', 'default')`,
})
export class AccessRoleEntity {
  /** uuid v4. */
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text' })
  kind!: AccessRoleKind;

  /** Custom roles only: the group as entered (case kept). NULL on system roles. */
  @Column({ type: 'text', name: 'group_name', nullable: true })
  groupName!: string | null;

  /** lower(group_name): the unique, case-insensitive match key. NULL on system roles. */
  @Column({ type: 'text', name: 'group_name_norm', nullable: true })
  groupNameNorm!: string | null;

  @Column({ type: 'text' })
  label!: string;

  @Column({ type: 'text', default: '' })
  description!: string;

  /** 1 = active, 0 = ignored by resolution and admission. Always 1 on system roles. */
  @Column({ type: 'integer', default: 1 })
  enabled!: number;

  /** JSON: AgentSource[] | "all" ("all" on the admin role only). */
  @Column({ type: 'text' })
  sources!: string;

  /**
   * JSON: AccessRoleFeatures. A row from an older release may carry flags of
   * removed features; they are ignored on read and dropped on the next write.
   */
  @Column({ type: 'text' })
  features!: string;

  /**
   * Legacy column (migration 000006) of the removed external-model grants.
   * Kept so the entity matches the migrated schema: NOT NULL, so a new row
   * gets '[]'; the access store never reads it and never rewrites it on an
   * update, so rows of an upgraded database keep their value.
   */
  @Column({ type: 'text' })
  models!: string;

  /**
   * Legacy column (migration 000007) of the removed external-model default.
   * NULL on new rows; never read, never rewritten on an update.
   */
  @Column({ type: 'text', name: 'default_model', nullable: true })
  defaultModel!: string | null;

  /** Optimistic-concurrency token, +1 on every write. */
  @Column({ type: 'integer', default: 1 })
  version!: number;

  @Column({ type: 'integer', name: 'created_at' })
  createdAt!: number;

  @Column({ type: 'integer', name: 'updated_at' })
  updatedAt!: number;

  /** OIDC `sub` of the last writer, or 'system' for the seed and migrations. */
  @Column({ type: 'text', name: 'updated_by' })
  updatedBy!: string;
}
