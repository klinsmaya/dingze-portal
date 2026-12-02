import { asStr } from './types.js';
import {
  ARTIFACTS,
  ENTERPRISE_PROJECT_ROLES,
  type ProjectRole,
  STAGES,
  isArtifactCode,
  stageGateCodes,
  startupChecklist,
} from '@dingze/shared';
import {
  normalizeProjectRow,
  requireOps,
  systemAccess,
  userEnterpriseIds,
} from './access.js';
import { openCommentTotalsByProjects } from './comments.js';
import { createProject, provisionEnterprise } from './enterprises.js';
import { ensureTeamInvite } from './invites.js';
import { createUsers } from './members.js';
import { notify } from './notify.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  parseJson,
  requireCallerUserId,
  toIso,
} from './types.js';
import { usageByProject } from './usage.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

const CAMP_STATUS = ['planning', 'running', 'closed'];

function campName(value: unknown, label: string, max = 60): string {
  const s = asStr(value ?? '').trim();
  if (!s) throw new DingzeError(400, `请填写${label}`, 'INVALID_ARGUMENT');
  return s.slice(0, max);
}

async function loadCamp(
  deps: DingzeDeps,
  caller: DingzeCaller,
  campId: unknown,
) {
  requireOps(await systemAccess(deps, caller));
  const camp = await deps.db
    .connection()
    .query.selectFrom('dz_camps')
    .selectAll()
    .where('id', '=', Number(campId))
    .executeTakeFirst();
  if (!camp) throw new DingzeError(404, '批次不存在', 'NOT_FOUND');
  return camp as Record<string, unknown>;
}

function formatCamp(c: Record<string, unknown>) {
  return {
    id: Number(c.id),
    name: String(c.name),
    startDate: c.startDate ? asStr(c.startDate) : null,
    endDate: c.endDate ? asStr(c.endDate) : null,
    location: c.location ? asStr(c.location) : null,
    status: asStr(c.status ?? 'planning'),
    focusCodes: parseJson<string[]>(c.focusCodes, []),
    note: c.note ? asStr(c.note) : null,
    createdAt: toIso(c.createdAt),
    updatedAt: toIso(c.updatedAt),
  };
}

export async function listCamps(deps: DingzeDeps, caller: DingzeCaller) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  const conn = deps.db.connection();
  const [camps, projects] = await Promise.all([
    conn.query
      .selectFrom('dz_camps')
      .selectAll()
      .orderBy('startDate', 'desc')
      .orderBy('id', 'desc')
      .execute(),
    enterpriseIds.length
      ? conn.query
          .selectFrom('dz_projects')
          .select(['id', 'campId'])
          .where('campId', 'is not', null)
          .where('enterpriseId', 'in', enterpriseIds)
          .execute()
      : Promise.resolve([]),
  ]);
  return camps.map((c) => ({
    ...formatCamp(c as Record<string, unknown>),
    projectCount: projects.filter((p) => Number(p.campId) === Number(c.id))
      .length,
  }));
}

export async function saveCamp(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    id?: number;
    name: string;
    startDate?: string;
    endDate?: string;
    location?: string;
    status?: string;
    focusCodes?: string[];
    note?: string;
  },
) {
  requireOps(await systemAccess(deps, caller));
  const actorId = requireCallerUserId(caller);
  const now = new Date();
  const values = {
    name: campName(input.name, '批次名称'),
    startDate: String(input.startDate ?? '').slice(0, 10) || null,
    endDate: String(input.endDate ?? '').slice(0, 10) || null,
    location:
      String(input.location ?? '')
        .trim()
        .slice(0, 60) || null,
    status: CAMP_STATUS.includes(String(input.status))
      ? String(input.status)
      : 'planning',
    focusCodes: (Array.isArray(input.focusCodes) ? input.focusCodes : [])
      .filter((c) => isArtifactCode(String(c)))
      .slice(0, 8),
    note:
      String(input.note ?? '')
        .trim()
        .slice(0, 1000) || null,
  };
  const conn = deps.db.connection();
  if (input.id) {
    const camp = await loadCamp(deps, caller, input.id);
    await conn.query
      .updateTable('dz_camps')
      .set({
        ...values,
        focusCodes: JSON.stringify(values.focusCodes),
        updatedById: actorId,
        updatedAt: now,
      })
      .where('id', '=', Number(camp.id))
      .execute();
    return formatCamp({ ...camp, ...values });
  }
  const created = await conn.repository('dz_camps').createOne({
    values: {
      ...values,
      createdById: actorId,
      updatedById: actorId,
      createdAt: now,
      updatedAt: now,
    },
  });
  return formatCamp(created.record);
}

export async function campDetail(
  deps: DingzeDeps,
  caller: DingzeCaller,
  campId: unknown,
) {
  const camp = await loadCamp(deps, caller, campId);
  const access = await systemAccess(deps, caller);
  const enterpriseIdsAll = await userEnterpriseIds(deps, caller, access);
  const conn = deps.db.connection();
  const projects = enterpriseIdsAll.length
    ? await conn.query
        .selectFrom('dz_projects')
        .selectAll()
        .where('campId', '=', Number(camp.id))
        .where('enterpriseId', 'in', enterpriseIdsAll)
        .orderBy('id', 'asc')
        .execute()
    : [];
  const ids = projects.map((p) => Number(p.id));
  const entIds = [...new Set(projects.map((p) => Number(p.enterpriseId)))];

  const [
    enterprises,
    membersRows,
    siblings,
    artifacts,
    units,
    profiles,
    exportsRows,
    commentTotals,
    usage,
  ] = await Promise.all([
    entIds.length
      ? conn.query
          .selectFrom('dz_enterprises')
          .select(['id', 'name', 'shortName'])
          .where('id', 'in', entIds)
          .execute()
      : Promise.resolve([]),
    ids.length
      ? conn.query
          .selectFrom('dz_project_members')
          .selectAll()
          .where('projectId', 'in', ids)
          .execute()
      : Promise.resolve([]),
    entIds.length
      ? conn.query
          .selectFrom('dz_projects')
          .select(['id', 'enterpriseId'])
          .where('enterpriseId', 'in', entIds)
          .execute()
      : Promise.resolve([]),
    ids.length
      ? conn.query
          .selectFrom('dz_artifacts')
          .select(['projectId', 'code', 'status', 'stale', 'updatedAt'])
          .where('projectId', 'in', ids)
          .execute()
      : Promise.resolve([]),
    entIds.length
      ? conn.query
          .selectFrom('dz_org_units')
          .selectAll()
          .where('enterpriseId', 'in', entIds)
          .execute()
      : Promise.resolve([]),
    ids.length
      ? conn.query
          .selectFrom('dz_profiles')
          .select(['projectId', 'items'])
          .where('projectId', 'in', ids)
          .execute()
      : Promise.resolve([]),
    ids.length
      ? conn.query
          .selectFrom('dz_exports')
          .select(['projectId', 'code'])
          .where('projectId', 'in', ids)
          .where('draft', '=', false)
          .execute()
      : Promise.resolve([]),
    openCommentTotalsByProjects(deps, ids, conn),
    usageByProject(deps),
  ]);

  const enterpriseOf = new Map<number, number>(
    siblings.map((s) => [Number(s.id), Number(s.enterpriseId)]),
  );
  const siblingIds = [...enterpriseOf.keys()];
  const materials =
    ids.length && siblingIds.length
      ? await conn.query
          .selectFrom('dz_materials')
          .select(['id', 'projectId', 'shared'])
          .where((eb) =>
            eb.or([
              eb('projectId', 'in', ids),
              eb.and([
                eb('shared', '=', true),
                eb('projectId', 'in', siblingIds),
              ]),
            ]),
          )
          .execute()
      : [];

  const users = await usersByIds(
    deps,
    membersRows.map((m) => String(m.userId)),
    conn,
  );
  const entById = new Map(enterprises.map((e) => [Number(e.id), e]));
  const focus = parseJson<string[]>(camp.focusCodes, []).filter(isArtifactCode);

  const rows = projects.map((p) => {
    const id = Number(p.id);
    const eid = Number(p.enterpriseId);
    const own = artifacts.filter((a) => Number(a.projectId) === id);
    const status = (code: string) =>
      asStr(own.find((a) => String(a.code) === code)?.status ?? 'not_started');
    const members = membersRows
      .filter((m) => Number(m.projectId) === id)
      .map((m) => ({
        userId: String(m.userId),
        nickname: userDisplayName(users, String(m.userId)),
        projectRole: String(m.projectRole) as ProjectRole,
        orgUnitId: m.orgUnitId != null ? Number(m.orgUnitId) : null,
      }));
    const profRow = profiles.find((r) => Number(r.projectId) === id);
    const startup = startupChecklist({
      orgUnits: units
        .filter((u) => Number(u.enterpriseId) === eid)
        .map((u) => ({
          name: String(u.name),
          kind: String(u.kind),
          headId: u.headId ? asStr(u.headId) : null,
          headName: u.headName ? asStr(u.headName) : null,
        })),
      team: members,
      materialCount: materials.filter(
        (m) =>
          Number(m.projectId) === id ||
          (Boolean(m.shared) && enterpriseOf.get(Number(m.projectId)) === eid),
      ).length,
      profileItems: parseJson<{ status: 'draft' | 'reviewed' | 'confirmed' }[]>(
        profRow?.items,
        [],
      ),
    });
    const lastAt = own.reduce<string | null>((latest, a) => {
      const at = toIso(a.updatedAt);
      return at && (!latest || at > latest) ? at : latest;
    }, null);
    const ent = entById.get(eid);
    return {
      id,
      name: String(p.name),
      year: Number(p.year),
      scene: String(p.scene),
      service: asStr(p.service ?? 'guided'),
      enterprise: {
        id: eid,
        name: ent ? String(ent.name) : '',
        shortName: ent ? String(ent.shortName) : '',
      },
      members: members.map((m) => ({
        userId: m.userId,
        nickname: m.nickname,
        projectRole: m.projectRole,
      })),
      enterpriseMembers: members.filter((m) =>
        ENTERPRISE_PROJECT_ROLES.includes(m.projectRole),
      ).length,
      startup: startup.map((s) => ({
        key: s.key,
        title: s.title,
        state: s.state,
        detail: s.detail,
        problems: s.problems,
      })),
      stages: STAGES.map((s) => {
        const gate = stageGateCodes(s.key);
        return {
          key: s.key,
          name: s.name,
          locked: gate.filter((c) => status(c) === 'locked').length,
          total: gate.length,
        };
      }),
      focus: focus.map((code) => ({ code, status: status(code) })),
      stuck: {
        stepDone: own.filter((a) => String(a.status) === 'step_done').length,
        inReview: own.filter((a) => String(a.status) === 'in_review').length,
        pendingConfirm: own.filter(
          (a) => String(a.status) === 'pending_confirm',
        ).length,
        stale: own.filter((a) => Boolean(a.stale)).length,
        comments: commentTotals.get(id) ?? 0,
      },
      exports: exportsRows.filter((e) => Number(e.projectId) === id).length,
      lockedTotal: own.filter(
        (a) =>
          String(a.status) === 'locked' &&
          ARTIFACTS.find((d) => d.code === String(a.code))?.priority !==
            'method',
      ).length,
      lastActivityAt: lastAt,
      usage: usage.get(id) ?? null,
    };
  });

  return { camp: formatCamp(camp), projects: rows };
}

export async function campEnroll(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    campId: number;
    year?: number;
    projectName?: string;
    consultantIds?: string[];
    leadConsultantId?: string;
    coConsultantIds?: string[];
    rows: {
      name: string;
      shortName: string;
      size?: string;
      adminUsername: string;
      adminNickname: string;
      adminPhone?: string;
    }[];
  },
) {
  const camp = await loadCamp(deps, caller, input.campId);
  const rows = Array.isArray(input.rows) ? input.rows.slice(0, 50) : [];
  if (!rows.length) {
    throw new DingzeError(400, '没有要开通的企业', 'INVALID_ARGUMENT');
  }
  const consultantIds = [
    ...new Set(
      [
        input.leadConsultantId,
        ...(Array.isArray(input.consultantIds) ? input.consultantIds : []),
        ...(Array.isArray(input.coConsultantIds) ? input.coConsultantIds : []),
      ]
        .map((x) => (x ? String(x).trim() : ''))
        .filter(Boolean),
    ),
  ];
  const year = Number(input.year) || new Date().getFullYear();
  const results = [];
  for (const row of rows) {
    try {
      const opened = await provisionEnterprise(deps, caller, {
        name: row.name,
        shortName: row.shortName,
        size: row.size === 'large' ? 'large' : 'sme',
        consultantIds,
        admin: {
          username: row.adminUsername,
          nickname: row.adminNickname,
          phone: row.adminPhone,
        },
      });
      const adminId = opened.admin?.user?.id;
      const project = await createProject(deps, caller, {
        enterpriseId: opened.enterprise.id,
        name: String(input.projectName ?? '').trim() || `${year} 年度战略落地`,
        year,
        scene: 'camp',
        service: 'guided',
        campId: Number(camp.id),
        members: [
          ...(adminId
            ? [{ userId: adminId, projectRole: 'ent_lead' as ProjectRole }]
            : []),
          ...consultantIds.map((userId) => ({
            userId,
            projectRole: 'consultant' as ProjectRole,
          })),
        ],
      });
      results.push({
        ok: true,
        enterprise: row.shortName,
        projectId: project.id,
        username: row.adminUsername,
        initialPassword: opened.admin?.initialPassword ?? null,
      });
    } catch (error) {
      results.push({
        ok: false,
        enterprise: row.shortName || row.name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { results };
}

export async function campAttach(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { campId: number | null; projectIds: number[] },
) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const campId = input.campId
    ? Number((await loadCamp(deps, caller, input.campId)).id)
    : null;
  const entIds = await userEnterpriseIds(deps, caller, access);
  const ids = (input.projectIds ?? []).map(Number).filter(Number.isInteger);
  if (!ids.length || !entIds.length) return { updated: 0 };
  const result = await deps.db
    .connection()
    .query.updateTable('dz_projects')
    .set({
      campId,
      ...(campId ? { scene: 'camp' } : {}),
      updatedById: requireCallerUserId(caller),
      updatedAt: new Date(),
    })
    .where('id', 'in', ids)
    .where('enterpriseId', 'in', entIds)
    .execute();
  return {
    updated: Number(result.updatedCount ?? 0),
  };
}

export async function campAccounts(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    projectId: number;
    rows: {
      nickname: string;
      username: string;
      phone?: string;
      email?: string;
      role?: string;
      dept?: string;
    }[];
  },
) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const project = await deps.db
    .connection()
    .query.selectFrom('dz_projects')
    .select(['id', 'enterpriseId'])
    .where('id', '=', Number(input.projectId))
    .executeTakeFirst();
  if (!project) throw new DingzeError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  return createUsers(deps, caller, {
    enterpriseId: Number(project.enterpriseId),
    projectIds: [Number(project.id)],
    rows: Array.isArray(input.rows) ? input.rows.slice(0, 50) : [],
  });
}

export async function campRemind(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { campId: number; projectIds?: number[] },
) {
  const detail = await campDetail(deps, caller, input.campId);
  const only =
    Array.isArray(input.projectIds) && input.projectIds.length
      ? new Set(input.projectIds.map(Number))
      : null;
  let sent = 0;
  const conn = deps.db.connection();
  for (const p of detail.projects) {
    if (only && !only.has(p.id)) continue;
    const missing = p.startup.filter((s) => s.state !== 'done');
    if (!missing.length) continue;
    const leads = p.members
      .filter((m) => m.projectRole === 'ent_lead')
      .map((m) => m.userId);
    if (!leads.length) continue;
    const proj = await conn.query
      .selectFrom('dz_projects')
      .select('spaceName')
      .where('id', '=', p.id)
      .executeTakeFirst();
    await notify(deps, caller, {
      projectId: p.id,
      spaceName: proj?.spaceName ? asStr(proj.spaceName) : null,
      userIds: leads,
      kind: 'startup',
      title: '开营前请把项目启动的几件事准备好',
      content: missing
        .map((s) => `${s.title}：${s.problems.join('；')}`)
        .join('\n'),
      link: `/projects/${p.id}/overview`,
    });
    sent++;
  }
  return { sent };
}

export async function campClose(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    campId: number;
    projects: { projectId: number; service: 'guided' | 'self' }[];
  },
) {
  const camp = await loadCamp(deps, caller, input.campId);
  const conn = deps.db.connection();
  const campProjs = await conn.query
    .selectFrom('dz_projects')
    .select('id')
    .where('campId', '=', Number(camp.id))
    .execute();
  const own = new Set(campProjs.map((p) => Number(p.id)));
  const actorId = requireCallerUserId(caller);
  const now = new Date();
  let updated = 0;
  for (const item of Array.isArray(input.projects) ? input.projects : []) {
    if (!own.has(Number(item.projectId))) continue;
    await conn.query
      .updateTable('dz_projects')
      .set({
        scene: 'inhouse',
        service: item.service === 'self' ? 'self' : 'guided',
        updatedById: actorId,
        updatedAt: now,
      })
      .where('id', '=', Number(item.projectId))
      .execute();
    updated++;
  }
  await conn.query
    .updateTable('dz_camps')
    .set({ status: 'closed', updatedById: actorId, updatedAt: now })
    .where('id', '=', Number(camp.id))
    .execute();
  return { updated };
}

export async function campInvites(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { campId: number; projectIds?: number[] },
) {
  const camp = await loadCamp(deps, caller, input.campId);
  const conn = deps.db.connection();
  const projects = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('campId', '=', Number(camp.id))
    .orderBy('id', 'asc')
    .execute();
  const entIds = [...new Set(projects.map((p) => Number(p.enterpriseId)))];
  const ents = entIds.length
    ? await conn.query
        .selectFrom('dz_enterprises')
        .select(['id', 'name', 'shortName'])
        .where('id', 'in', entIds)
        .execute()
    : [];
  const entById = new Map(ents.map((e) => [Number(e.id), e]));
  const only =
    Array.isArray(input.projectIds) && input.projectIds.length
      ? new Set(input.projectIds.map(Number))
      : null;
  const results = [];
  for (const raw of projects) {
    const p = normalizeProjectRow(raw);
    if (only && !only.has(p.id)) continue;
    const { invite, created } = await ensureTeamInvite(deps, caller, p, {
      maxUses: 20,
      days: 60,
    });
    const ent = entById.get(p.enterpriseId);
    results.push({
      projectId: p.id,
      enterprise: asStr(ent?.shortName || ent?.name || ''),
      code: String(invite.code),
      maxUses: Number(invite.maxUses ?? 20),
      expiresAt: toIso(invite.expiresAt),
      created,
    });
  }
  return { results };
}
