import { asStr } from './types.js';
import {
  ARTIFACTS,
  type ArtifactDef,
  type ArtifactStatus,
  diffPayloads,
  summarizeDiff,
} from '@dingze/shared';
import type { ProjectContext } from './access.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  parseJson,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

export async function artifactRegistry(deps: DingzeDeps, pc: ProjectContext) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const [rows, versions, events] = await Promise.all([
    conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .execute(),
    conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'code', 'rev', 'kind', 'createdAt', 'createdById'])
      .where('projectId', '=', projectId)
      .orderBy('code', 'asc')
      .orderBy('rev', 'asc')
      .execute(),
    conn.query
      .selectFrom('dz_audit_events')
      .select(['id', 'code', 'action', 'createdAt', 'createdById', 'toStatus'])
      .where('projectId', '=', projectId)
      .where('code', 'is not', null)
      .orderBy('createdAt', 'desc')
      .execute(),
  ]);

  const users = await usersByIds(
    deps,
    [
      ...versions.map((v) => (v.createdById ? asStr(v.createdById) : null)),
      ...events.map((e) => (e.createdById ? asStr(e.createdById) : null)),
    ],
    conn,
  );
  const byCode = new Map(rows.map((r) => [String(r.code), r]));

  const diffs = new Map<
    string,
    {
      aiRev: number;
      lockedRev: number;
      added: number;
      removed: number;
      changed: number;
    }
  >();
  const pairs: {
    code: string;
    aiId: number;
    aiRev: number;
    lockedId: number;
    lockedRev: number;
  }[] = [];
  for (const row of rows) {
    const lockedId =
      row.lockedVersionId != null ? Number(row.lockedVersionId) : null;
    if (!lockedId) continue;
    const code = String(row.code);
    const own = versions.filter((v) => String(v.code) === code);
    const locked = own.find((v) => Number(v.id) === lockedId);
    if (!locked) continue;
    const ai = own
      .filter(
        (v) =>
          String(v.kind) === 'ai_draft' && Number(v.rev) <= Number(locked.rev),
      )
      .pop();
    if (ai) {
      pairs.push({
        code,
        aiId: Number(ai.id),
        aiRev: Number(ai.rev),
        lockedId,
        lockedRev: Number(locked.rev),
      });
    }
  }
  if (pairs.length) {
    const payloads = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'payload'])
      .where(
        'id',
        'in',
        pairs.flatMap((p) => [p.aiId, p.lockedId]),
      )
      .execute();
    const payload = new Map(
      payloads.map((p) => [Number(p.id), parseJson<unknown>(p.payload, null)]),
    );
    for (const p of pairs) {
      const summary = summarizeDiff(
        diffPayloads(payload.get(p.aiId), payload.get(p.lockedId)),
      );
      diffs.set(p.code, { aiRev: p.aiRev, lockedRev: p.lockedRev, ...summary });
    }
  }

  return ARTIFACTS.map((def) => {
    const row = byCode.get(def.code);
    const own = versions.filter((v) => String(v.code) === def.code);
    const last = events.find((e) => String(e.code) === def.code);
    const lockedId =
      row?.lockedVersionId != null ? Number(row.lockedVersionId) : null;
    return {
      code: def.code,
      status: (row?.status as ArtifactStatus) ?? 'not_started',
      stale: Boolean(row?.stale),
      currentRev: row?.currentRev != null ? Number(row.currentRev) : 0,
      lockedRev:
        lockedId != null
          ? own.find((v) => Number(v.id) === lockedId)?.rev != null
            ? Number(own.find((v) => Number(v.id) === lockedId)!.rev)
            : null
          : null,
      updatedAt: toIso(row?.updatedAt),
      versions: {
        total: own.length,
        ai: own.filter((v) => String(v.kind) === 'ai_draft').length,
        enterprise: own.filter((v) => String(v.kind) === 'enterprise_edit')
          .length,
        consultant: own.filter((v) => String(v.kind) === 'consultant_revision')
          .length,
      },
      lastEvent: last
        ? {
            action: String(last.action),
            at: toIso(last.createdAt) ?? '',
            by: userDisplayName(
              users,
              last.createdById ? asStr(last.createdById) : null,
            ),
          }
        : null,
      aiDiff: diffs.get(def.code) ?? null,
    };
  });
}

export async function artifactHistory(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const [versions, events] = await Promise.all([
    conn.query
      .selectFrom('dz_artifact_versions')
      .select([
        'id',
        'rev',
        'kind',
        'note',
        'changes',
        'createdAt',
        'createdById',
      ])
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .orderBy('rev', 'desc')
      .execute(),
    conn.query
      .selectFrom('dz_audit_events')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .orderBy('createdAt', 'desc')
      .limit(200)
      .execute(),
  ]);
  const users = await usersByIds(
    deps,
    [
      ...versions.map((v) => (v.createdById ? asStr(v.createdById) : null)),
      ...events.map((e) => (e.createdById ? asStr(e.createdById) : null)),
    ],
    conn,
  );
  return {
    versions: versions.map((v) => ({
      rev: Number(v.rev),
      kind: String(v.kind),
      note: v.note ? asStr(v.note) : '',
      at: toIso(v.createdAt) ?? '',
      by: userDisplayName(users, v.createdById ? asStr(v.createdById) : null),
      changes: parseJson<unknown[]>(v.changes, []),
    })),
    events: events.map((e) => ({
      action: String(e.action),
      fromStatus: e.fromStatus ? asStr(e.fromStatus) : null,
      toStatus: e.toStatus ? asStr(e.toStatus) : null,
      rev: e.rev != null ? Number(e.rev) : null,
      reason: e.reason ? asStr(e.reason) : '',
      at: toIso(e.createdAt) ?? '',
      by: userDisplayName(users, e.createdById ? asStr(e.createdById) : null),
    })),
  };
}

const MAX_VALUE = 400;
function preview(value: unknown): string {
  if (value === undefined || value === null) return '';
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return str.length > MAX_VALUE ? `${str.slice(0, MAX_VALUE)}…` : str;
}

export async function versionPayload(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
  rev: unknown,
) {
  const conn = deps.db.connection();
  const v = await conn.query
    .selectFrom('dz_artifact_versions')
    .selectAll()
    .where('projectId', '=', pc.project.id)
    .where('code', '=', def.code)
    .where('rev', '=', Number(rev))
    .executeTakeFirst();
  if (!v) throw new DingzeError(404, '版本不存在', 'VERSION_NOT_FOUND');
  const users = await usersByIds(
    deps,
    [v.createdById ? asStr(v.createdById) : null],
    conn,
  );
  return {
    rev: Number(v.rev),
    kind: String(v.kind),
    at: toIso(v.createdAt) ?? '',
    by: userDisplayName(users, v.createdById ? asStr(v.createdById) : null),
    payload: parseJson<unknown>(v.payload, null),
  };
}

export async function versionDiff(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
  fromRev: unknown,
  toRev: unknown,
) {
  const from = Number(fromRev);
  const to = Number(toRev);
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    throw new DingzeError(400, '请选择要对比的两个版本', 'INVALID_ARGUMENT');
  }
  const rows = await deps.db
    .connection()
    .query.selectFrom('dz_artifact_versions')
    .select(['rev', 'payload'])
    .where('projectId', '=', pc.project.id)
    .where('code', '=', def.code)
    .where('rev', 'in', [from, to])
    .execute();
  const a = rows.find((r) => Number(r.rev) === from);
  const b = rows.find((r) => Number(r.rev) === to);
  if (!a || !b) throw new DingzeError(404, '版本不存在', 'VERSION_NOT_FOUND');
  const entries = diffPayloads(
    parseJson<unknown>(a.payload, null),
    parseJson<unknown>(b.payload, null),
  );
  return {
    from,
    to,
    summary: summarizeDiff(entries),
    entries: entries.slice(0, 300).map((e) => ({
      path: e.path,
      kind: e.kind,
      before: preview(e.before),
      after: preview(e.after),
    })),
    truncated: entries.length > 300,
  };
}

export async function deliveryBundle(deps: DingzeDeps, pc: ProjectContext) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const [rows, exportsRows] = await Promise.all([
    conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .execute(),
    conn.query
      .selectFrom('dz_exports')
      .selectAll()
      .where('projectId', '=', projectId)
      .orderBy('createdAt', 'desc')
      .limit(200)
      .execute(),
  ]);
  const versionIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.currentVersionId, r.lockedVersionId])
        .filter((x) => x != null)
        .map(Number),
    ),
  ];
  const versionMap = new Map<
    number,
    { id: number; rev: number; payload: unknown }
  >();
  if (versionIds.length) {
    const versions = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev', 'payload'])
      .where('id', 'in', versionIds)
      .execute();
    for (const v of versions) {
      versionMap.set(Number(v.id), {
        id: Number(v.id),
        rev: Number(v.rev),
        payload: parseJson<unknown>(v.payload, null),
      });
    }
  }
  const users = await usersByIds(
    deps,
    exportsRows.map((e) => (e.createdById ? asStr(e.createdById) : null)),
    conn,
  );
  return {
    artifacts: rows
      .filter((r) => r.currentVersionId != null)
      .map((r) => {
        const locked =
          r.lockedVersionId != null
            ? versionMap.get(Number(r.lockedVersionId))
            : undefined;
        const current =
          r.currentVersionId != null
            ? versionMap.get(Number(r.currentVersionId))
            : undefined;
        const useLocked = r.status === 'locked' && Boolean(locked);
        const version = useLocked ? locked : current;
        return {
          code: String(r.code),
          status: String(r.status),
          rev: version?.rev ?? 0,
          locked: useLocked,
          stale: Boolean(r.stale),
          staleReason: r.staleReason ? asStr(r.staleReason) : null,
          payload: version?.payload ?? null,
        };
      }),
    exports: exportsRows.map((e) => ({
      id: Number(e.id),
      code: String(e.code),
      rev: e.rev != null ? Number(e.rev) : 0,
      format: String(e.format),
      fileName: e.fileName ? asStr(e.fileName) : '',
      draft: Boolean(e.draft),
      at: toIso(e.createdAt) ?? '',
      by: userDisplayName(users, e.createdById ? asStr(e.createdById) : null),
    })),
  };
}

export async function recordExport(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  input: {
    rev?: unknown;
    format?: unknown;
    fileName?: unknown;
    draft?: unknown;
  },
) {
  const userId = requireCallerUserId(caller);
  const format = ['docx', 'xlsx', 'svg', 'png'].includes(String(input.format))
    ? String(input.format)
    : null;
  if (!format) {
    throw new DingzeError(400, '未知的导出格式', 'INVALID_ARGUMENT');
  }
  const now = new Date();
  await deps.db
    .connection()
    .query.insertInto('dz_exports')
    .values({
      projectId: pc.project.id,
      code: def.code,
      rev: Number(input.rev) || 0,
      format,
      fileName: asStr(input.fileName ?? '').slice(0, 200),
      draft: input.draft === true,
      spaceName: pc.spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  return { ok: true };
}
