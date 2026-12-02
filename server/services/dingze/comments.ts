import { asStr } from './types.js';
import type { DatabaseConnection } from '@nocobase/db';

import type { ArtifactDef } from '@dingze/shared';
import type { ProjectContext } from './access.js';
import { notify, projectMemberIds } from './notify.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  actorDisplayName,
  parseJson,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

const MAX_LENGTH = 2000;

function requireCommenter(pc: ProjectContext): void {
  if (pc.access.isConsultAdmin || pc.access.isOps) return;
  if (!pc.projectRole) {
    throw new DingzeError(403, '不是项目成员，不能批注', 'FORBIDDEN');
  }
}

export async function listComments(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
) {
  const conn = deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_comments')
    .selectAll()
    .where('projectId', '=', pc.project.id)
    .where('code', '=', def.code)
    .orderBy('createdAt', 'asc')
    .execute();
  const users = await usersByIds(
    deps,
    rows.map((r) => (r.createdById ? asStr(r.createdById) : null)),
    conn,
  );
  const all = rows.map((c) => {
    const authorId = c.createdById ? asStr(c.createdById) : '';
    return {
      id: Number(c.id),
      parentId: c.parentId != null ? Number(c.parentId) : null,
      anchor: c.anchor ? asStr(c.anchor) : null,
      anchors: parseJson<string[]>(c.anchors, []),
      anchorLabel: c.anchorLabel ? asStr(c.anchorLabel) : '',
      content: asStr(c.content ?? ''),
      mentions: parseJson<string[]>(c.mentions, []).map(String),
      rev: c.rev != null ? Number(c.rev) : null,
      resolved: Boolean(c.resolved),
      resolvedAt: toIso(c.resolvedAt),
      authorId,
      author: userDisplayName(users, authorId),
      at: toIso(c.createdAt) ?? '',
    };
  });
  return all
    .filter((c) => !c.parentId)
    .map((root) => ({
      ...root,
      replies: all.filter((c) => c.parentId === root.id),
    }));
}

export async function addComment(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  input: {
    anchor?: unknown;
    anchors?: unknown;
    anchorLabel?: unknown;
    content?: unknown;
    parentId?: unknown;
    mentions?: unknown;
  },
) {
  requireCommenter(pc);
  const userId = requireCallerUserId(caller);
  const content = asStr(input.content ?? '').trim();
  if (!content) {
    throw new DingzeError(400, '批注内容不能为空', 'INVALID_ARGUMENT');
  }
  if (content.length > MAX_LENGTH) {
    throw new DingzeError(
      400,
      `批注不能超过 ${MAX_LENGTH} 字`,
      'INVALID_ARGUMENT',
    );
  }
  const projectId = pc.project.id;

  return deps.db.transaction(async (conn) => {
    let root: Record<string, unknown> | undefined;
    if (input.parentId) {
      root = await conn.query
        .selectFrom('dz_comments')
        .selectAll()
        .where('id', '=', Number(input.parentId))
        .where('projectId', '=', projectId)
        .where('code', '=', def.code)
        .executeTakeFirst();
      if (!root) {
        throw new DingzeError(404, '要回复的批注不存在', 'COMMENT_NOT_FOUND');
      }
      if (root.parentId != null) {
        root = await conn.query
          .selectFrom('dz_comments')
          .selectAll()
          .where('id', '=', Number(root.parentId))
          .where('projectId', '=', projectId)
          .executeTakeFirst();
      }
    }

    const members = await projectMemberIds(deps, projectId, undefined, conn);
    const mentions = (
      Array.isArray(input.mentions) ? input.mentions.map(String) : []
    ).filter((id) => members.includes(id));

    const artifact = await conn.query
      .selectFrom('dz_artifacts')
      .select('currentRev')
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .executeTakeFirst();

    const now = new Date();
    const anchor = root
      ? root.anchor
        ? asStr(root.anchor)
        : null
      : input.anchor
        ? asStr(input.anchor).slice(0, 200)
        : null;
    const anchors = root
      ? parseJson<string[]>(root.anchors, [])
      : Array.isArray(input.anchors)
        ? input.anchors.slice(0, 50).map((a) => String(a).slice(0, 200))
        : [];
    const anchorLabel = root
      ? asStr(root.anchorLabel ?? '')
      : asStr(input.anchorLabel ?? '').slice(0, 200);

    const created = await conn.repository('dz_comments').createOne({
      values: {
        projectId,
        code: def.code,
        anchor,
        anchors,
        anchorLabel,
        content,
        parentId: root ? Number(root.id) : null,
        mentions,
        rev: artifact?.currentRev != null ? Number(artifact.currentRev) : 0,
        resolved: false,
        spaceName: pc.spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const commentId = Number(created.record.id);

    if (root && Boolean(root.resolved)) {
      await conn.query
        .updateTable('dz_comments')
        .set({
          resolved: false,
          resolvedById: null,
          resolvedAt: null,
          updatedById: userId,
          updatedAt: now,
        })
        .where('id', '=', Number(root.id))
        .execute();
    }

    const author = actorDisplayName(caller);
    const where = anchorLabel ? `「${anchorLabel}」` : '整张表';
    const excerpt = content.length > 60 ? `${content.slice(0, 60)}…` : content;
    const threadId = root ? Number(root.id) : commentId;
    const link = `/projects/${projectId}/workspace/${def.code}?comment=${threadId}`;
    const base = {
      projectId,
      spaceName: pc.spaceName,
      code: def.code,
      link,
    };

    if (mentions.length) {
      await notify(
        deps,
        caller,
        {
          ...base,
          userIds: mentions,
          kind: 'mention',
          title: `${author}在《${def.name}》里提到了你`,
          content: `${where}：${excerpt}`,
        },
        conn,
      );
    }

    let others: string[];
    if (root) {
      const rootId = Number(root.id);
      const threadRows = await conn.query
        .selectFrom('dz_comments')
        .select('createdById')
        .where('projectId', '=', projectId)
        .where((eb) =>
          eb.or([eb('id', '=', rootId), eb('parentId', '=', rootId)]),
        )
        .execute();
      others = threadRows
        .map((r) => (r.createdById ? asStr(r.createdById) : ''))
        .filter(Boolean);
    } else {
      others = await projectMemberIds(
        deps,
        projectId,
        ['ent_lead', 'consultant'],
        conn,
      );
    }
    others = others.filter((id) => !mentions.includes(id));
    if (others.length) {
      await notify(
        deps,
        caller,
        {
          ...base,
          userIds: others,
          kind: 'comment',
          title: root
            ? `${author}回复了《${def.name}》的批注`
            : `${author}批注了《${def.name}》`,
          content: `${where}：${excerpt}`,
        },
        conn,
      );
    }
    return { id: commentId };
  });
}

export async function resolveComment(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  input: { id?: unknown; resolved?: unknown },
) {
  requireCommenter(pc);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const comment = await conn.query
    .selectFrom('dz_comments')
    .selectAll()
    .where('id', '=', Number(input.id))
    .where('projectId', '=', pc.project.id)
    .executeTakeFirst();
  if (!comment) {
    throw new DingzeError(404, '批注不存在', 'COMMENT_NOT_FOUND');
  }
  if (comment.parentId != null) {
    throw new DingzeError(400, '请在批注主题上标记解决', 'INVALID_ARGUMENT');
  }
  const allowed =
    pc.access.isConsultAdmin ||
    asStr(comment.createdById ?? '') === userId ||
    ['ent_lead', 'consultant'].includes(pc.projectRole ?? '');
  if (!allowed) {
    throw new DingzeError(
      403,
      '只有批注人、企业项目负责人或咨询师可以标记解决',
      'FORBIDDEN',
    );
  }
  const resolved = input.resolved !== false;
  const now = new Date();
  await conn.query
    .updateTable('dz_comments')
    .set({
      resolved,
      resolvedById: resolved ? userId : null,
      resolvedAt: resolved ? now : null,
      updatedById: userId,
      updatedAt: now,
    })
    .where('id', '=', Number(comment.id))
    .execute();
  return { resolved };
}

export async function openCommentCounts(
  deps: DingzeDeps,
  projectId: number,
  connection?: DatabaseConnection,
): Promise<Record<string, number>> {
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_comments')
    .select('code')
    .where('projectId', '=', projectId)
    .where('parentId', 'is', null)
    .where('resolved', '=', false)
    .execute();
  const out: Record<string, number> = {};
  for (const r of rows) {
    const code = String(r.code);
    out[code] = (out[code] ?? 0) + 1;
  }
  return out;
}

/** Batched unresolved comment counts across many projects in ONE query (eliminates V2 N+1). */
export async function openCommentTotalsByProjects(
  deps: DingzeDeps,
  projectIds: readonly number[],
  connection?: DatabaseConnection,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!projectIds.length) return out;
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_comments')
    .select('projectId')
    .where('projectId', 'in', [...projectIds])
    .where('parentId', 'is', null)
    .where('resolved', '=', false)
    .execute();
  for (const r of rows) {
    const pid = Number(r.projectId);
    out.set(pid, (out.get(pid) ?? 0) + 1);
  }
  return out;
}
