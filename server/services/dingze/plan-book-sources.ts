import type { DatabaseConnection } from '@nocobase/db';

import { getArtifactDef } from '@dingze/shared';
import type { ProjectContext } from './access.js';
import { type DingzeDeps, DingzeError, parseJson, asStr } from './types.js';

export const PLAN_BOOKS = ['S3-07', 'S3-08'];

export type SourceBasis = 'locked' | 'draft' | 'at_time';
export type SourceRef = { versionId: number; rev: number; basis: SourceBasis };

const BASIS_LABELS: Record<SourceBasis, string> = {
  locked: '定版',
  draft: '草稿（未定版）',
  at_time: '计划书定版时的版本',
};

export async function currentSources(
  deps: DingzeDeps,
  projectId: number,
  code: string,
  connection?: DatabaseConnection,
): Promise<Record<string, SourceRef>> {
  const conn = connection ?? deps.db.connection();
  const depsList = getArtifactDef(code).dependsOn;
  if (!depsList.length) return {};
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .select(['code', 'status', 'lockedVersionId', 'currentVersionId'])
    .where('projectId', '=', projectId)
    .where('code', 'in', depsList)
    .execute();
  const versionIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.lockedVersionId, r.currentVersionId])
        .filter((x) => x != null)
        .map(Number),
    ),
  ];
  const versionMap = new Map<number, { id: number; rev: number }>();
  if (versionIds.length) {
    const versions = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev'])
      .where('id', 'in', versionIds)
      .execute();
    for (const v of versions) {
      versionMap.set(Number(v.id), { id: Number(v.id), rev: Number(v.rev) });
    }
  }
  const refs: Record<string, SourceRef> = {};
  for (const dep of depsList) {
    const row = rows.find((r) => String(r.code) === dep);
    if (!row) continue;
    const lockedId =
      row.status === 'locked' && row.lockedVersionId != null
        ? Number(row.lockedVersionId)
        : null;
    const version =
      (lockedId ? versionMap.get(lockedId) : undefined) ??
      (row.currentVersionId != null
        ? versionMap.get(Number(row.currentVersionId))
        : undefined);
    if (version) {
      refs[dep] = {
        versionId: version.id,
        rev: version.rev,
        basis: lockedId ? 'locked' : 'draft',
      };
    }
  }
  return refs;
}

async function sourcesAtLock(
  deps: DingzeDeps,
  projectId: number,
  code: string,
  plan: { rev: number; createdAt: unknown; updatedAt: unknown },
): Promise<Record<string, SourceRef>> {
  const conn = deps.db.connection();
  const event = await conn.query
    .selectFrom('dz_audit_events')
    .select(['createdAt'])
    .where('projectId', '=', projectId)
    .where('code', '=', code)
    .where('action', 'in', ['confirm', 'forceLock'])
    .where('toStatus', '=', 'locked')
    .where('rev', '=', plan.rev)
    .orderBy('id', 'desc')
    .executeTakeFirst();
  const lockAt = new Date(
    String(event?.createdAt ?? plan.updatedAt ?? plan.createdAt),
  ).getTime();

  const refs: Record<string, SourceRef> = {};
  for (const dep of getArtifactDef(code).dependsOn) {
    const row = await conn.query
      .selectFrom('dz_artifacts')
      .select(['id', 'lockedVersionId'])
      .where('projectId', '=', projectId)
      .where('code', '=', dep)
      .executeTakeFirst();
    if (!row) continue;
    if (row.lockedVersionId != null) {
      const locked = await conn.query
        .selectFrom('dz_artifact_versions')
        .select(['id', 'rev', 'createdAt'])
        .where('id', '=', Number(row.lockedVersionId))
        .executeTakeFirst();
      if (locked && new Date(String(locked.createdAt)).getTime() <= lockAt) {
        refs[dep] = {
          versionId: Number(locked.id),
          rev: Number(locked.rev),
          basis: 'locked',
        };
        continue;
      }
    }
    const before = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev'])
      .where('artifactId', '=', Number(row.id))
      .where('createdAt', '<=', new Date(lockAt))
      .orderBy('rev', 'desc')
      .executeTakeFirst();
    if (before) {
      refs[dep] = {
        versionId: Number(before.id),
        rev: Number(before.rev),
        basis: 'at_time',
      };
    }
  }
  return refs;
}

export async function planBookSources(
  deps: DingzeDeps,
  pc: ProjectContext,
  code: string,
) {
  if (!PLAN_BOOKS.includes(code)) {
    throw new DingzeError(400, '只有计划书需要来源版本', 'INVALID_ARGUMENT');
  }
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const row = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', code)
    .executeTakeFirst();
  if (!row || row.currentVersionId == null) {
    throw new DingzeError(404, '计划书还没有内容', 'NOT_FOUND');
  }
  const useLocked = row.status === 'locked' && row.lockedVersionId != null;
  const planVersionId = useLocked
    ? Number(row.lockedVersionId)
    : Number(row.currentVersionId);
  const plan = await conn.query
    .selectFrom('dz_artifact_versions')
    .selectAll()
    .where('id', '=', planVersionId)
    .executeTakeFirst();
  if (!plan) throw new DingzeError(404, '计划书版本不存在', 'NOT_FOUND');

  let refs: Record<string, SourceRef>;
  let recorded = true;
  if (useLocked) {
    const stored = parseJson<Record<string, SourceRef> | null>(
      plan.sources,
      null,
    );
    if (stored && Object.keys(stored).length) {
      refs = stored;
    } else {
      refs = await sourcesAtLock(deps, projectId, code, {
        rev: Number(plan.rev),
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt,
      });
      recorded = false;
    }
  } else {
    refs = await currentSources(deps, projectId, code);
  }

  const ids = Object.values(refs).map((r) => r.versionId);
  const versions = ids.length
    ? await conn.query
        .selectFrom('dz_artifact_versions')
        .select(['id', 'payload'])
        .where('id', 'in', ids)
        .execute()
    : [];
  const byId = new Map(
    versions.map((v) => [Number(v.id), parseJson<unknown>(v.payload, null)]),
  );
  const payloads: Record<string, unknown> = {};
  const sources = [];
  for (const [dep, ref] of Object.entries(refs)) {
    if (!byId.has(ref.versionId)) continue;
    payloads[dep] = byId.get(ref.versionId);
    const d = getArtifactDef(dep);
    sources.push({
      code: dep,
      specId: d.specId,
      name: d.name,
      rev: ref.rev,
      basis: ref.basis,
      basisLabel: BASIS_LABELS[ref.basis],
    });
  }
  return {
    code,
    locked: useLocked,
    rev: Number(plan.rev),
    payload: parseJson<unknown>(plan.payload, null),
    recorded,
    stale: Boolean(row.stale),
    staleReason: row.staleReason ? asStr(row.staleReason) : null,
    sources,
    payloads,
  };
}
