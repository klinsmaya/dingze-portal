import { randomUUID } from 'node:crypto';
import type { DatabaseConnection } from '@nocobase/db';

import {
  ARTIFACTS,
  type ArtifactDef,
  type ArtifactStatus,
  CONSULTANTS,
  type ImportSourceRow,
  type LifecycleAction,
  PLAN_BOOK_BUNDLE,
  type SelfReviewAnswer,
  type StateMap,
  canImportInto,
  canPerform,
  getArtifactDef,
  hasBlockingIssues,
  importBasis,
  importBlocker,
  isArtifactCode,
  memberManagerTier,
  missingSelfReview,
  nextStatus,
  normalizeProjectRole,
  selfReviewChecklist,
  staleTargets,
  unlockInfo,
  validateArtifact,
  validationApplies,
} from '@dingze/shared';
import type { ProjectContext } from './access.js';
import { openCommentCounts } from './comments.js';
import { notifyTransition } from './notify.js';
import { PLAN_BOOKS, currentSources } from './plan-book-sources.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  actorDisplayName,
  parseJson,
  requireCallerUserId,
  toIso,
  asStr,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

export function requireArtifactDef(code: unknown): ArtifactDef {
  if (typeof code !== 'string' || !isArtifactCode(code)) {
    throw new DingzeError(400, '未知的成果编号', 'UNKNOWN_ARTIFACT_CODE');
  }
  return getArtifactDef(code);
}

export async function loadStates(
  deps: DingzeDeps,
  projectId: number,
  connection?: DatabaseConnection,
): Promise<StateMap> {
  const conn = connection ?? deps.db.connection();
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .select(['code', 'status', 'stale', 'exception', 'stepDoneVersionId'])
    .where('projectId', '=', projectId)
    .execute();
  const states: StateMap = {};
  for (const row of rows) {
    states[String(row.code)] = {
      status: String(row.status) as ArtifactStatus,
      stale: Boolean(row.stale),
      exception: Boolean(row.exception),
      everCompleted: row.stepDoneVersionId != null,
    };
  }
  return states;
}

async function recordAudit(
  conn: DatabaseConnection,
  caller: DingzeCaller,
  pc: ProjectContext,
  values: {
    code?: string;
    action: string;
    reason?: string;
    fromStatus?: string;
    toStatus?: string;
    rev?: number;
    meta?: unknown;
  },
): Promise<void> {
  const userId = requireCallerUserId(caller);
  const now = new Date();
  await conn.query
    .insertInto('dz_audit_events')
    .values({
      projectId: pc.project.id,
      code: values.code ?? null,
      action: values.action,
      reason: values.reason ?? null,
      fromStatus: values.fromStatus ?? null,
      toStatus: values.toStatus ?? null,
      rev: values.rev ?? null,
      meta: values.meta !== undefined ? JSON.stringify(values.meta) : null,
      spaceName: pc.spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
}

async function recordLifecycleTransitionRow(
  conn: DatabaseConnection,
  recordId: number,
  transition: string,
  from: string | null,
  to: string,
  actorId: string,
  nextLifecycleVersion: number,
  input?: Record<string, unknown>,
): Promise<void> {
  const now = new Date();
  await conn.query
    .insertInto('lifecycleTransitions')
    .values({
      lifecycle: 'dingzeArtifacts',
      recordId: String(recordId),
      transition,
      from,
      to,
      actorId,
      input: input ? JSON.stringify(input) : null,
      at: now,
      version: nextLifecycleVersion,
      requestId: randomUUID(),
      requestKey: `art:${recordId}:v${nextLifecycleVersion}:${randomUUID().slice(0, 8)}`,
    })
    .execute();
}

async function ensureArtifact(
  conn: DatabaseConnection,
  caller: DingzeCaller,
  pc: ProjectContext,
  code: string,
): Promise<Record<string, unknown>> {
  const projectId = pc.project.id;
  const existing = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', code)
    .executeTakeFirst();
  if (existing) return existing;
  const userId = requireCallerUserId(caller);
  const now = new Date();
  const created = await conn.repository('dz_artifacts').createOne({
    values: {
      projectId,
      code,
      status: 'not_started',
      statusChangedAt: now,
      lifecycleVersion: 0,
      lifecycleDefinition: 'dingzeArtifacts',
      stale: false,
      exception: false,
      currentRev: 0,
      spaceName: pc.spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    },
  });
  return created.record;
}

function readableVersionId(
  upstream: Record<string, unknown> | undefined,
  sameStage: boolean,
): number | null {
  if (!upstream) return null;
  const locked =
    upstream.lockedVersionId != null ? Number(upstream.lockedVersionId) : null;
  if (!sameStage) return locked;
  return upstream.stepDoneVersionId != null
    ? Number(upstream.stepDoneVersionId)
    : locked;
}

function isReopened(row: Record<string, unknown> | undefined): boolean {
  return (
    Boolean(row) &&
    row?.stepDoneVersionId != null &&
    String(row?.status) === 'in_progress'
  );
}

async function upstreamState(
  conn: DatabaseConnection,
  projectId: number,
  def: ArtifactDef,
) {
  const refs: Record<string, number | null> = {};
  const reopened: string[] = [];
  if (!def.dependsOn.length) return { refs, reopened };
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', 'in', def.dependsOn)
    .execute();
  for (const code of def.dependsOn) {
    const row = rows.find((r) => String(r.code) === code);
    refs[code] = readableVersionId(
      row,
      getArtifactDef(code).stage === def.stage,
    );
    if (isReopened(row)) reopened.push(code);
  }
  return { refs, reopened };
}

export async function artifactDetail(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const [states, artifact] = await Promise.all([
    loadStates(deps, projectId, conn),
    conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .executeTakeFirst(),
  ]);

  let hydratedArtifact: Record<string, unknown> | null = null;
  let dissents: {
    id: number;
    content: string;
    createdAt: string;
    createdBy?: { nickname?: string };
  }[] = [];

  if (artifact) {
    const versionIds = [
      artifact.currentVersionId,
      artifact.stepDoneVersionId,
      artifact.lockedVersionId,
    ]
      .filter((x) => x != null)
      .map(Number);
    const [versions, dissentRows] = await Promise.all([
      versionIds.length
        ? conn.query
            .selectFrom('dz_artifact_versions')
            .selectAll()
            .where('id', 'in', [...new Set(versionIds)])
            .execute()
        : Promise.resolve([]),
      conn.query
        .selectFrom('dz_dissents')
        .selectAll()
        .where('projectId', '=', projectId)
        .where('code', '=', def.code)
        .orderBy('createdAt', 'desc')
        .execute(),
    ]);
    const toVersion = (id: unknown) => {
      if (id == null) return null;
      const v = versions.find((row) => Number(row.id) === Number(id));
      if (!v) return null;
      return {
        id: Number(v.id),
        rev: Number(v.rev),
        kind: String(v.kind),
        payload: parseJson<unknown>(v.payload, null),
        note: v.note ? asStr(v.note) : null,
        createdAt: toIso(v.createdAt) ?? '',
        createdById: v.createdById ? asStr(v.createdById) : undefined,
      };
    };
    hydratedArtifact = {
      id: Number(artifact.id),
      status: String(artifact.status),
      stale: Boolean(artifact.stale),
      staleReason: artifact.staleReason ? asStr(artifact.staleReason) : null,
      exception: Boolean(artifact.exception),
      currentRev: Number(artifact.currentRev ?? 0),
      lifecycleVersion: Number(artifact.lifecycleVersion ?? 0),
      currentVersion: toVersion(artifact.currentVersionId),
      stepDoneVersion: toVersion(artifact.stepDoneVersionId),
      lockedVersion: toVersion(artifact.lockedVersionId),
    };
    const users = await usersByIds(
      deps,
      dissentRows.map((d) => (d.createdById ? asStr(d.createdById) : null)),
      conn,
    );
    dissents = dissentRows.map((d) => ({
      id: Number(d.id),
      content: asStr(d.content ?? ''),
      createdAt: toIso(d.createdAt) ?? '',
      createdBy: {
        nickname: userDisplayName(
          users,
          d.createdById ? asStr(d.createdById) : null,
        ),
      },
    }));
  }

  return {
    code: def.code,
    unlock: unlockInfo(def, states),
    projectRole: pc.projectRole,
    artifact: hydratedArtifact,
    dissents,
  };
}

export interface SaveInput {
  payload: unknown;
  baseRev: number;
  note?: string;
  fromProposalId?: number;
  aiSuggested?: boolean;
  changes?: unknown;
}

const VIAS = ['edit', 'structure', 'chat', 'paste', 'undo', 'import'];

export function sanitizeChanges(raw: unknown, by: string): unknown[] {
  if (!Array.isArray(raw)) return [];
  const clip = (v: unknown) => {
    if (v === undefined || v === null) return null;
    const str = typeof v === 'string' ? v : JSON.stringify(v);
    return str.length > 300 ? `${str.slice(0, 300)}…` : str;
  };
  return raw.slice(-200).map((c: Record<string, unknown>) => ({
    via: VIAS.includes(String(c?.via)) ? c.via : 'edit',
    label: asStr(c?.label ?? '').slice(0, 200),
    at: typeof c?.at === 'string' ? c.at : new Date().toISOString(),
    by,
    commentId: c?.commentId ? Number(c.commentId) || null : null,
    changes: (Array.isArray(c?.changes) ? c.changes : [])
      .slice(0, 50)
      .map((e: Record<string, unknown>) => ({
        path: asStr(e?.path ?? '').slice(0, 200),
        kind: ['added', 'removed', 'changed'].includes(String(e?.kind))
          ? e.kind
          : 'changed',
        before: clip(e?.before),
        after: clip(e?.after),
      })),
  }));
}

export async function saveArtifact(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  input: SaveInput,
) {
  if (input.payload === undefined || input.payload === null) {
    throw new DingzeError(400, '缺少成果内容', 'INVALID_ARGUMENT');
  }
  const userId = requireCallerUserId(caller);
  const projectId = pc.project.id;

  return deps.db.transaction(async (conn) => {
    const states = await loadStates(deps, projectId, conn);
    const unlock = unlockInfo(def, states);
    if (!unlock.unlocked && !states[def.code]?.exception) {
      throw new DingzeError(
        409,
        unlock.waitingFor ?? '这一步尚未解锁',
        'LOCKED_STEP',
      );
    }

    const artifact = await ensureArtifact(conn, caller, pc, def.code);
    const artifactId = Number(artifact.id);
    const currentRev = Number(artifact.currentRev ?? 0);
    if (Number(input.baseRev) !== currentRev) {
      throw new DingzeError(
        409,
        '这份成果刚被其他人更新过，请刷新后再改',
        'CONFLICT',
        { currentRev },
      );
    }

    let previousRefs: Record<string, number | null> = {};
    if (artifact.currentVersionId != null) {
      const prev = await conn.query
        .selectFrom('dz_artifact_versions')
        .select('upstreamRefs')
        .where('id', '=', Number(artifact.currentVersionId))
        .executeTakeFirst();
      previousRefs = parseJson<Record<string, number | null>>(
        prev?.upstreamRefs,
        {},
      );
    }

    const from = String(artifact.status) as ArtifactStatus;
    const to = nextStatus('save', from, pc.actor);
    const isConsultant =
      Boolean(pc.projectRole) && CONSULTANTS.includes(pc.projectRole!);
    const kind =
      input.fromProposalId || input.aiSuggested
        ? 'ai_draft'
        : isConsultant
          ? 'consultant_revision'
          : 'enterprise_edit';
    const upstream = await upstreamState(conn, projectId, def);
    const now = new Date();
    const nextRev = currentRev + 1;

    const version = await conn.repository('dz_artifact_versions').createOne({
      values: {
        artifactId,
        projectId,
        code: def.code,
        rev: nextRev,
        kind,
        payload: input.payload as Record<string, unknown>,
        schemaVersion: 1,
        upstreamRefs: upstream.refs,
        note: input.note ?? null,
        changes: sanitizeChanges(input.changes, actorDisplayName(caller)),
        spaceName: pc.spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const versionId = Number(version.record.id);

    const wasStale = Boolean(artifact.stale);
    const stillStale = wasStale || upstream.reopened.length > 0;
    const existingBase = parseJson<Record<string, number | null> | null>(
      artifact.upstreamBase,
      null,
    );
    const lifecycleVersion = Number(artifact.lifecycleVersion ?? 0);
    const transitioned = from !== to;
    const nextLcVersion = transitioned
      ? lifecycleVersion + 1
      : lifecycleVersion;

    // Atomic optimistic-lock update on currentRev prevents lost updates under concurrent writes.
    const updated = await conn.query
      .updateTable('dz_artifacts')
      .set({
        status: to,
        ...(transitioned ? { statusChangedAt: now } : {}),
        lifecycleVersion: nextLcVersion,
        lifecycleDefinition: 'dingzeArtifacts',
        currentRev: nextRev,
        currentVersionId: versionId,
        stale: stillStale,
        staleReason: stillStale
          ? ((artifact.staleReason ? asStr(artifact.staleReason) : null) ??
            `${upstream.reopened.map((c) => getArtifactDef(c).specId).join('、')} 已解锁重开，正在修改`)
          : null,
        upstreamBase: stillStale
          ? JSON.stringify(existingBase ?? previousRefs)
          : null,
        updatedById: userId,
        updatedAt: now,
      })
      .where('id', '=', artifactId)
      .where('currentRev', '=', currentRev)
      .execute();

    const affected = Number(updated.updatedCount ?? 0);
    if (affected === 0) {
      throw new DingzeError(
        409,
        '这份成果刚被其他人更新过，请刷新后再改',
        'CONFLICT',
        { currentRev },
      );
    }

    if (transitioned) {
      await recordLifecycleTransitionRow(
        conn,
        artifactId,
        'startEdit',
        from,
        to,
        userId,
        nextLcVersion,
        { rev: nextRev, kind },
      );
    }

    if (input.fromProposalId) {
      await conn.query
        .updateTable('dz_proposals')
        .set({
          status: 'accepted',
          decidedById: userId,
          decidedAt: now,
          updatedById: userId,
          updatedAt: now,
        })
        .where('id', '=', input.fromProposalId)
        .where('projectId', '=', projectId)
        .where('status', '=', 'pending')
        .execute();
    }

    await recordAudit(conn, caller, pc, {
      code: def.code,
      action: 'save',
      fromStatus: from,
      toStatus: to,
      rev: nextRev,
      meta: { kind },
    });

    return { status: to, rev: nextRev, versionId };
  });
}

async function baseRefsOf(
  conn: DatabaseConnection,
  artifact: Record<string, unknown>,
): Promise<Record<string, number | null>> {
  const stored = parseJson<Record<string, number | null> | null>(
    artifact.upstreamBase,
    null,
  );
  if (stored) return stored;
  if (artifact.currentVersionId == null) return {};
  const v = await conn.query
    .selectFrom('dz_artifact_versions')
    .select('upstreamRefs')
    .where('id', '=', Number(artifact.currentVersionId))
    .executeTakeFirst();
  return parseJson<Record<string, number | null>>(v?.upstreamRefs, {});
}

const PROPAGATING: LifecycleAction[] = [
  'stepDone',
  'confirm',
  'forceLock',
  'reopen',
  'forceReturn',
];

async function readsCurrentUpstream(
  conn: DatabaseConnection,
  projectId: number,
  code: string,
  refs: Record<string, number | null>,
): Promise<boolean> {
  const def = getArtifactDef(code);
  if (!def.dependsOn.length) return true;
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', 'in', def.dependsOn)
    .execute();
  return def.dependsOn.every((dep) => {
    const row = rows.find((r) => String(r.code) === dep);
    if (!row) return refs[dep] == null;
    return (
      !isReopened(row) &&
      readableVersionId(row, getArtifactDef(dep).stage === def.stage) ===
        (refs[dep] ?? null)
    );
  });
}

async function markDownstreamStale(
  deps: DingzeDeps,
  conn: DatabaseConnection,
  pc: ProjectContext,
  def: ArtifactDef,
  reason: string,
  unconditional: boolean,
): Promise<string[]> {
  const projectId = pc.project.id;
  const states = await loadStates(deps, projectId, conn);
  const targets = staleTargets(def.code, states);
  if (!targets.length) return [];
  const source = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', def.code)
    .executeTakeFirst();

  const marked: string[] = [];
  const now = new Date();
  for (const code of targets) {
    const target = await conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', code)
      .executeTakeFirst();
    if (!target) continue;
    const refs = await baseRefsOf(conn, target);
    const latest = readableVersionId(
      source,
      getArtifactDef(code).stage === def.stage,
    );
    if (unconditional || refs[def.code] !== latest) {
      await conn.query
        .updateTable('dz_artifacts')
        .set({ stale: true, staleReason: reason, updatedAt: now })
        .where('id', '=', Number(target.id))
        .execute();
      marked.push(code);
    } else if (
      Boolean(target.stale) &&
      (await readsCurrentUpstream(conn, projectId, code, refs))
    ) {
      await conn.query
        .updateTable('dz_artifacts')
        .set({
          stale: false,
          staleReason: null,
          upstreamBase: null,
          updatedAt: now,
        })
        .where('id', '=', Number(target.id))
        .execute();
    }
  }
  return marked;
}

async function upstreamPayloads(
  conn: DatabaseConnection,
  projectId: number,
  def: ArtifactDef,
): Promise<Record<string, unknown>> {
  const codes = [...def.dependsOn, ...(def.reads ?? [])];
  if (!codes.length) return {};
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .select(['code', 'currentVersionId'])
    .where('projectId', '=', projectId)
    .where('code', 'in', codes)
    .execute();
  const versionIds = rows
    .map((r) =>
      r.currentVersionId != null ? Number(r.currentVersionId) : null,
    )
    .filter((x): x is number => x != null);
  const versions = versionIds.length
    ? await conn.query
        .selectFrom('dz_artifact_versions')
        .select(['id', 'payload'])
        .where('id', 'in', [...new Set(versionIds)])
        .execute()
    : [];
  const byId = new Map(
    versions.map((v) => [Number(v.id), parseJson<unknown>(v.payload, null)]),
  );
  return Object.fromEntries(
    rows.map((r) => [
      String(r.code),
      r.currentVersionId != null
        ? (byId.get(Number(r.currentVersionId)) ?? null)
        : null,
    ]),
  );
}

export async function transitionArtifact(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  action: LifecycleAction,
  reason?: string,
  extra: { answers?: SelfReviewAnswer[]; expectRev?: number } = {},
) {
  if (action === 'save') {
    throw new DingzeError(400, '保存请使用 saveArtifact', 'INVALID_ARGUMENT');
  }
  const userId = requireCallerUserId(caller);
  const projectId = pc.project.id;
  const wfParams = deps.workflowParams
    ? (await deps.workflowParams.getArtifactParameters()).parameters
    : {
        requireReturnReason: true,
        autoFlagDownstreamStale: true,
        requireSelfReviewChecklist: true,
        allowForceActions: true,
      };

  if (
    !wfParams.allowForceActions &&
    (action === 'forceLock' || action === 'forceReturn')
  ) {
    throw new DingzeError(
      403,
      '当前工作流参数已禁用强制定版 / 强制退回操作',
      'FORCE_ACTION_DISABLED',
    );
  }

  let selfReview: { items: number; answers: SelfReviewAnswer[] } | null = null;

  return deps.db.transaction(async (conn) => {
    const artifact = await conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .executeTakeFirst();
    if (!artifact || artifact.currentVersionId == null) {
      throw new DingzeError(409, '这份成果还没有内容', 'EMPTY_ARTIFACT');
    }
    const artifactId = Number(artifact.id);
    const currentRev = Number(artifact.currentRev ?? 0);
    if (
      extra.expectRev !== undefined &&
      Number(extra.expectRev) !== currentRev
    ) {
      throw new DingzeError(
        409,
        '这份成果刚被其他人更新过，请刷新后再操作',
        'CONFLICT',
        { currentRev },
      );
    }

    const from = String(artifact.status) as ArtifactStatus;
    const effectiveReason =
      action === 'returnToEdit' &&
      !wfParams.requireReturnReason &&
      !reason?.trim()
        ? '退回修改'
        : reason;
    const to = nextStatus(action, from, pc.actor, effectiveReason);

    if (action === 'stepDone') {
      const states = await loadStates(deps, projectId, conn);
      const unlock = unlockInfo(def, states);
      if (!unlock.unlocked && !artifact.exception) {
        throw new DingzeError(
          409,
          unlock.waitingFor ?? '这一步尚未解锁',
          'LOCKED_STEP',
        );
      }
    }

    const currentVersion = await conn.query
      .selectFrom('dz_artifact_versions')
      .selectAll()
      .where('id', '=', Number(artifact.currentVersionId))
      .executeTakeFirst();

    if (validationApplies(action, Boolean(artifact.exception))) {
      const upstream = await upstreamPayloads(conn, projectId, def);
      const issues = validateArtifact(
        def.code,
        parseJson<unknown>(currentVersion?.payload, null),
        upstream,
      );
      if (hasBlockingIssues(issues)) {
        throw new DingzeError(422, '还有未通过的校验', 'VALIDATION_FAILED', {
          issues,
        });
      }
      if (action === 'selfReview' && wfParams.requireSelfReviewChecklist) {
        const items = selfReviewChecklist(
          def.code,
          issues.filter((i) => i.level !== 'error').map((i) => i.message),
        );
        const answers = Array.isArray(extra.answers) ? extra.answers : [];
        const missing = missingSelfReview(items, answers);
        if (missing.length) {
          throw new DingzeError(
            422,
            `还有 ${missing.length} 条没有确认或说明理由`,
            'SELF_REVIEW_INCOMPLETE',
            { missing },
          );
        }
        selfReview = {
          items: items.length,
          answers: answers
            .filter((a) => items.some((i) => i.key === a.key))
            .map((a) => ({
              key: a.key,
              ok: Boolean(a.ok),
              note: String(a.note ?? '').slice(0, 500),
            })),
        };
      }
    }

    const bundle =
      PLAN_BOOKS.includes(def.code) && action === 'confirm'
        ? await conn.query
            .selectFrom('dz_artifacts')
            .selectAll()
            .where('projectId', '=', projectId)
            .where('code', 'in', PLAN_BOOK_BUNDLE)
            .execute()
        : [];
    if (PLAN_BOOKS.includes(def.code) && action === 'confirm') {
      const notReady = PLAN_BOOK_BUNDLE.filter((code) => {
        const row = bundle.find((b) => String(b.code) === code);
        return (
          !row || !['pending_confirm', 'locked'].includes(String(row.status))
        );
      });
      if (notReady.length) {
        const names = notReady
          .map(
            (code) =>
              `${getArtifactDef(code).specId} ${getArtifactDef(code).name}`,
          )
          .join('、');
        throw new DingzeError(
          409,
          `计划书引用的${names}还没有复核通过，请先完成这些表的复核`,
          'BUNDLE_NOT_READY',
        );
      }
    }

    const now = new Date();
    const nextLcVersion = Number(artifact.lifecycleVersion ?? 0) + 1;
    const updateValues: Record<string, unknown> = {
      status: to,
      statusChangedAt: now,
      lifecycleVersion: nextLcVersion,
      lifecycleDefinition: 'dingzeArtifacts',
      updatedById: userId,
      updatedAt: now,
    };
    if (['confirm', 'forceLock', 'reopen', 'forceReturn'].includes(action)) {
      updateValues.orgNotice = null;
    }
    if (action === 'stepDone') {
      updateValues.stepDoneVersionId = Number(artifact.currentVersionId);
    }
    if (action === 'confirm' || action === 'forceLock') {
      updateValues.lockedVersionId = Number(artifact.currentVersionId);
    }

    const updated = await conn.query
      .updateTable('dz_artifacts')
      .set(updateValues)
      .where('id', '=', artifactId)
      .where('status', '=', from)
      .execute();
    if (Number(updated.updatedCount ?? 0) === 0) {
      throw new DingzeError(
        409,
        '这份成果的状态刚被其他人更新过，请刷新后再试',
        'CONFLICT',
      );
    }

    await recordLifecycleTransitionRow(
      conn,
      artifactId,
      action,
      from,
      to,
      userId,
      nextLcVersion,
      {
        code: def.code,
        rev: currentRev,
        ...(reason ? { reason } : {}),
      },
    );

    const bundled: string[] = [];
    for (const row of bundle) {
      if (String(row.status) !== 'pending_confirm') continue;
      const bCode = String(row.code);
      const bId = Number(row.id);
      const bNextLc = Number(row.lifecycleVersion ?? 0) + 1;
      bundled.push(bCode);
      await conn.query
        .updateTable('dz_artifacts')
        .set({
          status: 'locked',
          statusChangedAt: now,
          lifecycleVersion: bNextLc,
          lockedVersionId: Number(row.currentVersionId),
          updatedById: userId,
          updatedAt: now,
        })
        .where('id', '=', bId)
        .execute();
      await recordLifecycleTransitionRow(
        conn,
        bId,
        'confirm',
        'pending_confirm',
        'locked',
        userId,
        bNextLc,
        { code: bCode, bundledWith: def.code },
      );
      await recordAudit(conn, caller, pc, {
        code: bCode,
        action: 'confirm',
        fromStatus: 'pending_confirm',
        toStatus: 'locked',
        rev: Number(row.currentRev ?? 0),
        meta: { with: def.code },
      });
    }

    if (
      PLAN_BOOKS.includes(def.code) &&
      (action === 'confirm' || action === 'forceLock')
    ) {
      const sources = await currentSources(deps, projectId, def.code, conn);
      await conn.query
        .updateTable('dz_artifact_versions')
        .set({ sources: JSON.stringify(sources), updatedAt: now })
        .where('id', '=', Number(artifact.currentVersionId))
        .execute();
    }

    let stale: string[] = [];
    if (PROPAGATING.includes(action) && wfParams.autoFlagDownstreamStale) {
      const reopening = action === 'reopen' || action === 'forceReturn';
      const label = reopening ? '已解锁重开' : '有新版本';
      stale = await markDownstreamStale(
        deps,
        conn,
        pc,
        def,
        `${def.specId} ${def.name}${label}`,
        reopening,
      );
    }

    await recordAudit(conn, caller, pc, {
      code: def.code,
      action,
      reason,
      fromStatus: from,
      toStatus: to,
      rev: currentRev,
      meta: { stale, ...(selfReview ? { selfReview } : {}) },
    });

    await notifyTransition(
      deps,
      caller,
      pc,
      def,
      action,
      { reason, rev: currentRev, stale, bundled },
      conn,
    );

    return { status: to, stale };
  });
}

const LIFECYCLE_EVENTS = [
  'stepDone',
  'submitReview',
  'approve',
  'selfReview',
  'returnToEdit',
  'confirm',
  'reopen',
  'forceLock',
  'forceReturn',
];

export interface LastEventInfo {
  action: string;
  reason: string | null;
  at: string | null;
  by: string | null;
}

export async function lastEvents(
  deps: DingzeDeps,
  projectIds: readonly number[],
  connection?: DatabaseConnection,
): Promise<Map<string, LastEventInfo>> {
  const out = new Map<string, LastEventInfo>();
  if (!projectIds.length) return out;
  const conn = connection ?? deps.db.connection();
  const events = await conn.query
    .selectFrom('dz_audit_events')
    .select([
      'projectId',
      'code',
      'action',
      'reason',
      'createdAt',
      'createdById',
    ])
    .where('projectId', 'in', [...projectIds])
    .where('action', 'in', LIFECYCLE_EVENTS)
    .orderBy('id', 'desc')
    .limit(2000)
    .execute();
  const users = await usersByIds(
    deps,
    events.map((e) => (e.createdById ? asStr(e.createdById) : null)),
    conn,
  );
  for (const e of events) {
    const key = `${Number(e.projectId)}:${String(e.code)}`;
    if (out.has(key)) continue;
    out.set(key, {
      action: String(e.action),
      reason: e.reason ? asStr(e.reason) : null,
      at: toIso(e.createdAt),
      by:
        userDisplayName(users, e.createdById ? asStr(e.createdById) : null) ||
        null,
    });
  }
  return out;
}

export async function projectProgress(
  deps: DingzeDeps,
  projectId: number,
  preloaded?: {
    rows: readonly Record<string, unknown>[];
    events: Map<string, LastEventInfo>;
  },
) {
  const rows =
    preloaded?.rows ??
    (await deps.db
      .connection()
      .query.selectFrom('dz_artifacts')
      .select([
        'projectId',
        'code',
        'status',
        'stale',
        'exception',
        'stepDoneVersionId',
      ])
      .where('projectId', '=', projectId)
      .execute());
  const events = preloaded?.events ?? (await lastEvents(deps, [projectId]));
  const states: StateMap = {};
  const byCode = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const code = String(r.code);
    byCode.set(code, r);
    states[code] = {
      status: String(r.status) as ArtifactStatus,
      stale: Boolean(r.stale),
      exception: Boolean(r.exception),
      everCompleted: r.stepDoneVersionId != null,
    };
  }
  return ARTIFACTS.map((def) => {
    const row = byCode.get(def.code);
    return {
      code: def.code,
      status: (row?.status as ArtifactStatus) ?? 'not_started',
      stale: Boolean(row?.stale),
      unlocked: unlockInfo(def, states).unlocked,
      lastEvent: events.get(`${projectId}:${def.code}`) ?? null,
    };
  });
}

export async function projectOverview(deps: DingzeDeps, pc: ProjectContext) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const [rows, events, comments, orgUnits, members] = await Promise.all([
    conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .execute(),
    lastEvents(deps, [projectId], conn),
    openCommentCounts(deps, projectId, conn),
    conn.query
      .selectFrom('dz_org_units')
      .selectAll()
      .where('enterpriseId', '=', pc.project.enterpriseId)
      .orderBy('sort', 'asc')
      .orderBy('id', 'asc')
      .execute(),
    conn.query
      .selectFrom('dz_project_members')
      .selectAll()
      .where('projectId', '=', projectId)
      .execute(),
  ]);

  const byCode = new Map(rows.map((r) => [String(r.code), r]));
  const states: StateMap = {};
  for (const r of rows) {
    states[String(r.code)] = {
      status: String(r.status) as ArtifactStatus,
      stale: Boolean(r.stale),
      exception: Boolean(r.exception),
      everCompleted: r.stepDoneVersionId != null,
    };
  }
  const users = await usersByIds(
    deps,
    members.map((m) => String(m.userId)),
    conn,
  );

  return {
    project: pc.project,
    orgUnits: orgUnits.map((o) => ({
      id: Number(o.id),
      name: String(o.name),
      kind: String(o.kind) as 'company' | 'department' | 'team',
      kindName: o.kindName ? asStr(o.kindName) : null,
      parentId: o.parentId != null ? Number(o.parentId) : null,
      headId: o.headId ? asStr(o.headId) : null,
      headName: o.headName ? asStr(o.headName) : null,
      duty: o.duty ? asStr(o.duty) : null,
      sort: Number(o.sort ?? 0),
    })),
    team: members
      .map((m) => ({
        userId: String(m.userId),
        nickname: userDisplayName(users, String(m.userId)),
        projectRole: normalizeProjectRole(String(m.projectRole)),
        orgUnitId: m.orgUnitId != null ? Number(m.orgUnitId) : null,
      }))
      .filter((m) => Boolean(m.projectRole)),
    projectRole: pc.projectRole,
    isConsultAdmin: pc.access.isConsultAdmin,
    isEntAdmin: pc.access.isEntAdmin,
    memberTier: memberManagerTier({
      isOps: pc.access.isOps,
      isEntAdmin: pc.access.isEntAdmin,
      projectRole: pc.joined ? pc.projectRole : null,
    }),
    artifacts: ARTIFACTS.map((def) => {
      const row = byCode.get(def.code);
      return {
        code: def.code,
        status: (row?.status as ArtifactStatus) ?? 'not_started',
        stale: Boolean(row?.stale),
        staleReason: row?.staleReason ? asStr(row.staleReason) : null,
        orgNotice: row?.orgNotice ? asStr(row.orgNotice) : null,
        exception: Boolean(row?.exception),
        currentRev: row?.currentRev != null ? Number(row.currentRev) : 0,
        updatedAt: toIso(row?.updatedAt),
        unlock: unlockInfo(def, states),
        openComments: comments[def.code] ?? 0,
        lastEvent: events.get(`${projectId}:${def.code}`) ?? null,
      };
    }),
  };
}

export async function recordDissent(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  content: string,
) {
  if (!pc.projectRole || !['ent_lead', 'member'].includes(pc.projectRole)) {
    throw new DingzeError(
      403,
      '只有参与共创的企业成员可以记录异议',
      'FORBIDDEN',
    );
  }
  if (!content?.trim()) {
    throw new DingzeError(400, '请填写异议内容', 'INVALID_ARGUMENT');
  }
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const artifact = await conn.query
    .selectFrom('dz_artifacts')
    .select(['currentVersionId'])
    .where('projectId', '=', pc.project.id)
    .where('code', '=', def.code)
    .executeTakeFirst();
  if (!artifact?.currentVersionId) {
    throw new DingzeError(409, '这份成果还没有内容', 'EMPTY_ARTIFACT');
  }
  const now = new Date();
  const created = await conn.repository('dz_dissents').createOne({
    values: {
      projectId: pc.project.id,
      code: def.code,
      versionId: Number(artifact.currentVersionId),
      content: content.trim(),
      spaceName: pc.spaceName,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    },
  });
  return created.record;
}

export async function grantStepException(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  reason: string,
) {
  if (pc.projectRole !== 'consultant' && !pc.access.isConsultAdmin) {
    throw new DingzeError(
      403,
      '只有咨询师或咨询管理员可以批准跳步例外',
      'FORBIDDEN',
    );
  }
  if (!reason?.trim()) {
    throw new DingzeError(400, '需要填写原因', 'REASON_REQUIRED');
  }
  const userId = requireCallerUserId(caller);
  return deps.db.transaction(async (conn) => {
    const artifact = await ensureArtifact(conn, caller, pc, def.code);
    const now = new Date();
    await conn.query
      .updateTable('dz_artifacts')
      .set({ exception: true, updatedById: userId, updatedAt: now })
      .where('id', '=', Number(artifact.id))
      .execute();
    await conn.query
      .insertInto('dz_step_exceptions')
      .values({
        projectId: pc.project.id,
        code: def.code,
        reason: reason.trim(),
        spaceName: pc.spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await recordAudit(conn, caller, pc, {
      code: def.code,
      action: 'grantException',
      reason: reason.trim(),
    });
    return { exception: true };
  });
}

export async function dismissOrgNotice(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  code: string,
  note?: string,
) {
  const selfLead = pc.actor.service === 'self' && pc.projectRole === 'ent_lead';
  if (!(
    pc.access.isConsultAdmin ||
    pc.projectRole === 'consultant' ||
    pc.projectRole === 'ent_lead' ||
    selfLead
  )) {
    throw new DingzeError(
      403,
      '只有咨询师或企业项目负责人可以确认不需要重开',
      'FORBIDDEN',
    );
  }
  const userId = requireCallerUserId(caller);
  return deps.db.transaction(async (conn) => {
    const row = await conn.query
      .selectFrom('dz_artifacts')
      .select(['id', 'orgNotice'])
      .where('projectId', '=', pc.project.id)
      .where('code', '=', code)
      .executeTakeFirst();
    if (!row?.orgNotice) return { ok: true };
    const notice = asStr(row.orgNotice);
    const now = new Date();
    await conn.query
      .updateTable('dz_artifacts')
      .set({ orgNotice: null, updatedById: userId, updatedAt: now })
      .where('id', '=', Number(row.id))
      .execute();
    await recordAudit(conn, caller, pc, {
      code,
      action: 'dismissOrgNotice',
      reason: String(note ?? '').slice(0, 500) || '组织变更不影响已定版内容',
      meta: { notice },
    });
    return { ok: true };
  });
}

export async function upstreamChanges(
  deps: DingzeDeps,
  pc: ProjectContext,
  def: ArtifactDef,
) {
  const projectId = pc.project.id;
  const conn = deps.db.connection();
  const artifact = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', def.code)
    .executeTakeFirst();
  if (!artifact) return { stale: false, staleReason: null, changes: [] };
  const base = await baseRefsOf(conn, artifact);
  const rows = def.dependsOn.length
    ? await conn.query
        .selectFrom('dz_artifacts')
        .selectAll()
        .where('projectId', '=', projectId)
        .where('code', 'in', def.dependsOn)
        .execute()
    : [];

  const load = async (id: number | null | undefined) => {
    if (!id) return null;
    const v = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev', 'payload', 'createdAt'])
      .where('id', '=', id)
      .executeTakeFirst();
    return v
      ? {
          rev: Number(v.rev),
          payload: parseJson<unknown>(v.payload, null),
          at: toIso(v.createdAt) ?? '',
        }
      : null;
  };

  const changes = [];
  for (const code of def.dependsOn) {
    const row = rows.find((r) => String(r.code) === code);
    const nowId = readableVersionId(
      row,
      getArtifactDef(code).stage === def.stage,
    );
    const wasId = base[code] ?? null;
    if (nowId === wasId && !isReopened(row)) continue;
    const upstreamDef = getArtifactDef(code);
    changes.push({
      code,
      specId: upstreamDef.specId,
      name: upstreamDef.plain,
      reopened: isReopened(row),
      from: await load(wasId),
      to: await load(nowId),
    });
  }
  return {
    stale: Boolean(artifact.stale),
    staleReason: artifact.staleReason ? asStr(artifact.staleReason) : null,
    changes,
  };
}

export async function acknowledgeUpstream(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  def: ArtifactDef,
  note?: string,
) {
  const userId = requireCallerUserId(caller);
  const projectId = pc.project.id;
  return deps.db.transaction(async (conn) => {
    const artifact = await conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', def.code)
      .executeTakeFirst();
    if (!artifact?.stale) return { ok: true };
    const status = String(artifact.status) as ArtifactStatus;
    const judge =
      pc.access.isConsultAdmin ||
      pc.projectRole === 'consultant' ||
      pc.projectRole === 'ent_lead';
    if (status === 'locked' ? !judge : !canPerform('save', pc.actor)) {
      throw new DingzeError(
        403,
        status === 'locked'
          ? '已定版的表由企业项目负责人或咨询师确认是否受影响'
          : '当前角色不能修改这张表',
        'FORBIDDEN',
      );
    }
    const upstream = await upstreamState(conn, projectId, def);
    if (upstream.reopened.length) {
      throw new DingzeError(
        409,
        `${upstream.reopened.map((c) => getArtifactDef(c).plain).join('、')}已解锁重开、正在修改，等它重新完成后再核对`,
        'UPSTREAM_REOPENED',
      );
    }
    const now = new Date();
    await conn.query
      .updateTable('dz_artifacts')
      .set({
        stale: false,
        staleReason: null,
        upstreamBase: JSON.stringify(upstream.refs),
        updatedById: userId,
        updatedAt: now,
      })
      .where('id', '=', Number(artifact.id))
      .execute();
    await recordAudit(conn, caller, pc, {
      code: def.code,
      action: 'acknowledgeUpstream',
      reason: String(note ?? '').slice(0, 500) || '已核对上游改动',
      meta: { refs: upstream.refs, reason: artifact.staleReason },
    });
    return { ok: true };
  });
}

async function importScope(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
) {
  if (!canImportInto(pc.projectRole, pc.access.isOps)) {
    throw new DingzeError(
      403,
      '只有企业项目负责人可以从已有项目带入',
      'FORBIDDEN',
    );
  }
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const projects = await conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('enterpriseId', '=', pc.project.enterpriseId)
    .where('id', '!=', pc.project.id)
    .orderBy('year', 'desc')
    .orderBy('createdAt', 'desc')
    .execute();
  if (pc.access.isOps || !projects.length) return projects;
  const mine = await conn.query
    .selectFrom('dz_project_members')
    .select('projectId')
    .where('userId', '=', userId)
    .where(
      'projectId',
      'in',
      projects.map((p) => Number(p.id)),
    )
    .execute();
  const ids = new Set(mine.map((m) => Number(m.projectId)));
  return projects.filter((p) => ids.has(Number(p.id)));
}

async function sourceRows(
  conn: DatabaseConnection,
  projectId: number,
): Promise<ImportSourceRow[]> {
  const rows = await conn.query
    .selectFrom('dz_artifacts')
    .select(['code', 'status', 'currentRev', 'lockedVersionId'])
    .where('projectId', '=', projectId)
    .execute();
  const lockedIds = rows
    .map((r) => (r.lockedVersionId != null ? Number(r.lockedVersionId) : null))
    .filter((x): x is number => x != null);
  const lockedRevs = new Map<number, number>();
  if (lockedIds.length) {
    const versions = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev'])
      .where('id', 'in', [...new Set(lockedIds)])
      .execute();
    for (const v of versions) lockedRevs.set(Number(v.id), Number(v.rev));
  }
  return rows.map((r) => ({
    code: String(r.code),
    status: String(r.status) as ArtifactStatus,
    currentRev: Number(r.currentRev ?? 0),
    lockedRev:
      r.lockedVersionId != null
        ? (lockedRevs.get(Number(r.lockedVersionId)) ?? null)
        : null,
  }));
}

export async function importSources(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
) {
  const projects = await importScope(deps, caller, pc);
  const conn = deps.db.connection();
  const target = await loadStates(deps, pc.project.id, conn);
  const out = [];
  for (const p of projects) {
    const pid = Number(p.id);
    const rows = await sourceRows(conn, pid);
    out.push({
      projectId: pid,
      name: String(p.name),
      year: Number(p.year),
      artifacts: ARTIFACTS.map((def) => {
        const source = rows.find((r) => r.code === def.code);
        return {
          code: def.code,
          basis: source && source.currentRev ? importBasis(source) : null,
          blocker: importBlocker(def.code, source, target[def.code]?.status),
          targetStatus: target[def.code]?.status ?? 'not_started',
        };
      }).filter((a) => Boolean(a.basis)),
    });
  }
  return out;
}

export async function importArtifacts(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  input: { sourceProjectId: unknown; codes: unknown },
) {
  const userId = requireCallerUserId(caller);
  const projects = await importScope(deps, caller, pc);
  const source = projects.find(
    (p) => Number(p.id) === Number(input.sourceProjectId),
  );
  if (!source) {
    throw new DingzeError(
      404,
      '来源项目不存在，或你不是它的成员',
      'PROJECT_NOT_FOUND',
    );
  }
  const codes = Array.isArray(input.codes)
    ? [...new Set(input.codes.map(String))]
    : [];
  if (!codes.length) {
    throw new DingzeError(400, '请选择要带入的表', 'INVALID_ARGUMENT');
  }
  const projectId = pc.project.id;
  const sourceId = Number(source.id);
  const name = String(source.name);
  const year = Number(source.year);
  const label = name.includes(String(year)) ? name : `${year} · ${name}`;

  return deps.db.transaction(async (conn) => {
    const rows = await sourceRows(conn, sourceId);
    const target = await loadStates(deps, projectId, conn);
    const imported: string[] = [];
    const skipped: { code: string; reason: string }[] = [];
    const now = new Date();
    for (const code of codes) {
      const from = rows.find((r) => r.code === code);
      const blocker = importBlocker(code, from, target[code]?.status);
      if (blocker || !from) {
        skipped.push({ code, reason: blocker ?? '来源项目这张表还没有内容' });
        continue;
      }
      const def = getArtifactDef(code);
      const basis = importBasis(from);
      const sourceArtifact = await conn.query
        .selectFrom('dz_artifacts')
        .select('id')
        .where('projectId', '=', sourceId)
        .where('code', '=', code)
        .executeTakeFirst();
      const sourceVersion = sourceArtifact
        ? await conn.query
            .selectFrom('dz_artifact_versions')
            .select(['payload'])
            .where('artifactId', '=', Number(sourceArtifact.id))
            .where('rev', '=', basis.rev)
            .executeTakeFirst()
        : undefined;
      if (!sourceVersion) {
        skipped.push({ code, reason: '来源版本读取失败' });
        continue;
      }
      const artifact = await ensureArtifact(conn, caller, pc, code);
      const artifactId = Number(artifact.id);
      const fromStatus = String(artifact.status) as ArtifactStatus;
      const rev = Number(artifact.currentRev ?? 0) + 1;
      const upstream = await upstreamState(conn, projectId, def);
      const version = await conn.repository('dz_artifact_versions').createOne({
        values: {
          artifactId,
          projectId,
          code,
          rev,
          kind: 'imported',
          payload: parseJson<Record<string, unknown> | null>(
            sourceVersion.payload,
            null,
          ),
          schemaVersion: 1,
          upstreamRefs: upstream.refs,
          note: `从《${label}》带入（${basis.label}）`,
          changes: [],
          spaceName: pc.spaceName,
          createdById: userId,
          updatedById: userId,
          createdAt: now,
          updatedAt: now,
        },
      });
      await conn.query
        .updateTable('dz_artifacts')
        .set({
          status: 'in_progress',
          statusChangedAt: now,
          currentRev: rev,
          currentVersionId: Number(version.record.id),
          updatedById: userId,
          updatedAt: now,
        })
        .where('id', '=', artifactId)
        .execute();
      await recordAudit(conn, caller, pc, {
        code,
        action: 'import',
        fromStatus,
        toStatus: 'in_progress',
        rev,
        meta: {
          sourceProjectId: sourceId,
          sourceRev: basis.rev,
          sourceLocked: basis.locked,
        },
      });
      imported.push(code);
    }
    return { imported, skipped };
  });
}
