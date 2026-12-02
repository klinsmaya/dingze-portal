import type { DatabaseConnection } from '@nocobase/db';

import {
  ORG_DEPENDENT_CODES,
  type OrgUnitFacts,
  PROJECT_FILE_COLLECTION,
  PROJECT_OWNED_COLLECTIONS,
  accountKind,
  appendOrgNotice,
  deleteConfirmed,
  describeOrgChange,
  getArtifactDef,
  normalizeProjectRole,
  orgKindFromName,
} from '@dingze/shared';
import {
  addUsersToEnterprise,
  isEnterpriseMember,
  loadEnterpriseScope,
  loadProjectContext,
  normalizeEnterpriseRow,
  normalizeProjectRow,
  requireOps,
  rolesByUserIds,
  systemAccess,
  userEnterpriseIds,
  userRoleNames,
} from './access.js';
import { accountFactsOf, patchAccount } from './accounts.js';
import { MATERIAL_FILE_DISK } from './materials.js';
import { notify, projectMemberIds } from './notify.js';
import {
  DZ_SYSTEM_ROLES,
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  ENTERPRISE_SIDE_ROLES,
  NEUTRAL_SYSTEM_ROLES,
  PRIVILEGED_SYSTEM_ROLES,
  SYSTEM_ROLES,
  generatePassword,
  optionalText,
  positiveId,
  requireCallerUserId,
  syntheticEmailForUsername,
  text,
  asStr,
} from './types.js';
import { usersByIds } from './users-lookup.js';

export async function audit(
  deps: DingzeDeps,
  caller: DingzeCaller,
  spaceName: string | null,
  action: string,
  meta: Record<string, unknown>,
  connection?: DatabaseConnection,
  actorId?: string,
): Promise<void> {
  const id = actorId ?? requireCallerUserId(caller);
  const conn = connection ?? deps.db.connection();
  const now = new Date();
  await conn.query
    .insertInto('dz_audit_events')
    .values({
      projectId: meta.projectId != null ? Number(meta.projectId) : null,
      code: null,
      action,
      reason: null,
      fromStatus: null,
      toStatus: null,
      rev: null,
      meta: JSON.stringify({ ...meta, actorId: id }),
      spaceName,
      createdById: id,
      updatedById: id,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
}

export interface CreateUserInput {
  username: string;
  nickname: string;
  email?: string;
  phone?: string;
  systemRole: string;
  enterpriseId?: number;
}

export interface InsertUserOptions {
  enterpriseId?: number | null;
  orgUnitId?: number | null;
  selfService?: boolean;
  ownPassword?: boolean;
  password?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  nickname: string;
  email: string | null;
  phone: string | null;
  roles: string[];
}

/**
 * Create a Dingze user via NocoBase 3's `UserManagementService` (Better Auth + Permission Sets)
 * and bind its `dz_accounts` & `dz_enterprise_members` records.
 */
export async function insertUser(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: Omit<CreateUserInput, 'enterpriseId'>,
  enterpriseId: number | null,
  options: InsertUserOptions = {},
): Promise<{ user: PublicUser; initialPassword: string }> {
  const username = text(input.username, '登录名', 50);
  if (!/^[A-Za-z0-9_.@-]{3,50}$/.test(username)) {
    throw new DingzeError(
      400,
      '登录名只能用字母、数字和 _ . @ -，至少 3 位',
      'INVALID_USERNAME',
    );
  }
  const nickname = text(input.nickname, '姓名', 50);
  const conn = deps.db.connection();
  const existingByUsername = await conn.query
    .selectFrom('user')
    .select('id')
    .where('username', '=', username)
    .executeTakeFirst();
  if (existingByUsername) {
    throw new DingzeError(409, `登录名 ${username} 已被使用`, 'USERNAME_TAKEN');
  }
  const email = optionalText(input.email, '邮箱');
  if (email) {
    const existingByEmail = await conn.query
      .selectFrom('user')
      .select('id')
      .where('email', '=', email)
      .executeTakeFirst();
    if (existingByEmail) {
      throw new DingzeError(409, `邮箱 ${email} 已被使用`, 'EMAIL_TAKEN');
    }
  }
  const phone = optionalText(input.phone, '手机号', 20);
  if (phone) {
    const existingByPhone = await conn.query
      .selectFrom('dz_accounts')
      .select('id')
      .where('phone', '=', phone)
      .executeTakeFirst();
    if (existingByPhone) {
      throw new DingzeError(409, `手机号 ${phone} 已被使用`, 'PHONE_TAKEN');
    }
  }
  if (!options.selfService) requireCallerUserId(caller);

  const password = options.password ?? generatePassword();
  const resolvedEmail = email ?? syntheticEmailForUsername(username);
  const created = await deps.users.create({
    name: nickname,
    username,
    email: resolvedEmail,
    password,
    roleScopes: { app: [input.systemRole] },
  });
  const userId = created.id;
  const actorId = caller.userId ?? userId;

  const targetEnterpriseId = enterpriseId ?? options.enterpriseId ?? null;
  let spaceName: string | null = null;
  if (targetEnterpriseId) {
    const ent = await conn.query
      .selectFrom('dz_enterprises')
      .select('spaceName')
      .where('id', '=', targetEnterpriseId)
      .executeTakeFirst();
    spaceName = ent?.spaceName ? asStr(ent.spaceName) : null;
    await addUsersToEnterprise(deps, targetEnterpriseId, [userId], actorId);
  }
  if (PRIVILEGED_SYSTEM_ROLES.includes(input.systemRole)) {
    const allEnts = await conn.query
      .selectFrom('dz_enterprises')
      .select('id')
      .execute();
    for (const e of allEnts) {
      await addUsersToEnterprise(deps, Number(e.id), [userId], actorId);
    }
  }

  await patchAccount(
    deps,
    userId,
    {
      enterpriseId: ENTERPRISE_SIDE_ROLES.includes(input.systemRole)
        ? targetEnterpriseId
        : null,
      orgUnitId: options.orgUnitId ?? null,
      phone,
      mustChangePassword: !options.ownPassword,
    },
    actorId,
  );
  await audit(
    deps,
    caller,
    spaceName,
    'user.create',
    { userId, username, systemRole: input.systemRole },
    undefined,
    actorId,
  );

  return {
    user: {
      id: userId,
      username,
      nickname,
      email: email ?? null,
      phone,
      roles: [input.systemRole],
    },
    initialPassword: password,
  };
}

export async function listUsers(
  deps: DingzeDeps,
  caller: DingzeCaller,
  query: { q?: string; role?: string },
) {
  requireOps(await systemAccess(deps, caller));
  const roles =
    query.role && DZ_SYSTEM_ROLES.includes(query.role)
      ? [query.role]
      : [...DZ_SYSTEM_ROLES];
  const conn = deps.db.connection();
  const assignments = await conn.query
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['subjectId', 'permissionSetKey'])
    .where('subjectType', '=', 'user')
    .where('permissionSetKey', 'in', roles)
    .execute();
  const userIds = [...new Set(assignments.map((a) => String(a.subjectId)))];
  if (!userIds.length) return [];

  const users = await conn.query
    .selectFrom('user')
    .select(['id', 'name', 'username', 'email', 'disabledAt'])
    .where('id', 'in', userIds)
    .orderBy('createdAt', 'asc')
    .limit(500)
    .execute();
  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  const filtered = q
    ? users.filter(
        (u) =>
          asStr(u.username ?? '')
            .toLowerCase()
            .includes(q) ||
          asStr(u.name ?? '')
            .toLowerCase()
            .includes(q),
      )
    : users;

  const filteredIds = filtered.map((u) => String(u.id));
  const [roleMap, accounts] = await Promise.all([
    rolesByUserIds(deps, filteredIds, conn),
    accountFactsOf(deps, filteredIds, conn),
  ]);

  return filtered.map((u) => {
    const id = String(u.id);
    const acc = accounts.get(id);
    const emailStr = u.email ? asStr(u.email) : null;
    return {
      id,
      username: asStr(u.username ?? ''),
      nickname: asStr(u.name ?? u.username ?? ''),
      email: emailStr?.endsWith('@dingze.local') ? null : emailStr,
      phone: acc?.phone ?? null,
      roles: (roleMap.get(id) ?? []).filter((r) => DZ_SYSTEM_ROLES.includes(r)),
      disabled: Boolean(acc?.disabled),
    };
  });
}

export async function resetPassword(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { userId: string; enterpriseId?: number },
) {
  const userId = String(input.userId ?? '').trim();
  if (!userId) throw new DingzeError(400, '缺少用户', 'INVALID_ARGUMENT');
  const user = await deps.userAdmin.get(userId);
  if (!user) throw new DingzeError(404, '用户不存在', 'USER_NOT_FOUND');

  const roleNames = await userRoleNames(deps, userId);
  if (
    roleNames.some(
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

  let spaceName: string | null = null;
  if (input.enterpriseId) {
    const scope = await loadEnterpriseScope(
      deps,
      caller,
      input.enterpriseId,
      true,
    );
    spaceName = scope.spaceName;
    if (!(await isEnterpriseMember(deps, scope.enterpriseId, userId))) {
      throw new DingzeError(404, '该用户不在本企业', 'USER_NOT_FOUND');
    }
    if (
      scope.asEntAdmin &&
      roleNames.some(
        (name) =>
          name !== SYSTEM_ROLES.entMember &&
          !NEUTRAL_SYSTEM_ROLES.includes(name),
      )
    ) {
      throw new DingzeError(
        403,
        '企业管理员只能重置企业成员的密码',
        'FORBIDDEN',
      );
    }
  } else {
    const access = await systemAccess(deps, caller);
    requireOps(access);
    if (
      roleNames.some((name) => PRIVILEGED_SYSTEM_ROLES.includes(name)) &&
      !access.isConsultAdmin
    ) {
      throw new DingzeError(
        403,
        '只有咨询管理员可以重置管理员的密码',
        'FORBIDDEN',
      );
    }
  }

  const password = generatePassword();
  await deps.userAdmin.resetPassword(userId, password);
  await patchAccount(
    deps,
    userId,
    { mustChangePassword: true },
    requireCallerUserId(caller),
  );
  await audit(deps, caller, spaceName, 'user.resetPassword', { userId });
  return { initialPassword: password };
}

export async function enterpriseDetail(
  deps: DingzeDeps,
  caller: DingzeCaller,
  enterpriseId: unknown,
) {
  const { enterprise } = await loadEnterpriseScope(
    deps,
    caller,
    enterpriseId,
    true,
  );
  const id = enterprise.id;
  const conn = deps.db.connection();
  const [projects, orgUnits, entMembers, accountRows] = await Promise.all([
    conn.query
      .selectFrom('dz_projects')
      .selectAll()
      .where('enterpriseId', '=', id)
      .orderBy('year', 'desc')
      .orderBy('createdAt', 'desc')
      .execute(),
    conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('enterpriseId', '=', id)
      .orderBy('sort', 'asc')
      .orderBy('id', 'asc')
      .execute(),
    conn.query
      .selectFrom('dz_enterprise_members')
      .select('userId')
      .where('enterpriseId', '=', id)
      .execute(),
    conn.query
      .selectFrom('dz_accounts')
      .select('userId')
      .where('enterpriseId', '=', id)
      .execute(),
  ]);

  const projectIds = projects.map((p) => Number(p.id));
  const projMembers = projectIds.length
    ? await conn.query
        .selectFrom('dz_project_members')
        .selectAll()
        .where('projectId', 'in', projectIds)
        .execute()
    : [];

  const memberUserIds = [
    ...new Set([
      ...entMembers.map((m) => String(m.userId)),
      ...accountRows.map((a) => String(a.userId)),
      ...projMembers.map((m) => String(m.userId)),
    ]),
  ];
  const [users, roleMap, accounts] = await Promise.all([
    usersByIds(deps, memberUserIds, conn),
    rolesByUserIds(deps, memberUserIds, conn),
    accountFactsOf(deps, memberUserIds, conn),
  ]);

  const projectRows = projects.map((p) => {
    const norm = normalizeProjectRow(p);
    const ownMembers = projMembers
      .filter((m) => Number(m.projectId) === norm.id)
      .map((m) => {
        const uid = String(m.userId);
        const u = users.get(uid);
        return {
          userId: uid,
          projectRole: normalizeProjectRole(String(m.projectRole)),
          orgUnitId: m.orgUnitId != null ? Number(m.orgUnitId) : null,
          user: u ? { id: u.id, username: u.username, nickname: u.name } : null,
        };
      })
      .filter((m) => Boolean(m.projectRole));
    return { ...norm, members: ownMembers };
  });

  const consultantIds = new Set<string>(
    projectRows.flatMap((p) =>
      p.members
        .filter((m) => m.projectRole === 'consultant')
        .map((m) => m.userId),
    ),
  );

  const entMemberSet = new Set([
    ...entMembers.map((m) => String(m.userId)),
    ...accountRows.map((a) => String(a.userId)),
  ]);
  const people = [...entMemberSet]
    .map((uid) => {
      const u = users.get(uid);
      if (!u) return null;
      const roles = (roleMap.get(uid) ?? []).filter((r) =>
        DZ_SYSTEM_ROLES.includes(r),
      );
      const account = accounts.get(uid);
      return {
        id: u.id,
        username: u.username,
        nickname: u.name,
        email: u.email?.endsWith('@dingze.local') ? null : u.email,
        phone: account?.phone ?? null,
        roles,
        kind: accountKind(roles),
        orgUnitId: account?.orgUnitId ?? null,
        disabled: Boolean(account?.disabled),
        mustChangePassword: Boolean(account?.mustChangePassword),
        createdAt: u.createdAt,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const isStaff = (u: { roles: string[] }) =>
    u.roles.some((r) => PRIVILEGED_SYSTEM_ROLES.includes(r));

  return {
    enterprise,
    projects: projectRows,
    orgUnits: orgUnits.map((o) => ({
      id: Number(o.id),
      name: String(o.name),
      kind: String(o.kind),
      kindName: o.kindName ? asStr(o.kindName) : null,
      sort: Number(o.sort ?? 0),
      parentId: o.parentId != null ? Number(o.parentId) : null,
      headId: o.headId ? asStr(o.headId) : null,
      headName: o.headName ? asStr(o.headName) : null,
      duty: o.duty ? asStr(o.duty) : null,
    })),
    members: people.filter(
      (u) =>
        u.kind === 'enterprise' ||
        (u.kind === 'consulting' && (!isStaff(u) || consultantIds.has(u.id))),
    ),
    consultAdmins: people.filter(
      (u) => u.kind === 'consulting' && isStaff(u) && !consultantIds.has(u.id),
    ),
  };
}

export async function updateEnterprise(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    enterpriseId: number;
    name?: string;
    shortName?: string;
    size?: string;
    status?: string;
    allowSelfProject?: boolean;
  },
) {
  const { enterprise, spaceName } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    false,
  );
  const values: Record<string, unknown> = {};
  if (input.name !== undefined) values.name = text(input.name, '企业名称');
  if (input.shortName !== undefined) {
    values.shortName = text(input.shortName, '简称', 20);
  }
  if (input.size !== undefined) {
    values.size = input.size === 'large' ? 'large' : 'sme';
  }
  if (input.status !== undefined) {
    if (!['active', 'suspended'].includes(input.status)) {
      throw new DingzeError(400, '状态不正确', 'INVALID_ARGUMENT');
    }
    values.status = input.status;
  }
  if (input.allowSelfProject !== undefined) {
    values.selfProjectOff = input.allowSelfProject !== true;
  }
  const now = new Date();
  await deps.db
    .connection()
    .query.updateTable('dz_enterprises')
    .set({
      ...values,
      updatedById: requireCallerUserId(caller),
      updatedAt: now,
    })
    .where('id', '=', enterprise.id)
    .execute();
  await audit(deps, caller, spaceName, 'enterprise.update', {
    enterpriseId: enterprise.id,
    ...values,
  });
  const updated = await deps.db
    .connection()
    .query.selectFrom('dz_enterprises')
    .selectAll()
    .where('id', '=', enterprise.id)
    .executeTakeFirst();
  return normalizeEnterpriseRow(updated as Record<string, unknown>);
}

const orgFacts = (u: Record<string, unknown>): OrgUnitFacts => ({
  name: asStr(u.name ?? ''),
  kind: u.kind ? asStr(u.kind) : null,
  kindName: u.kindName ? asStr(u.kindName) : null,
  parentId: u.parentId != null ? Number(u.parentId) : null,
  headId: u.headId ? asStr(u.headId) : null,
  headName: u.headName ? asStr(u.headName) : null,
  duty: u.duty ? asStr(u.duty) : null,
});

async function flagOrgChange(
  deps: DingzeDeps,
  caller: DingzeCaller,
  enterpriseId: number,
  line: string | null,
): Promise<void> {
  if (!line) return;
  const conn = deps.db.connection();
  const projects = await conn.query
    .selectFrom('dz_projects')
    .select(['id', 'spaceName'])
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const date = new Date().toISOString().slice(5, 10);
  const now = new Date();
  for (const project of projects) {
    const projectId = Number(project.id);
    const locked = await conn.query
      .selectFrom('dz_artifacts')
      .select(['id', 'code', 'orgNotice'])
      .where('projectId', '=', projectId)
      .where('code', 'in', ORG_DEPENDENT_CODES)
      .where('status', '=', 'locked')
      .execute();
    if (!locked.length) continue;
    for (const row of locked) {
      await conn.query
        .updateTable('dz_artifacts')
        .set({
          orgNotice: appendOrgNotice(
            row.orgNotice ? asStr(row.orgNotice) : null,
            line,
            date,
          ),
          updatedAt: now,
        })
        .where('id', '=', Number(row.id))
        .execute();
    }
    const codes = locked.map((r) => String(r.code));
    await notify(deps, caller, {
      projectId,
      spaceName: project.spaceName ? asStr(project.spaceName) : null,
      userIds: await projectMemberIds(deps, projectId, [
        'consultant',
        'ent_lead',
      ]),
      kind: 'orgChanged',
      title: '组织已变更，请判断已定版的部门表要不要重开',
      content: `${line}。受影响的已定版表：${codes.map((c) => getArtifactDef(c).specId).join('、')}。表里保留定版时的部门，不会自动改。`,
      link: `/projects/${projectId}/workspace/${codes[0]}`,
      code: codes[0],
    });
  }
}

const orgKindValues = (input: { kind?: unknown; kindName?: unknown }) =>
  orgKindFromName(asStr(input.kindName ?? '').trim() || input.kind);

async function loadOrgScope(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; projectId?: number },
) {
  if (!input.projectId) {
    return loadEnterpriseScope(deps, caller, input.enterpriseId, true);
  }
  const pc = await loadProjectContext(deps, caller, input.projectId);
  if (
    !pc.access.isOps &&
    !pc.access.isEntAdmin &&
    !['ent_lead', 'consultant'].includes(pc.projectRole ?? '')
  ) {
    throw new DingzeError(
      403,
      '只有企业管理员、企业项目负责人或咨询师可以在项目里维护组织',
      'FORBIDDEN',
    );
  }
  const raw = await deps.db
    .connection()
    .query.selectFrom('dz_enterprises')
    .selectAll()
    .where('id', '=', pc.enterpriseId)
    .executeTakeFirst();
  if (
    !raw ||
    (input.enterpriseId && Number(input.enterpriseId) !== Number(raw.id))
  ) {
    throw new DingzeError(404, '企业不存在', 'ENTERPRISE_NOT_FOUND');
  }
  const enterprise = normalizeEnterpriseRow(raw);
  return {
    enterprise,
    enterpriseId: enterprise.id,
    spaceName: enterprise.spaceName,
  };
}

export async function saveOrgUnit(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    projectId?: number;
    enterpriseId: number;
    id?: number;
    name: string;
    kind?: string;
    kindName?: string | null;
    parentId?: number | null;
    headId?: string | null;
    headName?: string | null;
    duty?: string | null;
    sort?: number;
  },
) {
  const { enterpriseId, spaceName } = await loadOrgScope(deps, caller, input);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const parentId = input.parentId
    ? positiveId(input.parentId, '上级部门')
    : null;
  if (parentId) {
    const parent = await conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('id', '=', parentId)
      .where('enterpriseId', '=', enterpriseId)
      .executeTakeFirst();
    if (!parent) {
      throw new DingzeError(400, '上级部门不属于本企业', 'INVALID_ARGUMENT');
    }
    let cursor: Record<string, unknown> | undefined = parent;
    for (let hops = 0; input.id && cursor && hops < 50; hops++) {
      if (Number(cursor.id) === Number(input.id)) {
        throw new DingzeError(
          400,
          '上级部门不能是自己或自己的下级',
          'INVALID_ARGUMENT',
        );
      }
      const upper: number | null =
        cursor.parentId != null ? Number(cursor.parentId) : null;
      cursor = upper
        ? await conn.query
            .selectFrom('dz_org_units')
            .selectAll()
            .where('id', '=', upper)
            .where('enterpriseId', '=', enterpriseId)
            .executeTakeFirst()
        : undefined;
    }
  }
  const headId = input.headId ? String(input.headId).trim() || null : null;
  const now = new Date();
  const values = {
    name: text(input.name, '部门名称', 50),
    ...orgKindValues(input),
    parentId,
    headId,
    headName: headId
      ? null
      : String(input.headName ?? '')
          .trim()
          .slice(0, 30) || null,
    duty:
      String(input.duty ?? '')
        .trim()
        .slice(0, 500) || null,
    sort: Number.isFinite(Number(input.sort)) ? Number(input.sort) : 0,
  };

  if (input.id) {
    const unit = await conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('id', '=', Number(input.id))
      .where('enterpriseId', '=', enterpriseId)
      .executeTakeFirst();
    if (!unit) throw new DingzeError(404, '部门不存在', 'NOT_FOUND');
    const before = orgFacts(unit);
    await conn.query
      .updateTable('dz_org_units')
      .set({ ...values, updatedById: userId, updatedAt: now })
      .where('id', '=', Number(unit.id))
      .execute();
    const after = { ...unit, ...values };
    await flagOrgChange(
      deps,
      caller,
      enterpriseId,
      describeOrgChange(before, orgFacts(after)),
    );
    return after;
  }

  const created = await conn.repository('dz_org_units').createOne({
    values: {
      ...values,
      enterpriseId,
      spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    },
  });
  await flagOrgChange(
    deps,
    caller,
    enterpriseId,
    describeOrgChange(null, orgFacts(created.record)),
  );
  return created.record;
}

export async function importOrgUnits(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    enterpriseId: number;
    projectId?: number;
    rows: {
      name: string;
      parent?: string;
      kind?: string;
      kindName?: string | null;
      head?: string;
      duty?: string;
    }[];
  },
) {
  const { enterpriseId, spaceName } = await loadOrgScope(deps, caller, input);
  const userId = requireCallerUserId(caller);
  const rows = Array.isArray(input.rows) ? input.rows.slice(0, 200) : [];
  if (!rows.length) {
    throw new DingzeError(400, '没有可导入的部门', 'INVALID_ARGUMENT');
  }
  const conn0 = deps.db.connection();
  const entMembers = await conn0.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const people = await usersByIds(
    deps,
    entMembers.map((m) => String(m.userId)),
    conn0,
  );
  const personId = (name: string) =>
    [...people.values()].find((u) => u.name === name || u.username === name)
      ?.id ?? null;

  const lines: string[] = [];
  let created = 0;
  let updated = 0;
  await deps.db.transaction(async (conn) => {
    const units = await conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('enterpriseId', '=', enterpriseId)
      .execute();
    const byName = new Map<string, Record<string, unknown>>(
      units.map((u) => [String(u.name), u]),
    );
    const now = new Date();
    for (const [i, row] of rows.entries()) {
      const name = text(row.name, '部门名称', 50);
      const parent = row.parent ? byName.get(String(row.parent).trim()) : null;
      const head = String(row.head ?? '').trim();
      const headId = head ? personId(head) : null;
      const existing = byName.get(name);
      const values: Record<string, unknown> = {
        name,
        ...orgKindValues(row),
        parentId: parent && parent !== existing ? Number(parent.id) : null,
        ...(head
          ? { headId, headName: headId ? null : head.slice(0, 30) }
          : {}),
        ...(String(row.duty ?? '').trim()
          ? { duty: String(row.duty).trim().slice(0, 500) }
          : {}),
      };
      if (existing) {
        const before = orgFacts(existing);
        await conn.query
          .updateTable('dz_org_units')
          .set({ ...values, updatedById: userId, updatedAt: now })
          .where('id', '=', Number(existing.id))
          .execute();
        const merged = { ...existing, ...values };
        byName.set(name, merged);
        const line = describeOrgChange(before, orgFacts(merged));
        if (line) lines.push(line);
        updated++;
      } else {
        const inserted = await conn.repository('dz_org_units').createOne({
          values: {
            ...values,
            sort: units.length + i + 1,
            enterpriseId,
            spaceName,
            createdById: userId,
            updatedById: userId,
            createdAt: now,
            updatedAt: now,
          },
        });
        const rec = inserted.record as Record<string, unknown>;
        byName.set(name, rec);
        const line = describeOrgChange(null, orgFacts(rec));
        if (line) lines.push(line);
        created++;
      }
    }
  });
  await audit(deps, caller, spaceName, 'org.import', { created, updated });
  if (lines.length) {
    await flagOrgChange(
      deps,
      caller,
      enterpriseId,
      `导入组织表：${lines.length > 4 ? `${lines.slice(0, 4).join('；')} 等 ${lines.length} 处` : lines.join('；')}`,
    );
  }
  return { created, updated, changes: lines.length };
}

export async function deleteOrgUnit(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { enterpriseId: number; projectId?: number; id: number },
) {
  const { enterpriseId } = await loadOrgScope(deps, caller, input);
  const id = positiveId(input.id, '部门');
  const conn = deps.db.connection();
  const [children, accountRefs, memberRefs, unit] = await Promise.all([
    conn.query
      .selectFrom('dz_org_units')
      .select('id')
      .where('parentId', '=', id)
      .where('enterpriseId', '=', enterpriseId)
      .executeTakeFirst(),
    conn.query
      .selectFrom('dz_accounts')
      .select('id')
      .where('orgUnitId', '=', id)
      .executeTakeFirst(),
    conn.query
      .selectFrom('dz_project_members')
      .select('id')
      .where('orgUnitId', '=', id)
      .executeTakeFirst(),
    conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('id', '=', id)
      .where('enterpriseId', '=', enterpriseId)
      .executeTakeFirst(),
  ]);
  if (children) {
    throw new DingzeError(409, '请先删除或移走下级部门', 'CONFLICT');
  }
  if (accountRefs || memberRefs) {
    throw new DingzeError(
      409,
      '还有成员归属这个部门，请先在成员管理里调整他们的部门',
      'CONFLICT',
    );
  }
  await conn.query
    .deleteFrom('dz_org_units')
    .where('id', '=', id)
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  if (unit) {
    await flagOrgChange(
      deps,
      caller,
      enterpriseId,
      describeOrgChange(orgFacts(unit), null),
    );
  }
  return { ok: true };
}

export async function disableProjectInvites(
  deps: DingzeDeps,
  projectId: number,
  connection?: DatabaseConnection,
): Promise<number> {
  const conn = connection ?? deps.db.connection();
  const invites = await conn.query
    .selectFrom('dz_invites')
    .select('id')
    .where('projectId', '=', projectId)
    .where('status', '=', 'active')
    .execute();
  if (!invites.length) return 0;
  await conn.query
    .updateTable('dz_invites')
    .set({ status: 'disabled', updatedAt: new Date() })
    .where(
      'id',
      'in',
      invites.map((i) => Number(i.id)),
    )
    .execute();
  return invites.length;
}

async function loadManagedProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: unknown,
  opsOnly = false,
) {
  const access = await systemAccess(deps, caller);
  if (opsOnly) requireOps(access);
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
  if (!access.isOps && !access.isEntAdmin) {
    throw new DingzeError(
      403,
      '只有本企业管理员或运营管理员可以归档、删除项目',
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
  return { project, spaceName: project.spaceName };
}

export async function updateProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    projectId: number;
    name?: string;
    year?: number;
    scene?: string;
    service?: string;
    primaryExpression?: string;
    keyProjectLevel?: number;
    scheduleScale?: string;
    status?: string;
  },
) {
  const { project, spaceName } = await loadManagedProject(
    deps,
    caller,
    input.projectId,
    true,
  );
  const values: Record<string, unknown> = {};
  if (input.name !== undefined) values.name = text(input.name, '项目名称');
  if (input.year !== undefined) {
    const year = Number(input.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new DingzeError(400, '年度不正确', 'INVALID_ARGUMENT');
    }
    values.year = year;
  }
  if (input.scene !== undefined) {
    values.scene = input.scene === 'inhouse' ? 'inhouse' : 'camp';
  }
  if (input.service !== undefined) {
    values.service = input.service === 'self' ? 'self' : 'guided';
  }
  if (input.primaryExpression !== undefined) {
    values.primaryExpression =
      input.primaryExpression === 'sixfold' ? 'sixfold' : 'house';
  }
  if (input.keyProjectLevel !== undefined) {
    values.keyProjectLevel = Number(input.keyProjectLevel) === 1 ? 1 : 2;
  }
  if (input.scheduleScale !== undefined) {
    values.scheduleScale =
      input.scheduleScale === 'quarter' ? 'quarter' : 'month';
  }
  if (input.status !== undefined) {
    if (!['active', 'archived'].includes(input.status)) {
      throw new DingzeError(400, '状态不正确', 'INVALID_ARGUMENT');
    }
    values.status = input.status;
  }
  const archiving =
    values.status === 'archived' && project.status !== 'archived';
  const now = new Date();
  await deps.db
    .connection()
    .query.updateTable('dz_projects')
    .set({
      ...values,
      updatedById: requireCallerUserId(caller),
      updatedAt: now,
    })
    .where('id', '=', project.id)
    .execute();
  const invitesDisabled = archiving
    ? await disableProjectInvites(deps, project.id)
    : 0;
  await audit(deps, caller, spaceName, 'project.update', {
    projectId: project.id,
    ...values,
    ...(archiving ? { invitesDisabled } : {}),
  });
  const fresh = await deps.db
    .connection()
    .query.selectFrom('dz_projects')
    .selectAll()
    .where('id', '=', project.id)
    .executeTakeFirst();
  return normalizeProjectRow(fresh as Record<string, unknown>);
}

export async function setProjectArchived(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { projectId: number; archived: boolean },
) {
  const { project, spaceName } = await loadManagedProject(
    deps,
    caller,
    input.projectId,
    false,
  );
  const status = input.archived === true ? 'archived' : 'active';
  let invitesDisabled = 0;
  if (project.status !== status) {
    await deps.db
      .connection()
      .query.updateTable('dz_projects')
      .set({
        status,
        updatedById: requireCallerUserId(caller),
        updatedAt: new Date(),
      })
      .where('id', '=', project.id)
      .execute();
    if (status === 'archived') {
      invitesDisabled = await disableProjectInvites(deps, project.id);
    }
    await audit(
      deps,
      caller,
      spaceName,
      status === 'archived' ? 'project.archive' : 'project.restore',
      {
        projectId: project.id,
        name: project.name,
        ...(status === 'archived' ? { invitesDisabled } : {}),
      },
    );
  }
  return { ...project, status, invitesDisabled };
}

export async function deleteProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { projectId: number; confirmName?: unknown },
) {
  const { project, spaceName } = await loadManagedProject(
    deps,
    caller,
    input.projectId,
    false,
  );
  if (!deleteConfirmed(project.name, input.confirmName)) {
    throw new DingzeError(
      400,
      '请原样输入项目名称来确认删除',
      'CONFIRM_NAME_MISMATCH',
    );
  }
  const projectId = project.id;
  const conn0 = deps.db.connection();
  const [memberIds, materials, claimed] = await Promise.all([
    projectMemberIds(deps, projectId, undefined, conn0),
    conn0.query
      .selectFrom('dz_materials')
      .select(['id', 'fileId'])
      .where('projectId', '=', projectId)
      .execute(),
    conn0.query
      .selectFrom(PROJECT_FILE_COLLECTION)
      .select(['id', 'disk', 'key'])
      .where('projectId', '=', projectId)
      .execute(),
  ]);
  const fileIds = [
    ...new Set(
      [
        ...materials.map((m) => (m.fileId ? asStr(m.fileId) : null)),
        ...claimed.map((f) => String(f.id)),
      ].filter((x): x is string => Boolean(x)),
    ),
  ];

  const removed: Record<string, number> = {};
  await deps.db.transaction(async (conn) => {
    for (const collection of PROJECT_OWNED_COLLECTIONS) {
      const res = await conn.query
        .deleteFrom(collection)
        .where('projectId', '=', projectId)
        .execute();
      removed[collection] = Number(res.deletedCount ?? 0);
    }
    const invites = await conn.query
      .selectFrom('dz_invites')
      .select('id')
      .where('projectId', '=', projectId)
      .execute();
    if (invites.length) {
      await conn.query
        .updateTable('dz_invites')
        .set({
          status: 'disabled',
          projectId: null,
          projectRole: null,
          updatedAt: new Date(),
        })
        .where('projectId', '=', projectId)
        .execute();
    }
    await conn.query
      .deleteFrom('dz_projects')
      .where('id', '=', projectId)
      .execute();
    await audit(
      deps,
      caller,
      spaceName,
      'project.delete',
      {
        projectId,
        name: project.name,
        enterpriseId: project.enterpriseId,
        removed,
        invitesDisabled: invites.length,
        files: fileIds.length,
      },
      conn,
    );
  });

  await notify(deps, caller, {
    projectId: null,
    spaceName,
    userIds: memberIds,
    kind: 'projectDeleted',
    title: `项目「${project.name}」已被删除`,
    content: '项目和它的表、版本、批注、资料都已删除，无法恢复。',
    link: '/projects',
  }).catch(() => undefined);

  let filesFailed = 0;
  for (const fid of fileIds) {
    try {
      const file = claimed.find((c) => String(c.id) === fid);
      await deps.db
        .connection()
        .query.deleteFrom(PROJECT_FILE_COLLECTION)
        .where('id', '=', fid)
        .execute();
      if (file && deps.drive) {
        await deps.drive
          .use(asStr(file.disk || MATERIAL_FILE_DISK))
          .delete(String(file.key));
      }
    } catch {
      filesFailed++;
    }
  }
  return { ok: true, removed, files: fileIds.length, filesFailed };
}
