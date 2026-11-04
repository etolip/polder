/**
 * The config side of roles and permissions, gathered once from the validated
 * configuration: the access switch and limits, the SSO groups (requiredGroup,
 * adminGroup) and the configured agents. The access services read only this,
 * so specs can build it without a ConfigService.
 *
 * The configuration stays the source of truth for all of it; the roles
 * themselves live in the database.
 */

import { AGENT_SOURCES } from '@polder-ai/shared-types';
import type { AgentSource } from '@polder-ai/shared-types';

import type { AccessConfig, PolderConfig } from '../config/configuration';

export const ACCESS_SETTINGS = Symbol('POLDER_ACCESS_SETTINGS');

export interface AccessSettings {
  access: AccessConfig;
  keycloakEnabled: boolean;
  /** identity.keycloak.requiredGroup; null when Keycloak is off. */
  requiredGroup: string | null;
  /** identity.keycloak.adminGroup; null when unset or Keycloak is off. */
  adminGroup: string | null;
  /** Agents configured under `agents`, in AGENT_SOURCES order: the only grantable sources. */
  agents: AgentSource[];
}

export type AccessConfigSlice = Pick<PolderConfig, 'access' | 'identity' | 'agents'>;

export function accessSettingsFrom(cfg: AccessConfigSlice): AccessSettings {
  const keycloak = cfg.identity.keycloak?.enabled ? cfg.identity.keycloak : undefined;
  const nonEmpty = (v: string | undefined): string | null =>
    typeof v === 'string' && v.trim().length > 0 ? v : null;

  const configured = cfg.agents as Partial<Record<AgentSource, unknown>> | undefined;
  const agents = AGENT_SOURCES.filter((s) => !!configured?.[s]);

  return {
    access: cfg.access,
    keycloakEnabled: keycloak !== undefined,
    requiredGroup: nonEmpty(keycloak?.requiredGroup),
    adminGroup: nonEmpty(keycloak?.adminGroup),
    agents,
  };
}
