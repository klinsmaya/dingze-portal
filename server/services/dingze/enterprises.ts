import {
  ENTERPRISE_PROJECT_ROLES,
  type ProjectRole,
  STAGES,
  canManageProjects,
  defaultLeadId,
  effectiveProjectRole,
  nextAction,
  normalizeProjectRole,
  selfProjectAllowed,
  stageGateCodes,
} from '@dingze/shared';
import {
  type EnterpriseRow,
  addUsersToEnterprise,
  loadEnterpriseScope,
  normalizeEnterpriseRow,
  normalizeProjectRow,
  requireOps,
  rolesByUserIds,
  staffUserIds,
  systemAccess,
  userEnterpriseIds,
} from './access.js';
import { accountFactsOf } from './accounts.js';
import { lastEvents, projectProgress } from './artifacts.js';
import { type MemberInput, parseMembers, upsertMembers } from './members.js';
import { audit, insertUser } from './ops.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  generateSpaceName,
  requireCallerUserId,
  text,
  asStr,
} from './types.js';
import { usersByIds } from './users-lookup.js';

export interface ProvisionInput {
  name: string;
  shortName: string;
  size?: 'large' | 'sme';
  consultantIds?: string[];
  memberIds?: string[];
  admin?: {
    username: string;
    nickname: string;
    email?: string;
    phone?: string;
  };
}

function stringIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new DingzeError(400, '用户列表格式不正确', 'INVALID_ARGUMENT');
  }
  return [...new Set(value.map((x) => String(x).trim()))].filter(Boolean);
}

export async function provisionEnterprise(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: ProvisionInput,
) {
  requireOps(await systemAccess(deps, caller));
  const actorId = requireCallerUserId(caller);
  const name = text(input.name, '企业名称');
  const shortName = text(input.shortName, '简称', 20);
  const size = input.size === 'large' ? 'large' : 'sme';
  if (
    !input.admin ||
    !String(input.admin.username ?? '').trim() ||
    !String(input.admin.nickname ?? '').trim()
  ) {
    throw new DingzeError(
      400,
      '请填写企业管理员的姓名和登录名：企业至少要有一位管理员',
      'INVALID_ARGUMENT',
    );
  }
  const spaceName = generateSpaceName();
  const now = new Date();

  const enterpriseRow = await deps.db.transaction(async (conn) => {
    const created = await conn.repository('dz_enterprises').createOne({
      values: {
        name,
        shortName,
        size,
        status: 'active',
        selfProjectOff: false,
        allowSelfProject: false,
        trial: false,
        spaceName,
        createdById: actorId,
        updatedById: actorId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const ent = normalizeEnterpriseRow(created.record);
    const initialMembers = [
      actorId,
      ...(await staffUserIds(deps, conn)),
      ...stringIds(input.consultantIds),
      ...stringIds(input.memberIds),
    ];
    await addUsersToEnterprise(deps, ent.id, initialMembers, actorId, conn);
    return ent;
  });

  try {
    const admin = await insertUser(
      deps,
      caller,
      { ...input.admin, systemRole: SYSTEM_ROLES.entAdmin },
      enterpriseRow.id,
      { enterpriseId: enterpriseRow.id },
    );
    return { enterprise: enterpriseRow, spaceName, admin };
  } catch (error) {
    // Roll back enterprise record if creating the mandatory enterprise admin failed.
    await deps.db.transaction(async (conn) => {
      await conn.query
        .deleteFrom('dz_enterprise_members')
        .where('enterpriseId', '=', enterpriseRow.id)
        .execute();
      await conn.query
        .deleteFrom('dz_enterprises')
        .where('id', '=', enterpriseRow.id)
        .execute();
    });
    throw error;
  }
}

export async function listEnterprises(
  deps: DingzeDeps,
  caller: DingzeCaller,
  query: { q?: string; page?: number; pageSize?: number } = {},
) {
  const access = await systemAccess(deps, caller);
  if (!access.isOps && !access.isEntAdmin) requireOps(access);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  if (!enterpriseIds.length) return [];

  const conn = deps.db.connection();
  const allRows = await conn.query
    .selectFrom('dz_enterprises')
    .selectAll()
    .where('id', 'in', enterpriseIds)
    .orderBy('createdAt', 'desc')
    .execute();

  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  const filtered = q
    ? allRows.filter(
        (r) =>
          asStr(r.name ?? '')
            .toLowerCase()
            .includes(q) ||
          asStr(r.shortName ?? '')
            .toLowerCase()
            .includes(q),
      )
    : allRows;

  const paged =
    query.page && query.pageSize
      ? filtered.slice(
          (Math.max(1, query.page) - 1) * query.pageSize,
          Math.max(1, query.page) * query.pageSize,
        )
      : filtered;
  const pageIds = paged.map((r) => Number(r.id));
  if (!pageIds.length) return [];

  const [projects, pending, adminAssignments] = await Promise.all([
    conn.query
      .selectFrom('dz_projects')
      .selectAll()
      .where('enterpriseId', 'in', pageIds)
      .execute(),
    conn.query
      .selectFrom('dz_registrations')
      .select(['enterpriseId'])
      .where('enterpriseId', 'in', pageIds)
      .where('status', '=', 'pending')
      .execute(),
    conn.query
      .selectFrom('authorizationPermissionSetAssignments')
      .select('subjectId')
      .where('subjectType', '=', 'user')
      .where('permissionSetKey', '=', SYSTEM_ROLES.entAdmin)
      .execute(),
  ]);

  const adminUserIds = [
    ...new Set(adminAssignments.map((a) => String(a.subjectId))),
  ];
  const accounts = await accountFactsOf(deps, adminUserIds, conn);
  const activeAdminEnts = [...accounts.values()]
    .filter((a) => !a.disabled && a.enterpriseId != null)
    .map((a) => a.enterpriseId!);

  return paged.map((r) => {
    const ent = normalizeEnterpriseRow(r);
    const entProjects = projects
      .filter((p) => Number(p.enterpriseId) === ent.id)
      .map((p) => normalizeProjectRow(p as Record<string, unknown>));
    return {
      ...ent,
      projects: entProjects,
      adminCount: activeAdminEnts.filter((eid) => eid === ent.id).length,
      pendingRegistrations: pending.filter(
        (reg) => Number(reg.enterpriseId) === ent.id,
      ).length,
    };
  });
}

export interface ProjectInput {
  enterpriseId: number;
  name: string;
  year?: number;
  scene?: 'camp' | 'inhouse';
  service?: 'guided' | 'self';
  campId?: number | null;
  primaryExpression?: 'house' | 'sixfold';
  keyProjectLevel?: 1 | 2;
  scheduleScale?: 'month' | 'quarter';
  members?: MemberInput[];
}

async function withDefaultLead(
  deps: DingzeDeps,
  enterprise: EnterpriseRow,
  list: MemberInput[],
): Promise<MemberInput[]> {
  if (list.some((m) => m.projectRole === 'ent_lead')) return list;
  const conn = deps.db.connection();
  const members = await conn.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', enterprise.id)
    .execute();
  const uids = [...new Set(members.map((m) => String(m.userId)))];
  if (!uids.length) return list;
  const [roleMap, accounts, users] = await Promise.all([
    rolesByUserIds(deps, uids, conn),
    accountFactsOf(deps, uids, conn),
    usersByIds(deps, uids, conn),
  ]);
  const admins = uids
    .filter(
      (id) =>
        (roleMap.get(id) ?? []).includes(SYSTEM_ROLES.entAdmin) &&
        !accounts.get(id)?.disabled,
    )
    .map((id) => ({ id, createdAt: users.get(id)?.createdAt ?? null }));
  const leadId = defaultLeadId(admins);
  if (!leadId) return list;
  return [
    ...list.filter((m) => m.userId !== leadId),
    { userId: leadId, projectRole: 'ent_lead' },
  ];
}

async function insertProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  enterprise: EnterpriseRow,
  input: ProjectInput,
  list: MemberInput[],
) {
  const actorId = requireCallerUserId(caller);
  const now = new Date();
  return deps.db.transaction(async (conn) => {
    const created = await conn.repository('dz_projects').createOne({
      values: {
        enterpriseId: enterprise.id,
        name: text(input.name, '项目名称'),
        year: input.year ? Number(input.year) : new Date().getFullYear(),
        scene: input.scene === 'inhouse' ? 'inhouse' : 'camp',
        service: input.service === 'self' ? 'self' : 'guided',
        campId: input.campId ? Number(input.campId) : null,
        primaryExpression: 'sixfold',
        keyProjectLevel: input.keyProjectLevel === 1 ? 1 : 2,
        scheduleScale: input.scheduleScale === 'quarter' ? 'quarter' : 'month',
        status: 'active',
        spaceName: enterprise.spaceName,
        createdById: actorId,
        updatedById: actorId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const project = normalizeProjectRow(created.record);
    await upsertMembers(deps, caller, project.id, list, conn, actorId);
    return project;
  });
}

export async function createProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: ProjectInput,
) {
  requireOps(await systemAccess(deps, caller));
  const raw = await deps.db
    .connection()
    .query.selectFrom('dz_enterprises')
    .selectAll()
    .where('id', '=', Number(input.enterpriseId))
    .executeTakeFirst();
  if (!raw) throw new DingzeError(404, '企业不存在', 'ENTERPRISE_NOT_FOUND');
  const enterprise = normalizeEnterpriseRow(raw);
  const members = await withDefaultLead(
    deps,
    enterprise,
    parseMembers(input.members),
  );
  return insertProject(deps, caller, enterprise, input, members);
}

export async function createOwnProject(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: ProjectInput,
) {
  const { enterprise, spaceName, access } = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    true,
  );
  if (!access.isOps) {
    if (!selfProjectAllowed({ selfProjectOff: enterprise.selfProjectOff })) {
      throw new DingzeError(
        403,
        '本企业的自建项目已关闭，需要新项目请联系运营',
        'SELF_PROJECT_OFF',
      );
    }
    if (enterprise.status === 'suspended') {
      throw new DingzeError(
        403,
        '该企业已停用，请联系咨询机构',
        'ENTERPRISE_SUSPENDED',
      );
    }
  }
  const year = input.year ? Number(input.year) : new Date().getFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new DingzeError(400, '年度不正确', 'INVALID_ARGUMENT');
  }
  const given = parseMembers(input.members);
  if (given.some((m) => !ENTERPRISE_PROJECT_ROLES.includes(m.projectRole))) {
    throw new DingzeError(
      400,
      '自建项目只能分派企业侧角色；咨询师由运营分派',
      'INVALID_ARGUMENT',
    );
  }
  const me = requireCallerUserId(caller);
  const mine =
    !access.isOps && !given.some((m) => m.projectRole === 'ent_lead')
      ? [
          ...given.filter((m) => m.userId !== me),
          { userId: me, projectRole: 'ent_lead' as ProjectRole },
        ]
      : given;
  const list = await withDefaultLead(deps, enterprise, mine);
  if (!list.some((m) => m.projectRole === 'ent_lead')) {
    throw new DingzeError(400, '请指定一位企业项目负责人', 'INVALID_ARGUMENT');
  }
  const project = await insertProject(
    deps,
    caller,
    enterprise,
    { ...input, year, scene: 'inhouse', service: 'self', campId: null },
    list,
  );
  await audit(deps, caller, spaceName, 'project.createByEnterprise', {
    projectId: project.id,
    enterpriseId: enterprise.id,
  });
  return project;
}

export interface MyProjectsQuery {
  q?: string;
  year?: number;
  service?: 'guided' | 'self';
  status?: 'active' | 'archived' | 'all';
  page?: number;
  pageSize?: number;
}

/**
 * Optimized `myProjects`: fixed number of batched queries (no per-project N+1 loop!)
 * plus optional server-side search/filter/pagination.
 */
export async function myProjects(
  deps: DingzeDeps,
  caller: DingzeCaller,
  query: MyProjectsQuery = {},
) {
  const userId = requireCallerUserId(caller);
  const access = await systemAccess(deps, caller);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  if (!enterpriseIds.length) return [];

  const conn = deps.db.connection();
  const memberships = await conn.query
    .selectFrom('dz_project_members')
    .select(['projectId', 'projectRole'])
    .where('userId', '=', userId)
    .execute();
  const roleByProject = new Map(
    memberships.map((m) => [Number(m.projectId), String(m.projectRole)]),
  );

  let projectsQuery = conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('enterpriseId', 'in', enterpriseIds);
  if (!access.isConsultAdmin && !access.isOps && !access.isEnterpriseAccount) {
    const myIds = [...roleByProject.keys()];
    if (!myIds.length) return [];
    projectsQuery = projectsQuery.where('id', 'in', myIds);
  }
  if (query.year) projectsQuery = projectsQuery.where('year', '=', query.year);
  if (query.service) {
    projectsQuery = projectsQuery.where('service', '=', query.service);
  }
  if (query.status && query.status !== 'all') {
    projectsQuery = projectsQuery.where('status', '=', query.status);
  }

  const [rawProjects, rawEnterprises] = await Promise.all([
    projectsQuery.orderBy('createdAt', 'desc').execute(),
    conn.query
      .selectFrom('dz_enterprises')
      .select(['id', 'name', 'shortName'])
      .where('id', 'in', enterpriseIds)
      .execute(),
  ]);

  const entMap = new Map(
    rawEnterprises.map((e) => [
      Number(e.id),
      {
        id: Number(e.id),
        name: String(e.name),
        shortName: String(e.shortName),
      },
    ]),
  );

  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  let filtered = rawProjects.map((p) =>
    normalizeProjectRow(p as Record<string, unknown>),
  );
  if (q) {
    filtered = filtered.filter((p) => {
      const ent = entMap.get(p.enterpriseId);
      return (
        p.name.toLowerCase().includes(q) ||
        (ent?.name.toLowerCase().includes(q) ?? false) ||
        (ent?.shortName.toLowerCase().includes(q) ?? false)
      );
    });
  }

  if (query.page && query.pageSize) {
    const start = (Math.max(1, query.page) - 1) * query.pageSize;
    filtered = filtered.slice(start, start + query.pageSize);
  }

  const ids = filtered.map((p) => p.id);
  const [artifactRows, events] = await Promise.all([
    ids.length
      ? conn.query
          .selectFrom('dz_artifacts')
          .select([
            'projectId',
            'code',
            'status',
            'stale',
            'exception',
            'stepDoneVersionId',
          ])
          .where('projectId', 'in', ids)
          .execute()
      : Promise.resolve([]),
    lastEvents(deps, ids, conn),
  ]);

  const rowsByProject = new Map<number, Record<string, unknown>[]>();
  for (const r of artifactRows) {
    const pid = Number(r.projectId);
    const list = rowsByProject.get(pid) ?? [];
    list.push(r);
    rowsByProject.set(pid, list);
  }

  const out = [];
  for (const p of filtered) {
    const ownRows = rowsByProject.get(p.id) ?? [];
    const locked = new Set(
      ownRows
        .filter((r) => String(r.status) === 'locked')
        .map((r) => String(r.code)),
    );
    const progress = Object.fromEntries(
      STAGES.map((stage) => {
        const gate = stageGateCodes(stage.key);
        return [
          stage.key,
          {
            locked: gate.filter((c) => locked.has(c)).length,
            total: gate.length,
          },
        ];
      }),
    );
    const memberRole = normalizeProjectRole(roleByProject.get(p.id));
    const role = effectiveProjectRole(memberRole, access.roles);
    const steps = await projectProgress(deps, p.id, { rows: ownRows, events });
    out.push({
      ...p,
      enterprise: entMap.get(p.enterpriseId),
      projectRole: role,
      joined: Boolean(memberRole),
      manageable: canManageProjects(access.roles),
      progress,
      next: nextAction(steps, role, p.service),
    });
  }
  return out;
}
