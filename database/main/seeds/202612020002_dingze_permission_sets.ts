import { encodeAuthorizationTitle } from '@nocobase/authorization/core';
import { defineSeed, type SeedDefinition } from '@nocobase/db';

const pageGrant = (id: string) => ({
  resource: { type: 'page', id },
  actions: [{ action: 'access' }],
});

const settingsGrant = (id: string, actions: readonly string[]) => ({
  resource: { type: 'settings', id },
  actions: actions.map((action) => ({ action })),
});

const compositeGrant = (
  id: string,
  actions: Record<string, Record<string, string>>,
) => ({
  resource: { type: 'composite', id },
  actions: Object.entries(actions).map(([action, scopes]) => ({
    action,
    condition: { type: 'composite', scopes },
  })),
});

const PERMISSION_SETS = [
  {
    key: 'dz_consult_admin',
    title: '定责 · 咨询管理员',
    grants: [
      pageGrant('dingze.projects'),
      pageGrant('dingze.sample'),
      pageGrant('dingze.help'),
      pageGrant('dingze.board'),
      pageGrant('dingze.expert'),
      pageGrant('dingze.ops.board'),
      pageGrant('dingze.ops.enterprises'),
      pageGrant('dingze.ops.camps'),
      pageGrant('dingze.ops.team'),
      pageGrant('dingze.ops.methods'),
      settingsGrant('dingze.workflows', ['read', 'manage']),
      compositeGrant('dingze.projects', {
        view: { projects: 'allRecords' },
        create: { projects: 'allRecords' },
        edit: { projects: 'allRecords' },
        archive: { projects: 'allRecords' },
        delete: { projects: 'allRecords' },
        manageMembers: { projects: 'allRecords' },
      }),
      compositeGrant('dingze.artifacts', {
        view: { artifacts: 'allRecords' },
        edit: { artifacts: 'allRecords' },
        transition: { artifacts: 'allRecords' },
        forceTransition: { artifacts: 'allRecords' },
        export: { artifacts: 'allRecords' },
      }),
      compositeGrant('dingze.materials', {
        view: { materials: 'allRecords' },
        upload: { materials: 'allRecords' },
        manage: { materials: 'allRecords' },
      }),
      compositeGrant('dingze.enterprises', {
        view: { enterprises: 'allRecords' },
        provision: { enterprises: 'allRecords' },
        edit: { enterprises: 'allRecords' },
        manageMembers: { enterprises: 'allRecords' },
      }),
      compositeGrant('dingze.camps', {
        view: { camps: 'allRecords' },
        manage: { camps: 'allRecords' },
      }),
      compositeGrant('dingze.expertRequests', {
        view: { expertRequests: 'allRecords' },
        create: { expertRequests: 'allRecords' },
        handle: { expertRequests: 'allRecords' },
      }),
      compositeGrant('dingze.guidanceGaps', {
        view: { guidanceGaps: 'allRecords' },
        report: { guidanceGaps: 'allRecords' },
        review: { guidanceGaps: 'allRecords' },
      }),
    ],
  },
  {
    key: 'dz_ops',
    title: '定责 · 运营管理员',
    grants: [
      pageGrant('dingze.projects'),
      pageGrant('dingze.sample'),
      pageGrant('dingze.help'),
      pageGrant('dingze.expert'),
      pageGrant('dingze.ops.board'),
      pageGrant('dingze.ops.enterprises'),
      pageGrant('dingze.ops.camps'),
      pageGrant('dingze.ops.team'),
      pageGrant('dingze.ops.methods'),
      settingsGrant('dingze.workflows', ['read']),
      compositeGrant('dingze.projects', {
        view: { projects: 'allRecords' },
        create: { projects: 'allRecords' },
        edit: { projects: 'allRecords' },
        archive: { projects: 'allRecords' },
        delete: { projects: 'allRecords' },
        manageMembers: { projects: 'allRecords' },
      }),
      compositeGrant('dingze.artifacts', {
        view: { artifacts: 'allRecords' },
        export: { artifacts: 'allRecords' },
      }),
      compositeGrant('dingze.materials', {
        view: { materials: 'allRecords' },
      }),
      compositeGrant('dingze.enterprises', {
        view: { enterprises: 'allRecords' },
        provision: { enterprises: 'allRecords' },
        edit: { enterprises: 'allRecords' },
        manageMembers: { enterprises: 'allRecords' },
      }),
      compositeGrant('dingze.camps', {
        view: { camps: 'allRecords' },
        manage: { camps: 'allRecords' },
      }),
      compositeGrant('dingze.expertRequests', {
        view: { expertRequests: 'allRecords' },
        handle: { expertRequests: 'allRecords' },
      }),
      compositeGrant('dingze.guidanceGaps', {
        view: { guidanceGaps: 'allRecords' },
        review: { guidanceGaps: 'allRecords' },
      }),
    ],
  },
  {
    key: 'dz_consultant',
    title: '定责 · 咨询师',
    grants: [
      pageGrant('dingze.projects'),
      pageGrant('dingze.sample'),
      pageGrant('dingze.help'),
      pageGrant('dingze.board'),
      pageGrant('dingze.expert'),
      compositeGrant('dingze.projects', {
        view: { projects: 'allRecords' },
      }),
      compositeGrant('dingze.artifacts', {
        view: { artifacts: 'allRecords' },
        edit: { artifacts: 'allRecords' },
        transition: { artifacts: 'allRecords' },
        export: { artifacts: 'allRecords' },
      }),
      compositeGrant('dingze.materials', {
        view: { materials: 'allRecords' },
        upload: { materials: 'allRecords' },
        manage: { materials: 'allRecords' },
      }),
      compositeGrant('dingze.expertRequests', {
        view: { expertRequests: 'allRecords' },
        handle: { expertRequests: 'allRecords' },
      }),
      compositeGrant('dingze.guidanceGaps', {
        report: { guidanceGaps: 'allRecords' },
      }),
    ],
  },
  {
    key: 'dz_ent_admin',
    title: '定责 · 企业管理员',
    grants: [
      pageGrant('dingze.projects'),
      pageGrant('dingze.sample'),
      pageGrant('dingze.help'),
      pageGrant('dingze.enterprise'),
      pageGrant('dingze.expert'),
      compositeGrant('dingze.projects', {
        view: { projects: 'allRecords' },
        create: { projects: 'allRecords' },
        archive: { projects: 'allRecords' },
        delete: { projects: 'allRecords' },
        manageMembers: { projects: 'allRecords' },
      }),
      compositeGrant('dingze.artifacts', {
        view: { artifacts: 'allRecords' },
        edit: { artifacts: 'allRecords' },
        transition: { artifacts: 'allRecords' },
        export: { artifacts: 'allRecords' },
      }),
      compositeGrant('dingze.materials', {
        view: { materials: 'allRecords' },
        upload: { materials: 'allRecords' },
        manage: { materials: 'allRecords' },
      }),
      compositeGrant('dingze.enterprises', {
        view: { enterprises: 'allRecords' },
        manageMembers: { enterprises: 'allRecords' },
      }),
      compositeGrant('dingze.expertRequests', {
        view: { expertRequests: 'allRecords' },
        create: { expertRequests: 'allRecords' },
      }),
    ],
  },
  {
    key: 'dz_ent_member',
    title: '定责 · 企业成员',
    grants: [
      pageGrant('dingze.projects'),
      pageGrant('dingze.sample'),
      pageGrant('dingze.help'),
      pageGrant('dingze.expert'),
      compositeGrant('dingze.projects', {
        view: { projects: 'allRecords' },
      }),
      compositeGrant('dingze.artifacts', {
        view: { artifacts: 'allRecords' },
        edit: { artifacts: 'allRecords' },
        transition: { artifacts: 'allRecords' },
        export: { artifacts: 'allRecords' },
      }),
      compositeGrant('dingze.materials', {
        view: { materials: 'allRecords' },
        upload: { materials: 'allRecords' },
      }),
      compositeGrant('dingze.expertRequests', {
        view: { expertRequests: 'allRecords' },
        create: { expertRequests: 'allRecords' },
      }),
    ],
  },
] as const;

/**
 * Self-contained idempotent seed for the five Dingze business permission sets.
 * Preserves existing administrator modifications and never widens `member` or `authenticated:*`.
 */
const seed: SeedDefinition = defineSeed({
  name: '202612020002_dingze_permission_sets',
  transaction: true,

  async run({ query }) {
    const now = new Date();
    for (const set of PERMISSION_SETS) {
      const existing = await query
        .selectFrom('authorizationPermissionSets')
        .select('id')
        .where('key', '=', set.key)
        .executeTakeFirst();
      if (existing) continue;

      await query
        .insertInto('authorizationPermissionSets')
        .values({
          id: set.key,
          key: set.key,
          title: encodeAuthorizationTitle(set.title),
          grants: JSON.stringify(set.grants),
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  },
});

export default seed;
