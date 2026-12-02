import { asStr } from './types.js';
import {
  type ArtifactDef,
  GAP_CATEGORIES,
  GAP_STATUSES,
  GAP_TEXT_LIMIT,
  type GapStatus,
  canMoveGap,
} from '@dingze/shared';
import {
  type ProjectContext,
  requireOps,
  systemAccess,
  userEnterpriseIds,
} from './access.js';
import { notify } from './notify.js';
import {
  APP_VERSION,
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

function gapText(value: unknown, label: string, required = false): string {
  const s = asStr(value ?? '').trim();
  if (required && !s) {
    throw new DingzeError(400, `${label}不能为空`, 'INVALID_ARGUMENT');
  }
  if (s.length > GAP_TEXT_LIMIT) {
    throw new DingzeError(
      400,
      `${label}不能超过 ${GAP_TEXT_LIMIT} 字`,
      'INVALID_ARGUMENT',
    );
  }
  return s;
}

export async function addGuidanceGap(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  input: {
    category?: unknown;
    description?: unknown;
    expected?: unknown;
    excerpt?: unknown;
  },
) {
  const userId = requireCallerUserId(caller);
  const consultant = pc.projectRole === 'consultant';
  if (!consultant && !pc.access.isConsultAdmin) {
    throw new DingzeError(403, '只有咨询团队可以记录引导缺口', 'FORBIDDEN');
  }
  const category = asStr(input.category ?? 'missing');
  if (!(category in GAP_CATEGORIES)) {
    throw new DingzeError(400, '缺口类别不正确', 'INVALID_ARGUMENT');
  }
  const now = new Date();
  const created = await deps.db
    .connection()
    .repository('dz_guidance_gaps')
    .createOne({
      values: {
        projectId: pc.project.id,
        code: def.code,
        stage: def.stage,
        category,
        description: gapText(input.description, '缺口描述', true),
        expected: gapText(input.expected, '期望的引导'),
        excerpt: gapText(input.excerpt, '对话摘录'),
        pluginVersion: APP_VERSION,
        status: 'open',
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
  return { id: Number(created.record.id) };
}

export async function listGuidanceGaps(deps: DingzeDeps, caller: DingzeCaller) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const conn = deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_guidance_gaps')
    .selectAll()
    .orderBy('createdAt', 'desc')
    .execute();
  const enterpriseIds = await userEnterpriseIds(deps, caller, access, conn);
  const projectIds = [
    ...new Set(
      rows
        .map((g) => (g.projectId != null ? Number(g.projectId) : null))
        .filter((x): x is number => x != null),
    ),
  ];
  const projectsMap = new Map<number, { name: string; enterprise: string }>();
  if (projectIds.length && enterpriseIds.length) {
    const [found, ents] = await Promise.all([
      conn.query
        .selectFrom('dz_projects')
        .select(['id', 'name', 'enterpriseId'])
        .where('id', 'in', projectIds)
        .where('enterpriseId', 'in', enterpriseIds)
        .execute(),
      conn.query
        .selectFrom('dz_enterprises')
        .select(['id', 'name', 'shortName'])
        .where('id', 'in', enterpriseIds)
        .execute(),
    ]);
    const entName = new Map(
      ents.map((e) => [Number(e.id), asStr(e.shortName || e.name || '')]),
    );
    for (const p of found) {
      projectsMap.set(Number(p.id), {
        name: String(p.name),
        enterprise: entName.get(Number(p.enterpriseId)) ?? '',
      });
    }
  }
  const users = await usersByIds(
    deps,
    rows.flatMap((g) => [
      g.createdById ? asStr(g.createdById) : null,
      g.reviewedById ? asStr(g.reviewedById) : null,
    ]),
    conn,
  );
  return rows.map((g) => {
    const projectId = g.projectId != null ? Number(g.projectId) : null;
    return {
      id: Number(g.id),
      projectId,
      project: projectId ? (projectsMap.get(projectId) ?? null) : null,
      code: g.code ? asStr(g.code) : '',
      stage: g.stage ? asStr(g.stage) : '',
      category: asStr(g.category ?? 'missing'),
      description: asStr(g.description ?? ''),
      expected: asStr(g.expected ?? ''),
      excerpt: asStr(g.excerpt ?? ''),
      pluginVersion: asStr(g.pluginVersion ?? ''),
      status: asStr(g.status ?? 'open') as GapStatus,
      reviewNote: asStr(g.reviewNote ?? ''),
      shippedVersion: asStr(g.shippedVersion ?? ''),
      author: userDisplayName(
        users,
        g.createdById ? asStr(g.createdById) : null,
      ),
      reviewer: userDisplayName(
        users,
        g.reviewedById ? asStr(g.reviewedById) : null,
      ),
      reviewedAt: toIso(g.reviewedAt),
      at: toIso(g.createdAt) ?? '',
    };
  });
}

export async function reviewGuidanceGap(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    id?: unknown;
    status?: unknown;
    reviewNote?: unknown;
    shippedVersion?: unknown;
  },
) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const gap = await conn.query
    .selectFrom('dz_guidance_gaps')
    .selectAll()
    .where('id', '=', Number(input.id))
    .executeTakeFirst();
  if (!gap) throw new DingzeError(404, '引导缺口不存在', 'NOT_FOUND');
  const to = asStr(input.status ?? '') as GapStatus;
  if (!(to in GAP_STATUSES)) {
    throw new DingzeError(400, '评审状态不正确', 'INVALID_ARGUMENT');
  }
  const from = String(gap.status) as GapStatus;
  if (!canMoveGap(from, to)) {
    throw new DingzeError(
      409,
      `不能从「${GAP_STATUSES[from]}」改为「${GAP_STATUSES[to]}」`,
      'INVALID_STATE',
    );
  }
  const reviewNote = gapText(input.reviewNote, '评审意见');
  if (to === 'rejected' && !reviewNote) {
    throw new DingzeError(400, '不采纳时请写明理由', 'REASON_REQUIRED');
  }
  const shippedVersion = gapText(input.shippedVersion, '发布版本');
  if (to === 'shipped' && !shippedVersion) {
    throw new DingzeError(
      400,
      '请填写包含这条改进的版本号',
      'INVALID_ARGUMENT',
    );
  }
  const now = new Date();
  await conn.query
    .updateTable('dz_guidance_gaps')
    .set({
      status: to,
      reviewNote,
      shippedVersion:
        to === 'shipped' ? shippedVersion : (gap.shippedVersion ?? null),
      reviewedById: userId,
      reviewedAt: now,
      updatedById: userId,
      updatedAt: now,
    })
    .where('id', '=', Number(gap.id))
    .execute();

  if (gap.projectId != null && gap.createdById) {
    const project = await conn.query
      .selectFrom('dz_projects')
      .select(['id', 'spaceName'])
      .where('id', '=', Number(gap.projectId))
      .executeTakeFirst();
    if (project) {
      const excerpt = asStr(gap.description ?? '').slice(0, 60);
      await notify(deps, caller, {
        projectId: Number(project.id),
        spaceName: project.spaceName ? asStr(project.spaceName) : null,
        userIds: [asStr(gap.createdById)],
        kind: 'guidance_gap',
        code: gap.code ? asStr(gap.code) : undefined,
        title: `你记录的引导缺口${GAP_STATUSES[to]}`,
        content: `${asStr(gap.code ?? '')}：${excerpt}${reviewNote ? `｜评审意见：${reviewNote}` : ''}${to === 'shipped' ? `｜已随版本 ${shippedVersion} 发布` : ''}`,
        link: `/projects/${Number(project.id)}/workspace/${asStr(gap.code ?? '')}`,
      });
    }
  }
  return { id: Number(gap.id), status: to };
}
