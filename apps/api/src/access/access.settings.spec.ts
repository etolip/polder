/**
 * accessSettingsFrom (config → the access module's view).
 */

import { validateAccess } from '../config/configuration';
import type { PolderConfig } from '../config/configuration';

import { accessSettingsFrom } from './access.settings';

const agent = { endpoint: 'http://127.0.0.1:1', timeoutMs: 1, topK: 1 };

function slice(over: Partial<PolderConfig> = {}) {
  return {
    access: validateAccess({ enabled: true }),
    identity: {
      cookieName: 'uid',
      cookieMaxAgeMs: 1,
      requireHttps: false,
      keycloak: {
        enabled: true,
        requiredGroup: 'Polder_Users',
        adminGroup: 'Polder_Admins',
      } as PolderConfig['identity']['keycloak'],
    },
    agents: { confluence: agent, jira: agent, filesystem: agent },
    ...over,
  } as unknown as Parameters<typeof accessSettingsFrom>[0];
}

describe('accessSettingsFrom', () => {
  it('collects the access block, the groups and the agents', () => {
    expect(accessSettingsFrom(slice())).toEqual({
      access: expect.objectContaining({ enabled: true }),
      keycloakEnabled: true,
      requiredGroup: 'Polder_Users',
      adminGroup: 'Polder_Admins',
      agents: ['confluence', 'jira', 'filesystem'],
    });
  });

  it('lists only configured agents, in AGENT_SOURCES order', () => {
    const settings = accessSettingsFrom(
      slice({ agents: { filesystem: agent, confluence: agent } as PolderConfig['agents'] }),
    );
    expect(settings.agents).toEqual(['confluence', 'filesystem']);
  });

  it('Keycloak off: no groups; an unset adminGroup is null', () => {
    const off = accessSettingsFrom(
      slice({ identity: { cookieName: 'uid', cookieMaxAgeMs: 1, requireHttps: false } }),
    );
    expect(off).toMatchObject({ keycloakEnabled: false, requiredGroup: null, adminGroup: null });
  });
});
