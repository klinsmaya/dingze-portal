import type { DatabaseConnection } from '@nocobase/db';

import {
  type ArtifactDef,
  type LifecycleAction,
  PROJECT_ROLE_LABELS,
  type ProjectRole,
  getArtifactDef,
  staleAdvice,
} from '@dingze/shared';
import type { ProjectContext, ProjectRow } from './access.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  actorDisplayName,
  requireCallerUserId,
  toIso,
  asStr,
} from './types.js';

export interface NotificationInput {
  projectId: number | null;
  spaceName: string | null;
  userIds: readonly string[];
  kind: string;
  title: string;
  content: string;
  link: string;
  code?: string;
}

export async function notify(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: NotificationInput,
  connection?: DatabaseConnection,
): Promise<void> {
  const self = caller.userId;
  const recipients = [...new Set(input.userIds)].filter(
    (id) => Boolean(id) && id !== self,
  );
  if (!recipients.length) return;
  const conn = connection ?? deps.db.connection();
  const now = new Date();
  for (const userId of recipients) {
    await conn.query
      .insertInto('dz_notifications')
      .values({
        userId,
        projectId: input.projectId ?? null,
        code: input.code ?? null,
        kind: input.kind,
        title: input.title,
        content: input.content,
        link: input.link,
        readAt: null,
        spaceName: input.spaceName ?? null,
        createdById: self,
        updatedById: self,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }
}

export async function projectMemberIds(
  deps: DingzeDeps,
  projectId: number,
  roles?: readonly ProjectRole[],
  connection?: DatabaseConnection,
): Promise<string[]> {
  const conn = connection ?? deps.db.connection();
  let q = conn.query
    .selectFrom('dz_project_members')
    .select('userId')
    .where('projectId', '=', projectId);
  if (roles?.length) {
    q = q.where('projectRole', 'in', [...roles]);
  }
  const rows = await q.execute();
  return rows.map((r) => String(r.userId));
}

const RECIPIENTS: Partial<
  Record<
    LifecycleAction,
    {
      roles?: ProjectRole[];
      kind: string;
      title: (name: string) => string;
      verb: string;
    }
  >
> = {
  stepDone: {
    roles: ['consultant'],
    kind: 'step_done',
    title: (n) => `《${n}》本步完成，待提交复核`,
    verb: '标记了本步完成',
  },
  submitReview: {
    roles: ['consultant'],
    kind: 'review',
    title: (n) => `《${n}》待复核`,
    verb: '提交了复核',
  },
  approve: {
    roles: ['ent_lead'],
    kind: 'confirm',
    title: (n) => `《${n}》复核通过，待企业确认`,
    verb: '复核通过',
  },
  returnToEdit: {
    roles: ['ent_lead', 'consultant'],
    kind: 'returned',
    title: (n) => `《${n}》被退回修改`,
    verb: '退回修改',
  },
  confirm: {
    kind: 'locked',
    title: (n) => `《${n}》已定版`,
    verb: '确认定版',
  },
  forceLock: {
    kind: 'locked',
    title: (n) => `《${n}》已定版`,
    verb: '强制定版',
  },
  reopen: {
    kind: 'reopened',
    title: (n) => `《${n}》已解锁重开`,
    verb: '解锁重开',
  },
  forceReturn: {
    kind: 'reopened',
    title: (n) => `《${n}》已退回重做`,
    verb: '强制退回',
  },
};

const SELF_RECIPIENTS: typeof RECIPIENTS = {
  stepDone: {
    roles: ['ent_lead'],
    kind: 'step_done',
    title: (n) => `《${n}》本步完成，待自查复核`,
    verb: '标记了本步完成',
  },
};

async function projectLabel(
  deps: DingzeDeps,
  project: Pick<ProjectRow, 'enterpriseId' | 'name'>,
  connection?: DatabaseConnection,
): Promise<string> {
  const conn = connection ?? deps.db.connection();
  const ent = await conn.query
    .selectFrom('dz_enterprises')
    .select(['shortName', 'name'])
    .where('id', '=', project.enterpriseId)
    .executeTakeFirst();
  const short = ent?.shortName || ent?.name;
  return short ? `${asStr(short)} · ${project.name}` : project.name;
}

export async function notifyTransition(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  action: LifecycleAction,
  extra: {
    reason?: string;
    rev?: number;
    stale: string[];
    bundled?: string[];
  },
  connection?: DatabaseConnection,
): Promise<void> {
  const projectId = pc.project.id;
  const label = await projectLabel(deps, pc.project, connection);
  const rule =
    (pc.actor.service === 'self' ? SELF_RECIPIENTS[action] : undefined) ??
    RECIPIENTS[action];
  if (rule) {
    const names = [def, ...(extra.bundled ?? []).map((c) => getArtifactDef(c))]
      .map((d) => `${d.specId} ${d.name}`)
      .join('、');
    const parts = [
      `${label} · ${names}：${actorDisplayName(caller)}${rule.verb}`,
    ];
    if (action === 'confirm' || action === 'forceLock') {
      parts.push(`版本 v${extra.rev}`);
    }
    if (extra.reason) parts.push(`原因：${extra.reason}`);
    await notify(
      deps,
      caller,
      {
        projectId,
        spaceName: pc.spaceName,
        userIds: await projectMemberIds(
          deps,
          projectId,
          rule.roles,
          connection,
        ),
        kind: rule.kind,
        code: def.code,
        title: rule.title(def.name),
        content: parts.join('；'),
        link: `/projects/${projectId}/workspace/${def.code}`,
      },
      connection,
    );
  }
  if (extra.stale.length) {
    const owners = await projectMemberIds(
      deps,
      projectId,
      ['ent_lead', 'consultant'],
      connection,
    );
    const conn = connection ?? deps.db.connection();
    const staleRows = await conn.query
      .selectFrom('dz_artifacts')
      .select(['code', 'status'])
      .where('projectId', '=', projectId)
      .where('code', 'in', extra.stale)
      .execute();
    const statusByCode = new Map(
      staleRows.map((r) => [String(r.code), String(r.status)]),
    );
    for (const code of extra.stale) {
      const target = getArtifactDef(code);
      const advice = staleAdvice(
        statusByCode.get(code) ?? '',
        pc.actor.service ?? 'guided',
      );
      await notify(
        deps,
        caller,
        {
          projectId,
          spaceName: pc.spaceName,
          userIds: owners,
          kind: 'stale',
          code,
          title: `《${target.name}》上游已变更`,
          content: `${label} · ${target.specId} ${target.name}：上游 ${def.specId} ${def.name}${action === 'reopen' || action === 'forceReturn' ? '已解锁重开' : '有新版本'}。${advice}`,
          link: `/projects/${projectId}/workspace/${code}`,
        },
        connection,
      );
    }
  }
}

export async function notifyAssignment(
  deps: DingzeDeps,
  caller: DingzeCaller,
  project: ProjectRow,
  members: { userId: string; projectRole: ProjectRole; isNew: boolean }[],
  connection?: DatabaseConnection,
): Promise<void> {
  const newlyAdded = members.filter((m) => m.isNew);
  if (!newlyAdded.length) return;
  const label = await projectLabel(deps, project, connection);
  for (const m of newlyAdded) {
    await notify(
      deps,
      caller,
      {
        projectId: project.id,
        spaceName: project.spaceName,
        userIds: [m.userId],
        kind: 'assigned',
        title: `你已加入项目「${project.name}」`,
        content: `${actorDisplayName(caller)}把你加入了项目「${label}」，项目角色：${PROJECT_ROLE_LABELS[m.projectRole] ?? m.projectRole}`,
        link: `/projects/${project.id}/overview`,
      },
      connection,
    );
  }
}

export async function myNotifications(
  deps: DingzeDeps,
  caller: DingzeCaller,
  params: { limit?: unknown; unread?: unknown },
) {
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const limit = Math.min(Math.max(Number(params.limit) || 30, 1), 100);
  const unreadOnly = params.unread === 'true' || params.unread === true;

  let listQuery = conn.query
    .selectFrom('dz_notifications')
    .selectAll()
    .where('userId', '=', userId);
  if (unreadOnly) listQuery = listQuery.where('readAt', 'is', null);

  const [rows, unreadRows] = await Promise.all([
    listQuery.orderBy('createdAt', 'desc').limit(limit).execute(),
    conn.query
      .selectFrom('dz_notifications')
      .select('id')
      .where('userId', '=', userId)
      .where('readAt', 'is', null)
      .execute(),
  ]);

  const projectIds = [
    ...new Set(
      rows
        .map((r) => (r.projectId != null ? Number(r.projectId) : null))
        .filter((x): x is number => x != null),
    ),
  ];
  const projectMap = new Map<number, string>();
  if (projectIds.length) {
    const projects = await conn.query
      .selectFrom('dz_projects')
      .select(['id', 'name'])
      .where('id', 'in', projectIds)
      .execute();
    for (const p of projects) projectMap.set(Number(p.id), String(p.name));
  }

  return {
    unread: unreadRows.length,
    items: rows.map((n) => ({
      id: Number(n.id),
      kind: String(n.kind),
      code: n.code ? asStr(n.code) : null,
      title: String(n.title),
      content: n.content ? asStr(n.content) : '',
      link: n.link ? asStr(n.link) : '',
      projectId: n.projectId != null ? Number(n.projectId) : null,
      projectName:
        n.projectId != null ? (projectMap.get(Number(n.projectId)) ?? '') : '',
      createdAt: toIso(n.createdAt) ?? '',
      readAt: toIso(n.readAt),
    })),
  };
}

export async function markNotificationsRead(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { ids?: unknown; all?: unknown },
): Promise<{ updated: number }> {
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const now = new Date();
  let q = conn.query
    .updateTable('dz_notifications')
    .set({ readAt: now, updatedAt: now })
    .where('userId', '=', userId)
    .where('readAt', 'is', null);
  if (input.all !== true) {
    const ids = Array.isArray(input.ids)
      ? input.ids.map(Number).filter(Number.isInteger)
      : [];
    if (!ids.length) return { updated: 0 };
    q = q.where('id', 'in', ids);
  }
  const result = await q.execute();
  const count = Number(result.updatedCount ?? 0);
  return { updated: count };
}
