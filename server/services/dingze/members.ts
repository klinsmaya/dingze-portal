import { asStr } from './types.js';
import type { DatabaseConnection } from '@nocobase/db';

import {
  ASSIGNABLE_PROJECT_ROLES,
  type MemberTier,
  type ProjectRole,
  accountKind,
  assignableRoles,
  lastLeadRemoved,
  memberChangeBlocked,
  memberManagerTier,
  normalizeProjectRole,
  roleFitsAccount,
  roleMismatchReason,
} from '@dingze/shared';
import {
  type ProjectRow,
  addUsersToEnterprise,
  isEnterpriseMember,
  loadEnterpriseScope,
  loadProjectContext,
  normalizeProjectRow,
  requireOps,
  rolesByUserIds,
  systemAccess,
  userEnterpriseIds,
  userRoleNames,
} from './access.js';
import {
  accountFactsOf,
  patchAccount,
  setAccountDepartment,
} from './accounts.js';
import { notify, notifyAssignment, projectMemberIds } from './notify.js';
import { type CreateUserInput, audit, insertUser } from './ops.js';
import {
  DZ_SYSTEM_ROLES,
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  ENTERPRISE_SIDE_ROLES,
  NEUTRAL_SYSTEM_ROLES,
  PRIVILEGED_SYSTEM_ROLES,
  SYSTEM_ROLES,
  positiveId,
  requireCallerUserId,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

export interface MemberInput {
  userId: string;
  projectRole: ProjectRole;
  orgUnitId?: number;
}

export function parseMembers(value: unknown): MemberInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new DingzeError(400, '成员格式不正确', 'INVALID_ARGUMENT');
  }
  const byUser = new Map<string, MemberInput>();
  for (const m of value as Record<string, unknown>[]) {
    const userId = asStr(m?.userId ?? '').trim();
    if (!userId) throw new DingzeError(400, '成员缺少用户', 'INVALID_ARGUMENT');
    const projectRole = normalizeProjectRole(asStr(m?.projectRole ?? ''));
    if (!projectRole || !ASSIGNABLE_PROJECT_ROLES.includes(projectRole)) {
      throw new DingzeError(400, '项目角色不正确', 'INVALID_ARGUMENT');
    }
    byUser.set(userId, {
      userId,
      projectRole,
      orgUnitId: m.orgUnitId ? Number(m.orgUnitId) : undefined,
    });
  }
  return [...byUser.values()];
}

export async function upsertMembers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: number,
  list: MemberInput[],
  conn: DatabaseConnection,
  actorId?: string,
): Promise<void> {
  if (!list.length) return;
  const rawProject = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (!rawProject) {
    throw new DingzeError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  }
  const project = normalizeProjectRow(rawProject);
  const enterpriseId = project.enterpriseId;
  const byId = actorId ?? requireCallerUserId(caller);
  const userIds = list.map((m) => m.userId);

  const [users, roleMap, accounts, units, entMembers] = await Promise.all([
    usersByIds(deps, userIds, conn),
    rolesByUserIds(deps, userIds, conn),
    accountFactsOf(deps, userIds, conn),
    conn.query
      .selectFrom('dz_org_units')
      .select('id')
      .where('enterpriseId', '=', enterpriseId)
      .execute(),
    conn.query
      .selectFrom('dz_enterprise_members')
      .select('userId')
      .where('enterpriseId', '=', enterpriseId)
      .where('userId', 'in', userIds)
      .execute(),
  ]);
  const unitIds = new Set(units.map((u) => Number(u.id)));
  const inEnt = new Set(entMembers.map((m) => String(m.userId)));

  const added: { userId: string; projectRole: ProjectRole; isNew: boolean }[] =
    [];
  const now = new Date();
  for (const m of list) {
    const user = users.get(m.userId);
    if (!user) {
      throw new DingzeError(400, '成员里有不存在的账号', 'USER_NOT_FOUND');
    }
    const roles = roleMap.get(m.userId) ?? [];
    if (!roleFitsAccount(m.projectRole, roles)) {
      throw new DingzeError(
        400,
        roleMismatchReason(m.projectRole, user.name || user.username),
        'ROLE_MISMATCH',
      );
    }
    const account = accounts.get(m.userId)!;
    const enterpriseSide = m.projectRole !== 'consultant';
    if (enterpriseSide) {
      const belongsHere =
        inEnt.has(m.userId) || account.enterpriseId === enterpriseId;
      if (
        !belongsHere ||
        (account.enterpriseId != null && account.enterpriseId !== enterpriseId)
      ) {
        throw new DingzeError(
          400,
          `${user.name || user.username} 不是本企业的账号`,
          'FOREIGN_ACCOUNT',
        );
      }
      if (m.orgUnitId && !unitIds.has(m.orgUnitId)) {
        throw new DingzeError(400, '部门不属于本企业', 'INVALID_ARGUMENT');
      }
    }
    const existing = await conn.query
      .selectFrom('dz_project_members')
      .select(['id'])
      .where('projectId', '=', projectId)
      .where('userId', '=', m.userId)
      .executeTakeFirst();
    if (!existing && account.disabled) {
      throw new DingzeError(
        400,
        `${user.name || user.username} 的账号已停用，恢复后才能加进项目`,
        'ACCOUNT_DISABLED',
      );
    }

    let orgUnitId: number | null = null;
    if (enterpriseSide) {
      orgUnitId =
        account.orgUnitId && unitIds.has(account.orgUnitId)
          ? account.orgUnitId
          : null;
      if (m.orgUnitId && m.orgUnitId !== orgUnitId) {
        orgUnitId = m.orgUnitId;
        await setAccountDepartment(
          deps,
          enterpriseId,
          m.userId,
          orgUnitId,
          byId,
          conn,
        );
      } else if (account.enterpriseId !== enterpriseId) {
        await patchAccount(deps, m.userId, { enterpriseId }, byId, conn);
      }
    }

    added.push({
      userId: m.userId,
      projectRole: m.projectRole,
      isNew: !existing,
    });
    if (existing) {
      await conn.query
        .updateTable('dz_project_members')
        .set({
          projectRole: m.projectRole,
          orgUnitId,
          updatedById: byId,
          updatedAt: now,
        })
        .where('id', '=', Number(existing.id))
        .execute();
    } else {
      await conn.query
        .insertInto('dz_project_members')
        .values({
          projectId,
          userId: m.userId,
          projectRole: m.projectRole,
          orgUnitId,
          spaceName: project.spaceName,
          createdById: byId,
          updatedById: byId,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  }
  await addUsersToEnterprise(deps, enterpriseId, userIds, byId, conn);
  await notifyAssignment(deps, caller, project, added, conn);
}

interface MemberScope {
  project: ProjectRow;
  tier: MemberTier;
}

async function loadMemberScope(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: unknown,
): Promise<MemberScope> {
  const userId = requireCallerUserId(caller);
  const access = await systemAccess(deps, caller);
  const id = positiveId(projectId, '项目');
  const conn = deps.db.connection();
  const raw = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();
  if (!raw) throw new DingzeError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  const project = normalizeProjectRow(raw);
  const allowedEnts = await userEnterpriseIds(deps, caller, access, conn);
  if (!allowedEnts.includes(project.enterpriseId)) {
    throw new DingzeError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  }
  const membership = await conn.query
    .selectFrom('dz_project_members')
    .select('projectRole')
    .where('projectId', '=', id)
    .where('userId', '=', userId)
    .executeTakeFirst();
  const tier = memberManagerTier({
    isOps: access.isOps,
    isEntAdmin: access.isEntAdmin,
    projectRole: normalizeProjectRole(membership?.projectRole),
  });
  if (!tier) {
    throw new DingzeError(
      403,
      '只有运营管理员、本企业管理员或企业项目负责人可以管理项目成员',
      'FORBIDDEN',
    );
  }
  if (!access.isOps) {
    const ent = await conn.query
      .selectFrom('dz_enterprises')
      .select('status')
      .where('id', '=', project.enterpriseId)
      .executeTakeFirst();
    if (ent?.status === 'suspended') {
      throw new DingzeError(
        403,
        '该企业已停用，请联系咨询机构',
        'ENTERPRISE_SUSPENDED',
      );
    }
  }
  return { project, tier };
}

interface CurrentMember {
  id: number;
  userId: string;
  projectRole: ProjectRole;
}

async function currentMembers(
  deps: DingzeDeps,
  projectId: number,
  connection?: DatabaseConnection,
): Promise<CurrentMember[]> {
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_project_members')
    .select(['id', 'userId', 'projectRole'])
    .where('projectId', '=', projectId)
    .execute();
  const out: CurrentMember[] = [];
  for (const row of rows) {
    const projectRole = normalizeProjectRole(String(row.projectRole));
    if (projectRole) {
      out.push({
        id: Number(row.id),
        userId: String(row.userId),
        projectRole,
      });
    }
  }
  return out;
}

async function notifyLeadChange(
  deps: DingzeDeps,
  caller: DingzeCaller,
  project: ProjectRow,
  before: { userId: string; projectRole: ProjectRole }[],
  after: { userId: string; projectRole: ProjectRole }[],
): Promise<void> {
  const leads = (rows: { userId: string; projectRole: ProjectRole }[]) =>
    rows
      .filter((m) => m.projectRole === 'ent_lead')
      .map((m) => m.userId)
      .sort();
  const nowLeads = leads(after);
  if (leads(before).join(',') === nowLeads.join(',')) return;
  const users = await usersByIds(deps, nowLeads);
  const names =
    nowLeads.map((id) => userDisplayName(users, id)).join('、') || '暂时没有';
  await notify(deps, caller, {
    projectId: project.id,
    spaceName: project.spaceName,
    userIds: await projectMemberIds(deps, project.id, ['consultant']),
    kind: 'lead_changed',
    title: `项目「${project.name}」的企业项目负责人有变动`,
    content: `现在的企业项目负责人：${names}。定版、提交复核由企业项目负责人操作。`,
    link: `/projects/${project.id}/overview`,
  }).catch(() => undefined);
}

export async function setProjectMembers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: unknown,
  input: unknown,
) {
  const { project, tier } = await loadMemberScope(deps, caller, projectId);
  const list = parseMembers(input);
  if (!list.length) return { ok: true };
  const before = await currentMembers(deps, project.id);
  const roleOf = new Map(before.map((m) => [m.userId, m.projectRole]));
  for (const m of list) {
    const blocked = memberChangeBlocked(
      tier,
      roleOf.get(m.userId) ?? null,
      m.projectRole,
    );
    if (blocked) throw new DingzeError(403, blocked, 'FORBIDDEN');
  }
  const changed = new Map(list.map((m) => [m.userId, m.projectRole]));
  const after = [
    ...before
      .filter((m) => !changed.has(m.userId))
      .map((m) => ({ userId: m.userId, projectRole: m.projectRole })),
    ...list.map((m) => ({ userId: m.userId, projectRole: m.projectRole })),
  ];
  if (lastLeadRemoved(before, after)) {
    throw new DingzeError(
      409,
      '项目至少要有一位企业项目负责人，请先指定新的负责人',
      'LAST_LEAD_REQUIRED',
    );
  }
  await deps.db.transaction(async (conn) => {
    await upsertMembers(deps, caller, project.id, list, conn);
    await audit(
      deps,
      caller,
      project.spaceName,
      'project.setMembers',
      {
        projectId: project.id,
        tier,
        members: list.map((m) => ({
          userId: m.userId,
          projectRole: m.projectRole,
        })),
      },
      conn,
    );
  });
  await notifyLeadChange(deps, caller, project, before, after);
  return { ok: true };
}

export async function removeProjectMember(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { projectId: number; userId: string },
) {
  const { project, tier } = await loadMemberScope(
    deps,
    caller,
    input.projectId,
  );
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少用户', 'INVALID_ARGUMENT');
  const before = await currentMembers(deps, project.id);
  const member = before.find((m) => m.userId === userId);
  const conn = deps.db.connection();
  if (!member) {
    const stale = await conn.query
      .selectFrom('dz_project_members')
      .select('id')
      .where('projectId', '=', project.id)
      .where('userId', '=', userId)
      .executeTakeFirst();
    if (!stale) {
      throw new DingzeError(404, '该账号不是项目成员', 'NOT_FOUND');
    }
    await conn.query
      .deleteFrom('dz_project_members')
      .where('id', '=', Number(stale.id))
      .execute();
    return { ok: true };
  }
  const blocked = memberChangeBlocked(tier, member.projectRole, null);
  if (blocked) throw new DingzeError(403, blocked, 'FORBIDDEN');
  const after = before.filter((m) => m.userId !== userId);
  if (lastLeadRemoved(before, after)) {
    throw new DingzeError(
      409,
      '项目至少要有一位企业项目负责人，请先指定新的负责人',
      'LAST_LEAD_REQUIRED',
    );
  }
  if (
    member.projectRole === 'consultant' &&
    project.service !== 'self' &&
    !after.some((m) => m.projectRole === 'consultant')
  ) {
    throw new DingzeError(
      409,
      '陪跑项目至少需要一位咨询师：先分派新的咨询师，或把服务方式改为自助',
      'LAST_CONSULTANT_REQUIRED',
    );
  }
  await conn.query
    .deleteFrom('dz_project_members')
    .where('id', '=', member.id)
    .execute();
  await audit(deps, caller, project.spaceName, 'project.removeMember', {
    projectId: project.id,
    userId,
    tier,
  });
  await notifyLeadChange(deps, caller, project, before, after);
  return { ok: true };
}

export async function projectMembers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: unknown,
) {
  const pc = await loadProjectContext(deps, caller, projectId);
  const id = pc.project.id;
  const enterpriseId = pc.enterpriseId;
  const tier = memberManagerTier({
    isOps: pc.access.isOps,
    isEntAdmin: pc.access.isEntAdmin,
    projectRole: pc.joined ? pc.projectRole : null,
  });
  const conn = deps.db.connection();
  const [rows, units] = await Promise.all([
    conn.query
      .selectFrom('dz_project_members')
      .selectAll()
      .where('projectId', '=', id)
      .orderBy('id', 'asc')
      .execute(),
    conn.query
      .selectFrom('dz_org_units')
      .select(['id', 'name', 'parentId'])
      .where('enterpriseId', '=', enterpriseId)
      .orderBy('sort', 'asc')
      .orderBy('id', 'asc')
      .execute(),
  ]);
  const memberUsers = await usersByIds(
    deps,
    rows.map((r) => String(r.userId)),
    conn,
  );
  const members = rows
    .map((r) => {
      const uid = String(r.userId);
      const u = memberUsers.get(uid);
      return {
        userId: uid,
        projectRole: normalizeProjectRole(String(r.projectRole)),
        orgUnitId: r.orgUnitId != null ? Number(r.orgUnitId) : null,
        nickname: u ? u.name || u.username : '',
        username: u?.username ?? '',
      };
    })
    .filter((m) => Boolean(m.projectRole));
  const memberIdSet = new Set(members.map((m) => m.userId));

  let candidates: {
    id: string;
    nickname: string;
    username: string;
    kind: string;
    orgUnitId: number | null;
  }[] = [];
  if (tier) {
    const entMembers = await conn.query
      .selectFrom('dz_enterprise_members')
      .select('userId')
      .where('enterpriseId', '=', enterpriseId)
      .execute();
    const candidateIds = [
      ...new Set(entMembers.map((m) => String(m.userId))),
    ].filter((uid) => !memberIdSet.has(uid));
    const [candUsers, roleMap, accounts] = await Promise.all([
      usersByIds(deps, candidateIds, conn),
      rolesByUserIds(deps, candidateIds, conn),
      accountFactsOf(deps, candidateIds, conn),
    ]);
    const kinds =
      tier === 'ops' ? ['enterprise', 'consulting'] : ['enterprise'];
    candidates = candidateIds
      .map((uid) => {
        const u = candUsers.get(uid);
        if (!u) return null;
        const kind = accountKind(roleMap.get(uid) ?? []);
        const acc = accounts.get(uid);
        const disabled = Boolean(acc?.disabled);
        const foreign = (acc?.enterpriseId ?? enterpriseId) !== enterpriseId;
        if (
          !kinds.includes(kind) ||
          disabled ||
          (kind === 'enterprise' && foreign)
        ) {
          return null;
        }
        return {
          id: uid,
          nickname: u.name || u.username,
          username: u.username,
          kind,
          orgUnitId: acc?.orgUnitId ?? null,
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
  }

  return {
    projectId: id,
    enterpriseId,
    projectName: pc.project.name,
    service: pc.project.service,
    tier,
    assignable: assignableRoles(tier),
    members,
    candidates,
    orgUnits: units.map((u) => ({
      id: Number(u.id),
      name: String(u.name),
      parentId: u.parentId != null ? Number(u.parentId) : null,
    })),
  };
}

export interface OpenAccountInput extends CreateUserInput {
  projectIds?: number[];
  orgUnitId?: number | null;
  dept?: string;
}

async function resolveUnit(
  deps: DingzeDeps,
  enterpriseId: number,
  input: { orgUnitId?: number | null; dept?: string },
  connection?: DatabaseConnection,
): Promise<number | null> {
  const conn = connection ?? deps.db.connection();
  if (input.orgUnitId) {
    const unit = await conn.query
      .selectFrom('dz_org_units')
      .select('id')
      .where('id', '=', Number(input.orgUnitId))
      .where('enterpriseId', '=', enterpriseId)
      .executeTakeFirst();
    if (!unit) {
      throw new DingzeError(400, '部门不属于本企业', 'INVALID_ARGUMENT');
    }
    return Number(unit.id);
  }
  const name = String(input.dept ?? '').trim();
  if (!name) return null;
  const unit = await conn.query
    .selectFrom('dz_org_units')
    .select('id')
    .where('name', '=', name)
    .where('enterpriseId', '=', enterpriseId)
    .executeTakeFirst();
  if (!unit) {
    throw new DingzeError(
      400,
      `组织里没有部门「${name}」，先在项目“资料 › 组织与职责”里建好，或把这一格留空`,
      'INVALID_ARGUMENT',
    );
  }
  return Number(unit.id);
}

async function joinableProjects(
  deps: DingzeDeps,
  enterpriseId: number,
  projectIds: unknown,
  connection?: DatabaseConnection,
) {
  const ids = Array.isArray(projectIds)
    ? [...new Set(projectIds.map(Number))].filter(
        (n) => Number.isInteger(n) && n > 0,
      )
    : [];
  if (!ids.length) return [];
  const conn = connection ?? deps.db.connection();
  const projects = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('id', 'in', ids)
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  if (projects.length !== ids.length) {
    throw new DingzeError(
      400,
      '选的项目里有不属于这家企业的',
      'INVALID_ARGUMENT',
    );
  }
  if (projects.some((p) => String(p.status) === 'archived')) {
    throw new DingzeError(
      400,
      '已归档的项目不能加人，先恢复项目',
      'PROJECT_ARCHIVED',
    );
  }
  return projects.map((p) => normalizeProjectRow(p as Record<string, unknown>));
}

export async function createUser(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: OpenAccountInput,
) {
  const systemRole = String(input.systemRole ?? '');
  if (!DZ_SYSTEM_ROLES.includes(systemRole)) {
    throw new DingzeError(400, '系统角色不正确', 'INVALID_ARGUMENT');
  }
  const enterpriseSide = ENTERPRISE_SIDE_ROLES.includes(systemRole);
  const scope = input.enterpriseId
    ? await loadEnterpriseScope(deps, caller, input.enterpriseId, true)
    : null;
  const access = scope?.access ?? (await systemAccess(deps, caller));
  if (!scope) requireOps(access);
  if (scope?.asEntAdmin && systemRole !== SYSTEM_ROLES.entMember) {
    throw new DingzeError(
      403,
      '企业管理员只能为本企业开通企业成员账号',
      'FORBIDDEN',
    );
  }
  if (enterpriseSide && !scope) {
    throw new DingzeError(
      400,
      '企业管理员、企业成员的账号要在企业里开通',
      'INVALID_ARGUMENT',
    );
  }
  if (PRIVILEGED_SYSTEM_ROLES.includes(systemRole) && !access.isConsultAdmin) {
    throw new DingzeError(
      403,
      '只有咨询管理员可以开通运营管理员或咨询管理员',
      'FORBIDDEN',
    );
  }

  const enterpriseId = scope?.enterpriseId ?? null;
  const orgUnitId =
    enterpriseSide && enterpriseId
      ? await resolveUnit(deps, enterpriseId, input)
      : null;
  const projects =
    enterpriseSide && enterpriseId
      ? await joinableProjects(deps, enterpriseId, input.projectIds)
      : [];

  const created = await insertUser(
    deps,
    caller,
    { ...input, systemRole },
    enterpriseId,
    { enterpriseId, orgUnitId },
  );

  if (projects.length) {
    await deps.db.transaction(async (conn) => {
      for (const project of projects) {
        await upsertMembers(
          deps,
          caller,
          project.id,
          [{ userId: created.user.id, projectRole: 'member' }],
          conn,
        );
      }
    });
  }
  return { ...created, projectIds: projects.map((p) => p.id) };
}

export interface AccountRow {
  nickname: string;
  username: string;
  phone?: string;
  email?: string;
  dept?: string;
}

export async function createUsers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; projectIds?: number[]; rows: AccountRow[] },
) {
  const scope = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    true,
  );
  const enterpriseId = scope.enterpriseId;
  const projects = await joinableProjects(deps, enterpriseId, input.projectIds);
  const projectIds = projects.map((p) => p.id);
  const rows = Array.isArray(input.rows) ? input.rows.slice(0, 100) : [];
  if (!rows.length) {
    throw new DingzeError(400, '名单是空的', 'INVALID_ARGUMENT');
  }
  const results = [];
  const conn0 = deps.db.connection();
  for (const row of rows) {
    const username = String(row?.username ?? '').trim();
    try {
      const existing = username
        ? await conn0.query
            .selectFrom('user')
            .select(['id', 'name', 'username'])
            .where('username', '=', username)
            .executeTakeFirst()
        : undefined;
      if (!existing) {
        const created = await createUser(deps, caller, {
          username,
          nickname: row.nickname,
          phone: row.phone,
          email: row.email,
          dept: row.dept,
          systemRole: SYSTEM_ROLES.entMember,
          enterpriseId,
          projectIds,
        });
        results.push({
          ok: true,
          nickname: row.nickname,
          username,
          role: 'member' as ProjectRole,
          initialPassword: created.initialPassword,
          existed: false,
        });
        continue;
      }
      const uid = String(existing.id);
      const roles = await userRoleNames(deps, uid);
      if (
        !(await isEnterpriseMember(deps, enterpriseId, uid)) ||
        accountKind(roles) !== 'enterprise'
      ) {
        throw new DingzeError(
          409,
          `登录名 ${username} 已被别的账号使用`,
          'USERNAME_TAKEN',
        );
      }
      const orgUnitId = await resolveUnit(deps, enterpriseId, {
        dept: row.dept,
      });
      await deps.db.transaction(async (conn) => {
        if (orgUnitId) {
          await setAccountDepartment(
            deps,
            enterpriseId,
            uid,
            orgUnitId,
            requireCallerUserId(caller),
            conn,
          );
        }
        for (const projectId of projectIds) {
          const already = await conn.query
            .selectFrom('dz_project_members')
            .select('id')
            .where('projectId', '=', projectId)
            .where('userId', '=', uid)
            .executeTakeFirst();
          if (!already) {
            await upsertMembers(
              deps,
              caller,
              projectId,
              [{ userId: uid, projectRole: 'member' }],
              conn,
            );
          }
        }
      });
      results.push({
        ok: true,
        nickname: asStr(existing.name || row.nickname),
        username,
        role: 'member' as ProjectRole,
        initialPassword: null,
        existed: true,
      });
    } catch (error) {
      results.push({
        ok: false,
        nickname: row?.nickname,
        username,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await audit(deps, caller, scope.spaceName, 'user.createBatch', {
    enterpriseId,
    projectIds,
    total: rows.length,
    failed: results.filter((r) => !r.ok).length,
  });
  return { results };
}

async function activeAdminIds(
  deps: DingzeDeps,
  enterpriseId: number,
): Promise<string[]> {
  const conn = deps.db.connection();
  const members = await conn.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const uids = [...new Set(members.map((m) => String(m.userId)))];
  if (!uids.length) return [];
  const [roleMap, accounts] = await Promise.all([
    rolesByUserIds(deps, uids, conn),
    accountFactsOf(deps, uids, conn),
  ]);
  return uids.filter(
    (id) =>
      (roleMap.get(id) ?? []).includes(SYSTEM_ROLES.entAdmin) &&
      !accounts.get(id)?.disabled,
  );
}

export async function addEnterpriseMembers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; userIds: string[] },
) {
  const { enterpriseId, spaceName } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    false,
  );
  const userIds = [
    ...new Set((input.userIds ?? []).map((x) => String(x).trim())),
  ].filter(Boolean);
  if (!userIds.length) {
    throw new DingzeError(400, '请选择咨询师', 'INVALID_ARGUMENT');
  }
  const [users, roleMap] = await Promise.all([
    usersByIds(deps, userIds),
    rolesByUserIds(deps, userIds),
  ]);
  if (users.size !== userIds.length) {
    throw new DingzeError(400, '选的账号里有不存在的', 'USER_NOT_FOUND');
  }
  for (const uid of userIds) {
    if (accountKind(roleMap.get(uid) ?? []) !== 'consulting') {
      const u = users.get(uid)!;
      throw new DingzeError(
        400,
        `${u.name || u.username} 不是咨询方账号。企业的账号只属于一家企业，请在企业里直接开通`,
        'ROLE_MISMATCH',
      );
    }
  }
  await addUsersToEnterprise(
    deps,
    enterpriseId,
    userIds,
    requireCallerUserId(caller),
  );
  await audit(deps, caller, spaceName, 'enterprise.addMembers', { userIds });
  return { ok: true };
}

export async function removeEnterpriseMember(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; userId: string },
) {
  const { enterpriseId, spaceName } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    false,
  );
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少用户', 'INVALID_ARGUMENT');
  if (userId === requireCallerUserId(caller)) {
    throw new DingzeError(400, '不能把自己移出企业', 'INVALID_ARGUMENT');
  }
  if (!(await isEnterpriseMember(deps, enterpriseId, userId))) {
    throw new DingzeError(404, '该账号不在本企业', 'NOT_FOUND');
  }
  const roles = await userRoleNames(deps, userId);
  const conn0 = deps.db.connection();
  const projects = await conn0.query
    .selectFrom('dz_projects')
    .select(['id', 'name'])
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const projectIds = projects.map((p) => Number(p.id));
  const memberships = projectIds.length
    ? await conn0.query
        .selectFrom('dz_project_members')
        .select(['id', 'projectId', 'projectRole'])
        .where('userId', '=', userId)
        .where('projectId', 'in', projectIds)
        .execute()
    : [];
  for (const m of memberships) {
    if (normalizeProjectRole(String(m.projectRole)) !== 'ent_lead') continue;
    const otherLeads = await conn0.query
      .selectFrom('dz_project_members')
      .select('id')
      .where('projectId', '=', Number(m.projectId))
      .where('projectRole', '=', 'ent_lead')
      .where('userId', '!=', userId)
      .execute();
    if (!otherLeads.length) {
      const proj = projects.find((p) => Number(p.id) === Number(m.projectId));
      throw new DingzeError(
        409,
        `请先给项目「${asStr(proj?.name ?? '')}」换一位企业项目负责人`,
        'LAST_LEAD_REQUIRED',
      );
    }
  }
  const isStaff = roles.some((r) => PRIVILEGED_SYSTEM_ROLES.includes(r));
  await deps.db.transaction(async (conn) => {
    if (memberships.length) {
      await conn.query
        .deleteFrom('dz_project_members')
        .where(
          'id',
          'in',
          memberships.map((m) => Number(m.id)),
        )
        .execute();
    }
    if (!isStaff) {
      await conn.query
        .deleteFrom('dz_enterprise_members')
        .where('enterpriseId', '=', enterpriseId)
        .where('userId', '=', userId)
        .execute();
    }
    if (accountKind(roles) === 'enterprise') {
      await patchAccount(
        deps,
        userId,
        { enterpriseId: null, orgUnitId: null },
        requireCallerUserId(caller),
        conn,
      );
    }
    await audit(
      deps,
      caller,
      spaceName,
      'enterprise.removeMember',
      { userId, projects: memberships.length },
      conn,
    );
  });
  return { ok: true, projects: memberships.length };
}

export async function setEnterpriseAdmin(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; userId: string; admin: boolean },
) {
  const { enterpriseId, spaceName } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    false,
  );
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少用户', 'INVALID_ARGUMENT');
  if (!(await isEnterpriseMember(deps, enterpriseId, userId))) {
    throw new DingzeError(404, '该账号不在本企业', 'NOT_FOUND');
  }
  const roles = await userRoleNames(deps, userId);
  if (accountKind(roles) !== 'enterprise') {
    throw new DingzeError(
      400,
      '该账号不是本企业的账号，不能设为企业管理员',
      'ROLE_MISMATCH',
    );
  }
  const admin = input.admin === true;
  const isAdmin = roles.includes(SYSTEM_ROLES.entAdmin);
  if (admin === isAdmin) return { ok: true };
  if (!admin) {
    const rest = (await activeAdminIds(deps, enterpriseId)).filter(
      (id) => id !== userId,
    );
    if (!rest.length) {
      throw new DingzeError(
        409,
        '企业至少要有一位企业管理员，请先把另一位成员设为企业管理员',
        'LAST_ADMIN_REQUIRED',
      );
    }
  }
  const nextRoles = roles
    .filter((r) => r !== SYSTEM_ROLES.entAdmin && r !== SYSTEM_ROLES.entMember)
    .concat(admin ? SYSTEM_ROLES.entAdmin : SYSTEM_ROLES.entMember);
  await deps.users.update(userId, { roleScopes: { app: nextRoles } });
  await audit(
    deps,
    caller,
    spaceName,
    admin ? 'enterprise.grantAdmin' : 'enterprise.revokeAdmin',
    { userId },
  );
  return { ok: true };
}

export async function setMemberDepartment(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; userId: string; orgUnitId: number | null },
) {
  const { enterpriseId, spaceName } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    true,
  );
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少成员', 'INVALID_ARGUMENT');
  if (!(await isEnterpriseMember(deps, enterpriseId, userId))) {
    throw new DingzeError(404, '该账号不在本企业', 'NOT_FOUND');
  }
  const roles = await userRoleNames(deps, userId);
  if (accountKind(roles) !== 'enterprise') {
    throw new DingzeError(
      400,
      '该账号不是本企业的账号，没有所属部门',
      'ROLE_MISMATCH',
    );
  }
  const orgUnitId = input.orgUnitId
    ? await resolveUnit(deps, enterpriseId, { orgUnitId: input.orgUnitId })
    : null;
  const updated = await deps.db.transaction(async (conn) => {
    const count = await setAccountDepartment(
      deps,
      enterpriseId,
      userId,
      orgUnitId,
      requireCallerUserId(caller),
      conn,
    );
    await audit(
      deps,
      caller,
      spaceName,
      'member.setDepartment',
      { userId, orgUnitId, projects: count },
      conn,
    );
    return count;
  });
  return { updated };
}

export async function setAccountDisabled(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId?: number; userId: string; disabled: boolean },
) {
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少用户', 'INVALID_ARGUMENT');
  const actorId = requireCallerUserId(caller);
  const disabled = input.disabled === true;
  if (userId === actorId) {
    throw new DingzeError(400, '不能停用自己的账号', 'INVALID_ARGUMENT');
  }
  let spaceName: string | null = null;
  let roles: string[];
  if (input.enterpriseId) {
    const scope = await loadEnterpriseScope(
      deps,
      caller,
      input.enterpriseId,
      true,
    );
    spaceName = scope.spaceName;
    if (!(await isEnterpriseMember(deps, scope.enterpriseId, userId))) {
      throw new DingzeError(404, '该账号不在本企业', 'NOT_FOUND');
    }
    roles = await userRoleNames(deps, userId);
    if (
      scope.asEntAdmin &&
      roles.some(
        (name) =>
          name !== SYSTEM_ROLES.entMember &&
          !NEUTRAL_SYSTEM_ROLES.includes(name),
      )
    ) {
      throw new DingzeError(
        403,
        '企业管理员只能停用、恢复企业成员的账号',
        'FORBIDDEN',
      );
    }
    if (
      roles.some((name) => PRIVILEGED_SYSTEM_ROLES.includes(name)) &&
      !scope.access.isConsultAdmin
    ) {
      throw new DingzeError(
        403,
        '只有咨询管理员可以停用管理员的账号',
        'FORBIDDEN',
      );
    }
    if (disabled && roles.includes(SYSTEM_ROLES.entAdmin)) {
      const rest = (await activeAdminIds(deps, scope.enterpriseId)).filter(
        (id) => id !== userId,
      );
      if (!rest.length) {
        throw new DingzeError(
          409,
          '企业至少要有一位能用的企业管理员，请先把另一位成员设为企业管理员',
          'LAST_ADMIN_REQUIRED',
        );
      }
    }
  } else {
    const access = await systemAccess(deps, caller);
    requireOps(access);
    const existing = await deps.userAdmin.get(userId);
    if (!existing) throw new DingzeError(404, '用户不存在', 'USER_NOT_FOUND');
    roles = await userRoleNames(deps, userId);
    if (
      roles.some((name) => PRIVILEGED_SYSTEM_ROLES.includes(name)) &&
      !access.isConsultAdmin
    ) {
      throw new DingzeError(
        403,
        '只有咨询管理员可以停用管理员的账号',
        'FORBIDDEN',
      );
    }
  }
  if (
    roles.some(
      (name) =>
        !DZ_SYSTEM_ROLES.includes(name) && !NEUTRAL_SYSTEM_ROLES.includes(name),
    )
  ) {
    throw new DingzeError(
      403,
      '这个账号不是定责平台账号，请到系统管理里处理',
      'FORBIDDEN',
    );
  }

  // Enforce at NocoBase 3's Better Auth level (blocks login & revokes active sessions/realtime).
  if (disabled) await deps.userAdmin.disable(userId);
  else await deps.userAdmin.enable(userId);

  await patchAccount(
    deps,
    userId,
    {
      disabledAt: disabled ? new Date() : null,
      disabledById: disabled ? actorId : null,
    },
    actorId,
  );
  await audit(
    deps,
    caller,
    spaceName,
    disabled ? 'user.disable' : 'user.enable',
    { userId },
  );
  return { ok: true, disabled };
}
