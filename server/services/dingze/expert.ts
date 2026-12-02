import { asStr } from './types.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseConnection } from '@nocobase/db';

import {
  ARTIFACTS,
  EXPERT_STATUSES,
  EXPERT_TEXT_LIMIT,
  EXPERT_TOPICS,
  type ExpertAction,
  type ExpertActor,
  type ExpertStatus,
  canExpertAct,
  canRequestExpert,
  getArtifactDef,
  normalizeProjectRole,
} from '@dingze/shared';
import {
  type ProjectContext,
  rolesByUserIds,
  systemAccess,
  userEnterpriseIds,
} from './access.js';
import { notify, projectMemberIds } from './notify.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  parseJson,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

type Ref = { code: string; versionId: number; rev: number };

const EXPERT_ROLES: readonly string[] = [
  SYSTEM_ROLES.consultant,
  SYSTEM_ROLES.consultAdmin,
];

function expertText(
  value: unknown,
  label: string,
  { required = false, max = EXPERT_TEXT_LIMIT } = {},
): string {
  const s = asStr(value ?? '').trim();
  if (required && !s) {
    throw new DingzeError(400, `请填写${label}`, 'INVALID_ARGUMENT');
  }
  if (s.length > max) {
    throw new DingzeError(
      400,
      `${label}不能超过 ${max} 字`,
      'INVALID_ARGUMENT',
    );
  }
  return s;
}

async function enterpriseUsersWithRoles(
  deps: DingzeDeps,
  enterpriseId: number,
  roles: readonly string[],
  connection?: DatabaseConnection,
): Promise<{ id: string; name: string }[]> {
  const conn = connection ?? deps.db.connection();
  const members = await conn.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const uids = [...new Set(members.map((m) => String(m.userId)))];
  if (!uids.length) return [];
  const [roleMap, users] = await Promise.all([
    rolesByUserIds(deps, uids, conn),
    usersByIds(deps, uids, conn),
  ]);
  return uids
    .filter((id) => (roleMap.get(id) ?? []).some((r) => roles.includes(r)))
    .map((id) => ({ id, name: userDisplayName(users, id) }));
}

interface RequestScope {
  request: Record<string, unknown>;
  project: Record<string, unknown>;
  actor: ExpertActor;
}

async function loadRequest(
  deps: DingzeDeps,
  caller: DingzeCaller,
  id: unknown,
): Promise<RequestScope> {
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const request = await conn.query
    .selectFrom('dz_expert_requests')
    .selectAll()
    .where('id', '=', Number(id))
    .executeTakeFirst();
  if (!request) {
    throw new DingzeError(404, '咨询申请不存在或无权访问', 'NOT_FOUND');
  }
  const project = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('id', '=', Number(request.projectId))
    .executeTakeFirst();
  if (!project) {
    throw new DingzeError(404, '咨询申请不存在或无权访问', 'NOT_FOUND');
  }
  const access = await systemAccess(deps, caller, conn);
  const allowedEnts = await userEnterpriseIds(deps, caller, access, conn);
  if (!allowedEnts.includes(Number(project.enterpriseId))) {
    throw new DingzeError(404, '咨询申请不存在或无权访问', 'NOT_FOUND');
  }
  const membership = await conn.query
    .selectFrom('dz_project_members')
    .select('projectRole')
    .where('projectId', '=', Number(request.projectId))
    .where('userId', '=', userId)
    .executeTakeFirst();
  const actor: ExpertActor = {
    isAdmin: access.isOps,
    isApplicant: asStr(request.createdById ?? '') === userId,
    isExpert: asStr(request.expertId ?? '') === userId,
    projectRole: normalizeProjectRole(membership?.projectRole) ?? null,
  };
  if (!actor.isAdmin && !actor.isExpert && !actor.projectRole) {
    throw new DingzeError(404, '咨询申请不存在或无权访问', 'NOT_FOUND');
  }
  return { request, project, actor };
}

export async function listExpertRequests(
  deps: DingzeDeps,
  caller: DingzeCaller,
  params: { projectId?: unknown },
) {
  const userId = requireCallerUserId(caller);
  const access = await systemAccess(deps, caller);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  if (!enterpriseIds.length) return [];

  const conn = deps.db.connection();
  const projects = await conn.query
    .selectFrom('dz_projects')
    .select(['id', 'name', 'enterpriseId'])
    .where('enterpriseId', 'in', enterpriseIds)
    .execute();
  const projectMap = new Map(projects.map((p) => [Number(p.id), p]));
  const visibleProjectIds = projects.map((p) => Number(p.id));
  if (!visibleProjectIds.length) return [];

  let q = conn.query
    .selectFrom('dz_expert_requests')
    .selectAll()
    .where('projectId', 'in', visibleProjectIds);
  if (!access.isOps) {
    const memberships = await conn.query
      .selectFrom('dz_project_members')
      .select('projectId')
      .where('userId', '=', userId)
      .where('projectId', 'in', visibleProjectIds)
      .execute();
    const myProjectIds = memberships.map((m) => Number(m.projectId));
    if (myProjectIds.length) {
      q = q.where((eb) =>
        eb.or([
          eb('projectId', 'in', myProjectIds),
          eb('expertId', '=', userId),
        ]),
      );
    } else {
      q = q.where('expertId', '=', userId);
    }
  }
  if (params.projectId) {
    q = q.where('projectId', '=', Number(params.projectId));
  }
  const rows = await q.orderBy('createdAt', 'desc').limit(200).execute();
  const [ents, users] = await Promise.all([
    conn.query
      .selectFrom('dz_enterprises')
      .select(['id', 'name', 'shortName'])
      .where('id', 'in', enterpriseIds)
      .execute(),
    usersByIds(
      deps,
      rows.flatMap((r) => [
        r.createdById ? asStr(r.createdById) : null,
        r.expertId ? asStr(r.expertId) : null,
      ]),
      conn,
    ),
  ]);
  const entNames = new Map(
    ents.map((e) => [Number(e.id), asStr(e.shortName || e.name || '')]),
  );

  return rows.map((r) => {
    const proj = projectMap.get(Number(r.projectId));
    return {
      id: Number(r.id),
      projectId: Number(r.projectId),
      projectName: proj ? String(proj.name) : '',
      enterprise: proj ? (entNames.get(Number(proj.enterpriseId)) ?? '') : '',
      topic: asStr(r.topic ?? 'other'),
      title: asStr(r.title ?? ''),
      status: asStr(r.status ?? 'submitted') as ExpertStatus,
      applicant: userDisplayName(
        users,
        r.createdById ? asStr(r.createdById) : null,
      ),
      expert: userDisplayName(users, r.expertId ? asStr(r.expertId) : null),
      scheduledAt: toIso(r.scheduledAt),
      refs: parseJson<Ref[]>(r.refs, []).map((x) => x.code),
      at: toIso(r.createdAt) ?? '',
    };
  });
}

export async function expertRequestDetail(
  deps: DingzeDeps,
  caller: DingzeCaller,
  id: unknown,
) {
  const scope = await loadRequest(deps, caller, id);
  const r = scope.request;
  const projectId = Number(r.projectId);
  const enterpriseId = Number(scope.project.enterpriseId);
  const conn = deps.db.connection();
  const refs = parseJson<Ref[]>(r.refs, []);

  const versions = refs.length
    ? await conn.query
        .selectFrom('dz_artifact_versions')
        .select(['id', 'code', 'payload'])
        .where(
          'id',
          'in',
          refs.map((x) => x.versionId),
        )
        .where('projectId', '=', projectId)
        .execute()
    : [];
  const payloads: Record<string, unknown> = {};
  for (const v of versions) {
    payloads[String(v.code)] = parseJson<unknown>(v.payload, null);
  }

  const depsCodes = [
    ...new Set(refs.flatMap((x) => getArtifactDef(x.code)?.dependsOn ?? [])),
  ].filter((c) => !(c in payloads));
  const upstream: Record<string, unknown> = {};
  if (depsCodes.length) {
    const upRows = await conn.query
      .selectFrom('dz_artifacts')
      .select(['code', 'lockedVersionId'])
      .where('projectId', '=', projectId)
      .where('code', 'in', depsCodes)
      .where('status', '=', 'locked')
      .execute();
    const upVerIds = upRows
      .map((a) =>
        a.lockedVersionId != null ? Number(a.lockedVersionId) : null,
      )
      .filter((x): x is number => x != null);
    if (upVerIds.length) {
      const upVers = await conn.query
        .selectFrom('dz_artifact_versions')
        .select(['id', 'code', 'payload'])
        .where('id', 'in', upVerIds)
        .execute();
      for (const v of upVers) {
        upstream[String(v.code)] = parseJson<unknown>(v.payload, null);
      }
    }
  }

  const [ent, users] = await Promise.all([
    conn.query
      .selectFrom('dz_enterprises')
      .select(['name', 'shortName'])
      .where('id', '=', enterpriseId)
      .executeTakeFirst(),
    usersByIds(
      deps,
      [
        r.createdById ? asStr(r.createdById) : null,
        r.expertId ? asStr(r.expertId) : null,
      ],
      conn,
    ),
  ]);

  const status = String(r.status) as ExpertStatus;
  const can = Object.fromEntries(
    (['assign', 'schedule', 'answer', 'close', 'cancel'] as ExpertAction[]).map(
      (a) => [a, canExpertAct(a, status, scope.actor)],
    ),
  ) as Record<ExpertAction, boolean>;

  return {
    id: Number(r.id),
    projectId,
    projectName: asStr(scope.project.name ?? ''),
    enterprise: asStr(ent?.shortName || ent?.name || ''),
    topic: asStr(r.topic ?? 'other'),
    title: asStr(r.title ?? ''),
    status,
    applicant: userDisplayName(
      users,
      r.createdById ? asStr(r.createdById) : null,
    ),
    expert: userDisplayName(users, r.expertId ? asStr(r.expertId) : null),
    scheduledAt: toIso(r.scheduledAt),
    refs: refs.map((x) => x.code),
    at: toIso(r.createdAt) ?? '',
    question: asStr(r.question ?? ''),
    channel: asStr(r.channel ?? ''),
    minutes: asStr(r.minutes ?? ''),
    opinion: asStr(r.opinion ?? ''),
    answeredAt: toIso(r.answeredAt),
    closeNote: asStr(r.closeNote ?? ''),
    closedAt: toIso(r.closedAt),
    expertId: r.expertId ? asStr(r.expertId) : null,
    citations: refs.map((x) => ({
      ...x,
      name: getArtifactDef(x.code)?.name ?? x.code,
      payload: payloads[x.code] ?? null,
    })),
    upstream: { ...upstream, ...payloads },
    can,
    candidates: can.assign
      ? await enterpriseUsersWithRoles(deps, enterpriseId, EXPERT_ROLES, conn)
      : [],
  };
}

export async function createExpertRequest(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  input: {
    topic?: unknown;
    title?: unknown;
    question?: unknown;
    refs?: unknown;
  },
) {
  if (!canRequestExpert(pc.projectRole, pc.access.isConsultAdmin)) {
    throw new DingzeError(
      403,
      '你还没加入这个项目，不能申请专家咨询',
      'FORBIDDEN',
    );
  }
  const userId = requireCallerUserId(caller);
  const topic = asStr(input.topic ?? 'other');
  if (!(topic in EXPERT_TOPICS)) {
    throw new DingzeError(400, '咨询议题类型不正确', 'INVALID_ARGUMENT');
  }
  const title = expertText(input.title, '议题', { required: true, max: 100 });
  const question = expertText(input.question, '问题描述', { required: true });
  const projectId = pc.project.id;

  const codes = [
    ...new Set(Array.isArray(input.refs) ? input.refs.map(String) : []),
  ].filter((c) => ARTIFACTS.some((a) => a.code === c));
  const refs: Ref[] = [];
  const conn = deps.db.connection();
  if (codes.length) {
    const rows = await conn.query
      .selectFrom('dz_artifacts')
      .select(['code', 'status', 'lockedVersionId'])
      .where('projectId', '=', projectId)
      .where('code', 'in', codes)
      .execute();
    const verIds = rows
      .map((a) =>
        a.lockedVersionId != null ? Number(a.lockedVersionId) : null,
      )
      .filter((x): x is number => x != null);
    const vers = verIds.length
      ? await conn.query
          .selectFrom('dz_artifact_versions')
          .select(['id', 'rev'])
          .where('id', 'in', verIds)
          .execute()
      : [];
    const revById = new Map(vers.map((v) => [Number(v.id), Number(v.rev)]));
    for (const code of codes) {
      const a = rows.find((x) => String(x.code) === code);
      const vid = a?.lockedVersionId != null ? Number(a.lockedVersionId) : null;
      if (!a || String(a.status) !== 'locked' || !vid || !revById.has(vid)) {
        throw new DingzeError(
          400,
          `${code} 还没有定版，只能引用已定版成果`,
          'INVALID_ARGUMENT',
        );
      }
      refs.push({ code, versionId: vid, rev: revById.get(vid)! });
    }
  }

  const now = new Date();
  const created = await conn.repository('dz_expert_requests').createOne({
    values: {
      projectId,
      topic,
      title,
      question,
      refs,
      status: 'submitted',
      statusChangedAt: now,
      lifecycleVersion: 0,
      lifecycleDefinition: 'dingzeExpertRequests',
      spaceName: pc.spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    },
  });
  const reqId = Number(created.record.id);

  const admins = await enterpriseUsersWithRoles(
    deps,
    pc.enterpriseId,
    [SYSTEM_ROLES.consultAdmin],
    conn,
  );
  await notify(deps, caller, {
    projectId,
    spaceName: pc.spaceName,
    userIds: [
      ...admins.map((u) => u.id),
      ...(await projectMemberIds(deps, projectId, ['consultant'], conn)),
    ],
    kind: 'expert',
    title: `新的专家咨询申请：${title}`,
    content: `${EXPERT_TOPICS[topic as keyof typeof EXPERT_TOPICS]}｜${question.slice(0, 80)}`,
    link: `/expert/${reqId}`,
  });
  return { id: reqId };
}

export async function actOnExpertRequest(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: Record<string, unknown>,
) {
  const scope = await loadRequest(deps, caller, input.id);
  const r = scope.request;
  const reqId = Number(r.id);
  const projectId = Number(r.projectId);
  const enterpriseId = Number(scope.project.enterpriseId);
  const action = String(input.action) as ExpertAction;
  if (!['assign', 'schedule', 'answer', 'close', 'cancel'].includes(action)) {
    throw new DingzeError(400, '未知的操作', 'INVALID_ARGUMENT');
  }
  const from = String(r.status) as ExpertStatus;
  if (!canExpertAct(action, from, scope.actor)) {
    throw new DingzeError(
      403,
      `当前状态「${EXPERT_STATUSES[from]}」下你不能执行这个操作`,
      'FORBIDDEN',
    );
  }

  const wfParams = deps.workflowParams
    ? (await deps.workflowParams.getExpertParameters()).parameters
    : { requireCancelReason: false, allowApplicantCancelAfterScheduled: true };

  if (
    action === 'cancel' &&
    from === 'scheduled' &&
    !wfParams.allowApplicantCancelAfterScheduled &&
    !scope.actor.isAdmin
  ) {
    throw new DingzeError(
      403,
      '已预约的咨询申请不能由申请人直接撤回，请联系管理员',
      'FORBIDDEN',
    );
  }

  const userId = requireCallerUserId(caller);
  const title = asStr(r.title ?? '');
  const applicant = r.createdById ? asStr(r.createdById) : null;
  const expertId = r.expertId ? asStr(r.expertId) : null;
  const spaceName = r.spaceName ? asStr(r.spaceName) : null;

  const tell = async (
    userIds: (string | null | undefined)[],
    msgTitle: string,
    content: string,
  ) => {
    await notify(deps, caller, {
      projectId,
      spaceName,
      userIds: userIds.filter((x): x is string => Boolean(x)),
      kind: 'expert',
      title: msgTitle,
      content,
      link: `/expert/${reqId}`,
    });
  };

  let nextStatus: ExpertStatus = from;
  const patch: Record<string, unknown> = {};
  let notifyWork: () => Promise<void> = async () => undefined;

  if (action === 'assign') {
    const target = asStr(input.expertId ?? '').trim();
    const candidates = await enterpriseUsersWithRoles(
      deps,
      enterpriseId,
      EXPERT_ROLES,
    );
    const expert = candidates.find((c) => c.id === target);
    if (!expert) {
      throw new DingzeError(
        400,
        '请选择本企业空间里的咨询师',
        'INVALID_ARGUMENT',
      );
    }
    nextStatus = 'accepted';
    patch.expertId = target;
    patch.status = nextStatus;
    notifyWork = async () => {
      await tell(
        [target],
        `请你承接专家咨询：${title}`,
        '申请人已授权你查阅所引用的定版成果。',
      );
      await tell(
        [applicant],
        `专家咨询已受理：${title}`,
        `由 ${expert.name} 承接，稍后会和你预约沟通时间。`,
      );
    };
  } else if (action === 'schedule') {
    const at = new Date(asStr(input.scheduledAt ?? ''));
    if (Number.isNaN(at.getTime())) {
      throw new DingzeError(400, '请选择沟通时间', 'INVALID_ARGUMENT');
    }
    const channel = expertText(input.channel, '沟通方式', { max: 200 });
    nextStatus = 'scheduled';
    patch.scheduledAt = at;
    patch.channel = channel;
    patch.status = nextStatus;
    notifyWork = async () => {
      await tell(
        [applicant, scope.actor.isExpert ? null : expertId],
        `专家咨询已预约：${title}`,
        `${at.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}${channel ? `｜${channel}` : ''}`,
      );
    };
  } else if (action === 'answer') {
    const opinion = expertText(input.opinion, '专家意见', { required: true });
    const minutes = expertText(input.minutes, '会议纪要');
    nextStatus = 'answered';
    patch.opinion = opinion;
    patch.minutes = minutes;
    patch.status = nextStatus;
    patch.answeredAt = new Date();
    notifyWork = async () => {
      const leads = await projectMemberIds(deps, projectId, ['ent_lead']);
      await tell(
        [applicant, ...leads],
        `专家意见已给出：${title}`,
        opinion.slice(0, 120),
      );
    };
  } else if (action === 'close') {
    const closeNote = expertText(input.closeNote, '关闭说明', { max: 1000 });
    nextStatus = 'closed';
    patch.status = nextStatus;
    patch.closeNote = closeNote;
    patch.closedAt = new Date();
    notifyWork = async () => {
      await tell(
        [expertId],
        `专家咨询已关闭：${title}`,
        closeNote || '申请方已确认收到意见。',
      );
    };
  } else {
    const reason = expertText(input.closeNote, '撤回原因', {
      required: wfParams.requireCancelReason,
      max: 1000,
    });
    nextStatus = 'cancelled';
    patch.status = nextStatus;
    patch.closeNote = reason;
    patch.closedAt = new Date();
    notifyWork = async () => {
      await tell(
        [expertId, scope.actor.isApplicant ? null : applicant],
        `专家咨询已撤回：${title}`,
        reason || '—',
      );
    };
  }

  const now = new Date();
  const nextLcVersion = Number(r.lifecycleVersion ?? 0) + 1;
  await deps.db.transaction(async (conn) => {
    await conn.query
      .updateTable('dz_expert_requests')
      .set({
        ...patch,
        statusChangedAt: now,
        lifecycleVersion: nextLcVersion,
        lifecycleDefinition: 'dingzeExpertRequests',
        updatedById: userId,
        updatedAt: now,
      })
      .where('id', '=', reqId)
      .execute();

    await conn.query
      .insertInto('lifecycleTransitions')
      .values({
        lifecycle: 'dingzeExpertRequests',
        recordId: String(reqId),
        transition: action,
        from,
        to: nextStatus,
        actorId: userId,
        input: JSON.stringify({
          ...(patch.expertId ? { expertId: patch.expertId } : {}),
          ...(patch.closeNote ? { note: patch.closeNote } : {}),
        }),
        at: now,
        version: nextLcVersion,
        requestId: randomUUID(),
        requestKey: `exp:${reqId}:v${nextLcVersion}:${randomUUID().slice(0, 8)}`,
      })
      .execute();
  });

  await notifyWork();
  return { id: reqId };
}
