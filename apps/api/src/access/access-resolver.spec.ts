/**
 * The resolver — table-driven: one row per situation, each
 * checked against the EffectiveAccess the server would enforce. Provenance,
 * admission and the legacy access follow below the table.
 */

import type {
  AccessRole,
  AccessRoleFeatures,
  AgentSource,
  EffectiveAccess,
} from '@polder-ai/shared-types';

import {
  admittedVia,
  legacyFullAccess,
  resolveEffectiveAccess,
  resolveWithProvenance,
} from './access-resolver';
import type { AccessResolverInput } from './access-resolver';

const ALL_AGENTS: AgentSource[] = ['confluence', 'jira', 'filesystem'];

const NONE_FEATURES: AccessRoleFeatures = { localChat: false, documents: false };
const ALL_FEATURES: AccessRoleFeatures = { localChat: true, documents: true };

function role(partial: Partial<AccessRole> & Pick<AccessRole, 'id' | 'label'>): AccessRole {
  return {
    kind: 'custom',
    groupName: null,
    description: '',
    enabled: true,
    sources: [],
    features: { ...NONE_FEATURES },
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    updatedBy: 'system',
    ...partial,
  };
}

const ADMIN = role({
  id: 'r-admin',
  kind: 'admin',
  label: 'Administrator',
  sources: 'all',
  features: { ...ALL_FEATURES },
});
const DEFAULT = role({
  id: 'r-default',
  kind: 'default',
  label: 'Standard',
  sources: [...ALL_AGENTS],
  features: { ...ALL_FEATURES },
});
const HANDBOOK = role({
  id: 'r-handbook',
  groupName: 'Team_Handbook',
  label: 'Handbook editors',
  sources: ['filesystem'],
  features: { ...NONE_FEATURES, localChat: true },
});
const FINANCE = role({
  id: 'r-fin',
  groupName: 'Team_Finance',
  label: 'Finance',
  sources: ['confluence'],
  features: { ...NONE_FEATURES, localChat: true },
});
const RESEARCH = role({
  id: 'r-rnd',
  groupName: 'Team_Research',
  label: 'R&D',
  sources: ['jira', 'filesystem'],
  features: { ...ALL_FEATURES },
});
const INACTIVE = role({
  id: 'r-off',
  groupName: 'Team_Old',
  label: 'Old',
  enabled: false,
  sources: ['confluence'],
  features: { ...NONE_FEATURES, localChat: true },
});

function input(over: Partial<AccessResolverInput> = {}): AccessResolverInput {
  return {
    groups: [],
    keycloakEnabled: true,
    requiredGroup: 'Polder_Users',
    adminGroup: 'Polder_Admins',
    roles: [ADMIN, DEFAULT, HANDBOOK, FINANCE, RESEARCH, INACTIVE],
    agents: ALL_AGENTS,
    ...over,
  };
}

const ref = (r: AccessRole) => ({ id: r.id, label: r.label });
const NONE: EffectiveAccess = {
  basis: 'none',
  roles: [],
  sources: [],
  features: NONE_FEATURES,
  unavailable: [],
};

interface Case {
  name: string;
  in: Partial<AccessResolverInput>;
  out: Partial<EffectiveAccess>;
}

const CASES: Case[] = [
  { name: 'no groups at all → none', in: {}, out: NONE },
  {
    name: 'only unrelated groups → none',
    in: { groups: ['Domain Users', 'Team_Unknown'] },
    out: NONE,
  },
  {
    name: 'only requiredGroup → default role',
    in: { groups: ['Polder_Users'] },
    out: {
      basis: 'default',
      roles: [ref(DEFAULT)],
      sources: ALL_AGENTS,
      features: ALL_FEATURES,
      unavailable: [],
    },
  },
  {
    name: 'a custom role alone → that role only',
    in: { groups: ['Team_Handbook'] },
    out: {
      basis: 'role',
      roles: [ref(HANDBOOK)],
      sources: ['filesystem'],
      features: { ...NONE_FEATURES, localChat: true },
    },
  },
  {
    name: 'role + requiredGroup → the role; default does NOT count',
    in: { groups: ['Polder_Users', 'Team_Handbook'] },
    out: {
      basis: 'role',
      roles: [ref(HANDBOOK)],
      sources: ['filesystem'],
      features: { ...NONE_FEATURES, localChat: true },
    },
  },
  {
    name: 'adminGroup → everything',
    in: { groups: ['Polder_Admins'] },
    out: {
      basis: 'admin',
      roles: [ref(ADMIN)],
      sources: ALL_AGENTS,
      features: ALL_FEATURES,
      unavailable: [],
    },
  },
  {
    name: 'admin + a role → everything; the matched role is listed after the admin role',
    in: { groups: ['Polder_Admins', 'Team_Finance'] },
    out: {
      basis: 'admin',
      roles: [ref(ADMIN), ref(FINANCE)],
      sources: ALL_AGENTS,
      features: ALL_FEATURES,
    },
  },
  {
    name: 'two roles → union of sources and features',
    in: { groups: ['Team_Research', 'Team_Finance'] },
    out: {
      basis: 'role',
      roles: [ref(FINANCE), ref(RESEARCH)],
      sources: ['confluence', 'jira', 'filesystem'],
      features: ALL_FEATURES,
    },
  },
  { name: 'an inactive role alone → none', in: { groups: ['Team_Old'] }, out: NONE },
  {
    name: 'an inactive role + requiredGroup → default',
    in: { groups: ['Team_Old', 'Polder_Users'] },
    out: { basis: 'default', roles: [ref(DEFAULT)] },
  },
  {
    name: 'Keycloak off → everyone gets the default role',
    in: { keycloakEnabled: false, requiredGroup: null, adminGroup: null },
    out: { basis: 'default', roles: [ref(DEFAULT)], sources: ALL_AGENTS },
  },
  {
    name: 'localChat without sources → localChat off, listed as unavailable',
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          features: { ...NONE_FEATURES, localChat: true },
        }),
      ],
    },
    out: {
      basis: 'role',
      sources: [],
      features: NONE_FEATURES,
      unavailable: [{ feature: 'localChat', reason: 'no_sources' }],
    },
  },
  {
    name: 'documents without local chat → documents off, listed as unavailable',
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          features: { ...NONE_FEATURES, documents: true },
        }),
      ],
    },
    out: {
      basis: 'role',
      features: NONE_FEATURES,
      unavailable: [{ feature: 'documents', reason: 'no_chat' }],
    },
  },
  {
    name: 'documents whose local chat was corrected away → documents off too',
    in: {
      groups: ['Team_X'],
      roles: [role({ id: 'x', groupName: 'Team_X', label: 'X', features: { ...ALL_FEATURES } })],
    },
    out: {
      features: NONE_FEATURES,
      unavailable: [
        { feature: 'localChat', reason: 'no_sources' },
        { feature: 'documents', reason: 'no_chat' },
      ],
    },
  },
  {
    name: 'documents from one role and local chat from another combine',
    in: {
      groups: ['Team_Handbook', 'Team_X'],
      roles: [
        HANDBOOK,
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          features: { ...NONE_FEATURES, documents: true },
        }),
      ],
    },
    out: {
      features: ALL_FEATURES,
      unavailable: [],
    },
  },
  {
    name: 'an unknown agent in a role is dropped; localChat without others is off',
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          sources: ['sharepoint' as AgentSource],
          features: { ...NONE_FEATURES, localChat: true },
        }),
      ],
    },
    out: {
      sources: [],
      features: NONE_FEATURES,
      unavailable: [{ feature: 'localChat', reason: 'no_sources' }],
    },
  },
  {
    name: 'an unknown agent next to a known one keeps the known one',
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          sources: ['sharepoint' as AgentSource, 'filesystem'],
          features: { ...NONE_FEATURES, localChat: true },
        }),
      ],
    },
    out: {
      sources: ['filesystem'],
      features: { ...NONE_FEATURES, localChat: true },
      unavailable: [],
    },
  },
  {
    name: 'an agent missing from config is not granted, even to the default role',
    in: { groups: ['Polder_Users'], agents: ['filesystem', 'confluence'] },
    out: { basis: 'default', sources: ['confluence', 'filesystem'] },
  },
  {
    name: 'custom group names match case-insensitively',
    in: { groups: ['team_handbook'] },
    out: { basis: 'role', roles: [ref(HANDBOOK)] },
  },
  {
    name: 'adminGroup matches case-insensitively',
    in: { groups: ['polder_admins'] },
    out: { basis: 'admin' },
  },
  {
    name: 'requiredGroup matches case-insensitively',
    in: { groups: ['POLDER_USERS'] },
    out: { basis: 'default' },
  },
  {
    name: 'surrounding spaces in a session group are ignored',
    in: { groups: ['  Team_Handbook '] },
    out: { basis: 'role', roles: [ref(HANDBOOK)] },
  },
  {
    name: 'admin row missing (database empty) → admin still resolved from config',
    in: { groups: ['Polder_Admins'], roles: [] },
    out: {
      basis: 'admin',
      roles: [{ id: 'admin', label: 'Administrator' }],
      sources: ALL_AGENTS,
      features: ALL_FEATURES,
    },
  },
  {
    name: 'default row missing → requiredGroup gets nothing (fail closed)',
    in: { groups: ['Polder_Users'], roles: [ADMIN, HANDBOOK] },
    out: NONE,
  },
  {
    name: 'the stored admin row cannot narrow the admin role',
    in: {
      groups: ['Polder_Admins'],
      roles: [{ ...ADMIN, sources: [], features: { ...NONE_FEATURES } }],
    },
    out: { basis: 'admin', sources: ALL_AGENTS, features: ALL_FEATURES },
  },
  {
    name: "'all' sources on a custom role grant nothing",
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          sources: 'all',
          features: { ...NONE_FEATURES, localChat: true },
        }),
      ],
    },
    out: { sources: [], features: NONE_FEATURES },
  },
  {
    name: 'flags of a removed feature on a stored role grant nothing',
    in: {
      groups: ['Team_X'],
      roles: [
        role({
          id: 'x',
          groupName: 'Team_X',
          label: 'X',
          features: { localChat: false, documents: false, extra: true } as AccessRoleFeatures,
        }),
      ],
    },
    out: { basis: 'role', features: NONE_FEATURES, unavailable: [] },
  },
];

describe('resolveEffectiveAccess', () => {
  it('has at least 25 cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(25);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const access = resolveEffectiveAccess(input(c.in));
    expect(access).toEqual(expect.objectContaining(c.out));
    // Invariants of every resolution.
    expect(Object.keys(access.features).sort()).toEqual(['documents', 'localChat']);
    if (access.features.documents) expect(access.features.localChat).toBe(true);
  });

  it('does not mutate its input', () => {
    const snapshot = JSON.stringify(input());
    resolveEffectiveAccess(input({ groups: ['Polder_Admins', 'Team_Research', 'Team_Finance'] }));
    expect(JSON.stringify(input())).toBe(snapshot);
  });
});

describe('resolveWithProvenance', () => {
  it('names the roles behind every source and feature', () => {
    const { provenance } = resolveWithProvenance(
      input({ groups: ['Team_Research', 'Team_Finance'] }),
    );
    expect(provenance.sources).toEqual([
      { source: 'confluence', grantedBy: [ref(FINANCE)] },
      { source: 'jira', grantedBy: [ref(RESEARCH)] },
      { source: 'filesystem', grantedBy: [ref(RESEARCH)] },
    ]);
    expect(provenance.features).toEqual([
      { feature: 'localChat', grantedBy: [ref(FINANCE), ref(RESEARCH)] },
      { feature: 'documents', grantedBy: [ref(RESEARCH)] },
    ]);
    expect(provenance.ignored).toEqual([]);
  });

  it('lists dropped grants with the reason', () => {
    const x = role({
      id: 'x',
      groupName: 'Team_X',
      label: 'X',
      sources: ['sharepoint' as AgentSource, 'jira'],
      features: { ...NONE_FEATURES, localChat: true },
    });
    const { provenance } = resolveWithProvenance(input({ groups: ['Team_X'], roles: [x] }));
    expect(provenance.ignored).toEqual([
      { kind: 'source', source: 'sharepoint', reason: 'not_configured', grantedBy: [ref(x)] },
    ]);
    expect(provenance.features.map((f) => f.feature)).toEqual(['localChat']);
  });

  it('lists a granted feature that was switched off', () => {
    const x = role({
      id: 'x',
      groupName: 'Team_X',
      label: 'X',
      features: { ...NONE_FEATURES, documents: true },
    });
    const { access, provenance } = resolveWithProvenance(input({ groups: ['Team_X'], roles: [x] }));
    expect(access.features.documents).toBe(false);
    expect(provenance.features).toEqual([{ feature: 'documents', grantedBy: [ref(x)] }]);
  });

  it('is empty for basis none', () => {
    expect(resolveWithProvenance(input()).provenance).toEqual({
      sources: [],
      features: [],
      ignored: [],
    });
  });
});

describe('admittedVia', () => {
  const base = {
    admission: 'requiredGroupOrRole' as const,
    keycloakEnabled: true,
    requiredGroup: 'Polder_Users',
    adminGroup: 'Polder_Admins',
    roles: [ADMIN, DEFAULT, HANDBOOK, INACTIVE],
  };

  it.each([
    ['adminGroup first', ['Team_Handbook', 'Polder_Admins', 'Polder_Users'], 'admin_group'],
    ['then requiredGroup', ['Team_Handbook', 'polder_users'], 'required_group'],
    ['then an active role', ['team_handbook'], 'role'],
    ['not an inactive role', ['Team_Old'], null],
    ['nothing relevant', ['Domain Users'], null],
    ['no groups', [], null],
  ] as const)('%s', (_name, groups, expected) => {
    expect(admittedVia({ ...base, groups })).toBe(expected);
  });

  it('admission requiredGroup: a role alone does not open the app', () => {
    expect(
      admittedVia({ ...base, admission: 'requiredGroup', groups: ['Team_Handbook'] }),
    ).toBeNull();
    expect(admittedVia({ ...base, admission: 'requiredGroup', groups: ['Polder_Admins'] })).toBe(
      'admin_group',
    );
  });

  it('Keycloak off: no gate', () => {
    expect(admittedVia({ ...base, keycloakEnabled: false, groups: [] })).toBe('required_group');
  });
});

describe('legacyFullAccess', () => {
  it('grants every configured agent and every feature', () => {
    expect(legacyFullAccess({ agents: ['filesystem', 'confluence'] })).toEqual({
      basis: 'default',
      roles: [],
      sources: ['confluence', 'filesystem'],
      features: ALL_FEATURES,
      unavailable: [],
    });
  });
});
