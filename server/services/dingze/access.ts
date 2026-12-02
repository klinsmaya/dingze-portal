import type { DatabaseConnection } from '@nocobase/db';

import {
  type Actor,
  type ProjectRole,
  effectiveProjectRole,
  isEnterpriseAccount,
  normalizeProjectRole,
} from '@dingze/shared';
import { accountFacts } from './accounts.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  positiveId,
  requireCallerUserId,
  asStr,
} from './types.js';

export interface SystemAccess {
  readonly roles: string[];
  readonly isRoot: boolean;
  readonly isConsultAdmin: boolean;
  readonly isOps: boolean;
  readonly isEntAdmin: boolean;
  readonly isEnterpriseAccount: boolean;
}

export interface ProjectRow {
  id: number;
  enterpriseId: number;
  name: string;
  year: number;
  scene: 'camp' | 'inhouse';
  service: 'guided' | 'self';
  campId: number | null;
  primaryExpression: 'house' | 'sixfold';
  keyProjectLevel: 1 | 2;
  scheduleScale: 'month' | 'quarter';
  status: string;
  spaceName: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface EnterpriseRow {
  id: number;
  name: string;
  shortName: string;
  size: 'large' | 'sme';
  status: 'active' | 'suspended';
  selfProjectOff: boolean;
  allowSelfProject: boolean;
  trial: boolean;
  spaceName: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ProjectContext {
  readonly project: ProjectRow;
  readonly enterpriseId: number;
  readonly spaceName: string;
  readonly projectRole: ProjectRole | null;
  readonly joined: boolean;
  readonly access: SystemAccess;
  readonly actor: Actor;
}

export interface EnterpriseScope {
  readonly enterprise: EnterpriseRow;
  readonly enterpriseId: number;
  readonly spaceName: string;
  readonly access: SystemAccess;
  readonly asEntAdmin: boolean;
}

export function normalizeEnterpriseRow(
  row: Record<string, unknown>,
): EnterpriseRow {
  return {
    id: Number(row.id),
    name: asStr(row.name ?? ''),
    shortName: asStr(row.shortName ?? ''),
    size: row.size === 'large' ? 'large' : 'sme',
    status: row.status === 'suspended' ? 'suspended' : 'active',
    selfProjectOff: Boolean(row.selfProjectOff),
    allowSelfProject: Boolean(row.allowSelfProject),
    trial: Boolean(row.trial),
    spaceName: asStr(row.spaceName, `dz-${Number(row.id)}`),
    createdAt: row.createdAt
      ? new Date(asStr(row.createdAt)).toISOString()
      : null,
    updatedAt: row.updatedAt
      ? new Date(asStr(row.updatedAt)).toISOString()
      : null,
  };
}

export function normalizeProjectRow(row: Record<string, unknown>): ProjectRow {
  return {
    id: Number(row.id),
    enterpriseId: Number(row.enterpriseId),
    name: asStr(row.name ?? ''),
    year: Number(row.year ?? new Date().getFullYear()),
    scene: row.scene === 'inhouse' ? 'inhouse' : 'camp',
    service: row.service === 'self' ? 'self' : 'guided',
    campId: row.campId != null ? Number(row.campId) : null,
    primaryExpression: row.primaryExpression === 'house' ? 'house' : 'sixfold',
    keyProjectLevel: Number(row.keyProjectLevel) === 1 ? 1 : 2,
    scheduleScale: row.scheduleScale === 'quarter' ? 'quarter' : 'month',
    status: asStr(row.status ?? 'active'),
    spaceName: asStr(row.spaceName, `dz-${Number(row.enterpriseId)}`),
    createdAt: row.createdAt
      ? new Date(asStr(row.createdAt)).toISOString()
      : null,
    updatedAt: row.updatedAt
      ? new Date(asStr(row.updatedAt)).toISOString()
      : null,
  };
}

/** Reads the permission set keys directly assigned to `userId`. */
export async function userRoleNames(
  deps: DingzeDeps,
  userId: string,
  connection?: DatabaseConnection,
): Promise<string[]> {
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('authorizationPermissionSetAssignments')
    .select('permissionSetKey')
    .where('subjectType', '=', 'user')
    .where('subjectId', '=', userId)
    .execute();
  return [...new Set(rows.map((r) => String(r.permissionSetKey)))];
}

/** Reads permission set keys for a batch of user IDs in a single query. */
export async function rolesByUserIds(
  deps: DingzeDeps,
  userIds: readonly string[],
  connection?: DatabaseConnection,
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (const id of userIds) map.set(id, []);
  if (!userIds.length) return map;
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['subjectId', 'permissionSetKey'])
    .where('subjectType', '=', 'user')
    .where('subjectId', 'in', [...userIds])
    .execute();
  for (const r of rows) {
    const uid = String(r.subjectId);
    const list = map.get(uid) ?? [];
    const key = String(r.permissionSetKey);
    if (!list.includes(key)) list.push(key);
    map.set(uid, list);
  }
  return map;
}

export async function systemAccess(
  deps: DingzeDeps,
  caller: DingzeCaller,
  connection?: DatabaseConnection,
): Promise<SystemAccess> {
  const userId = requireCallerUserId(caller);
  const roles = await userRoleNames(deps, userId, connection);
  const isRoot = roles.includes('root');
  return {
    roles,
    isRoot,
    isConsultAdmin: isRoot || roles.includes(SYSTEM_ROLES.consultAdmin),
    isOps:
      isRoot ||
      roles.includes(SYSTEM_ROLES.ops) ||
      roles.includes(SYSTEM_ROLES.consultAdmin),
    isEntAdmin: roles.includes(SYSTEM_ROLES.entAdmin),
    isEnterpriseAccount: isEnterpriseAccount(roles),
  };
}

export function requireOps(access: SystemAccess): void {
  if (!access.isOps) {
    throw new DingzeError(
      403,
      '只有运营管理员或咨询管理员可以执行这个操作',
      'OPS_REQUIRED',
    );
  }
}

/**
 * Enterprises visible to this user.
 * - Root / ops / consulting admins see every enterprise (or all enterprises they are members of;
 *   in V3 ops/consult_admin automatically join every enterprise and also see all active/suspended enterprises).
 * - Other accounts see ONLY enterprises in `dz_enterprise_members` (plus their own `dz_accounts.enterpriseId`).
 */
export async function userEnterpriseIds(
  deps: DingzeDeps,
  caller: DingzeCaller,
  access?: SystemAccess,
  connection?: DatabaseConnection,
): Promise<number[]> {
  const userId = requireCallerUserId(caller);
  const resolved = access ?? (await systemAccess(deps, caller, connection));
  const conn = connection ?? deps.db.connection();
  if (resolved.isRoot || resolved.isOps || resolved.isConsultAdmin) {
    const all = await conn.query
      .selectFrom('dz_enterprises')
      .select('id')
      .execute();
    return all.map((r) => Number(r.id));
  }
  const [memberships, account] = await Promise.all([
    conn.query
      .selectFrom('dz_enterprise_members')
      .select('enterpriseId')
      .where('userId', '=', userId)
      .execute(),
    conn.query
      .selectFrom('dz_accounts')
      .select('enterpriseId')
      .where('userId', '=', userId)
      .executeTakeFirst(),
  ]);
  const ids = new Set<number>(memberships.map((r) => Number(r.enterpriseId)));
  if (account?.enterpriseId != null) ids.add(Number(account.enterpriseId));
  return [...ids];
}

export async function isEnterpriseMember(
  deps: DingzeDeps,
  enterpriseId: number,
  userId: string,
  connection?: DatabaseConnection,
): Promise<boolean> {
  const conn = connection ?? deps.db.connection();
  const [m, acc] = await Promise.all([
    conn.query
      .selectFrom('dz_enterprise_members')
      .select('id')
      .where('enterpriseId', '=', enterpriseId)
      .where('userId', '=', userId)
      .executeTakeFirst(),
    conn.query
      .selectFrom('dz_accounts')
      .select('enterpriseId')
      .where('userId', '=', userId)
      .executeTakeFirst(),
  ]);
  return Boolean(m) || Number(acc?.enterpriseId ?? -1) === enterpriseId;
}

export async function addUsersToEnterprise(
  deps: DingzeDeps,
  enterpriseId: number,
  userIds: readonly string[],
  actorId: string | null,
  connection?: DatabaseConnection,
): Promise<void> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return;
  const conn = connection ?? deps.db.connection();
  const existing = await conn.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', enterpriseId)
    .where('userId', 'in', unique)
    .execute();
  const present = new Set(existing.map((r) => String(r.userId)));
  const now = new Date();
  for (const uid of unique) {
    if (present.has(uid)) continue;
    await conn.query
      .insertInto('dz_enterprise_members')
      .values({
        enterpriseId,
        userId: uid,
        createdById: actorId,
        createdAt: now,
      })
      .execute();
  }
}

export async function assertAccountUsable(
  deps: DingzeDeps,
  caller: DingzeCaller,
): Promise<void> {
  if (!caller.userId) return;
  const account = await accountFacts(deps, caller.userId);
  if (account.disabled) {
    throw new DingzeError(
      403,
      '这个账号已停用，请联系本企业管理员或咨询机构',
      'ACCOUNT_DISABLED',
    );
  }
  if (account.mustChangePassword) {
    throw new DingzeError(403, '请先修改初始密码', 'MUST_CHANGE_PASSWORD');
  }
}

/**
 * Load a project the caller is authorized to see. Enforces enterprise isolation first
 * (unknown/foreign enterprise projects return 404 to prevent existence leakage) and then
 * verifies enterprise suspension and project membership / enterprise-account visibility.
 */
export async function loadProjectContext(
  deps: DingzeDeps,
  caller: DingzeCaller,
  projectId: unknown,
): Promise<ProjectContext> {
  const userId = requireCallerUserId(caller);
  const id = positiveId(projectId, '项目');
  const conn = deps.db.connection();
  const rawProject = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();
  if (!rawProject) {
    throw new DingzeError(404, '项目不存在或无权访问', 'PROJECT_NOT_FOUND');
  }

  const project = normalizeProjectRow(rawProject);
  const access = await systemAccess(deps, caller);
  const allowedEnterprises = await userEnterpriseIds(deps, caller, access);
  if (!allowedEnterprises.includes(project.enterpriseId)) {
    throw new DingzeError(404, '项目不存在或无权访问', 'PROJECT_NOT_FOUND');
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

  const membership = await conn.query
    .selectFrom('dz_project_members')
    .select('projectRole')
    .where('projectId', '=', id)
    .where('userId', '=', userId)
    .executeTakeFirst();
  const memberRole = normalizeProjectRole(membership?.projectRole);
  const projectRole = effectiveProjectRole(memberRole, access.roles);
  if (!projectRole && !access.isConsultAdmin && !access.isOps) {
    throw new DingzeError(404, '项目不存在或无权访问', 'PROJECT_NOT_FOUND');
  }
  return {
    project,
    enterpriseId: project.enterpriseId,
    spaceName: project.spaceName,
    projectRole,
    joined: Boolean(memberRole),
    access,
    actor: {
      projectRole,
      isConsultAdmin: access.isConsultAdmin,
      service: project.service,
    },
  };
}

/** Ops may manage any enterprise; an enterprise admin only their own enterprise. */
export async function loadEnterpriseScope(
  deps: DingzeDeps,
  caller: DingzeCaller,
  enterpriseId: unknown,
  allowEntAdmin: boolean,
): Promise<EnterpriseScope> {
  const access = await systemAccess(deps, caller);
  const id = positiveId(enterpriseId, '企业');
  const raw = await deps.db
    .connection()
    .query.selectFrom('dz_enterprises')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();
  if (!raw) throw new DingzeError(404, '企业不存在', 'ENTERPRISE_NOT_FOUND');
  const enterprise = normalizeEnterpriseRow(raw);
  const allowedEnterprises = await userEnterpriseIds(deps, caller, access);
  if (!allowedEnterprises.includes(enterprise.id)) {
    throw new DingzeError(404, '企业不存在', 'ENTERPRISE_NOT_FOUND');
  }
  if (!access.isOps && !(allowEntAdmin && access.isEntAdmin)) {
    throw new DingzeError(
      403,
      allowEntAdmin
        ? '只有运营管理员、咨询管理员或本企业管理员可以执行这个操作'
        : '只有运营管理员或咨询管理员可以执行这个操作',
      'FORBIDDEN',
    );
  }
  return {
    enterprise,
    enterpriseId: enterprise.id,
    spaceName: enterprise.spaceName,
    access,
    asEntAdmin: !access.isOps,
  };
}

/** Platform staff (root, dz_ops, dz_consult_admin) user IDs. */
export async function staffUserIds(
  deps: DingzeDeps,
  connection?: DatabaseConnection,
): Promise<string[]> {
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('authorizationPermissionSetAssignments')
    .select('subjectId')
    .where('subjectType', '=', 'user')
    .where('permissionSetKey', 'in', [
      'root',
      SYSTEM_ROLES.ops,
      SYSTEM_ROLES.consultAdmin,
    ])
    .execute();
  return [...new Set(rows.map((r) => String(r.subjectId)))];
}
