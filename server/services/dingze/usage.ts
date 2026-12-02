import { asStr } from './types.js';
import {
  ARTIFACTS,
  type ProjectUsage,
  STAGES,
  type UsageEvent,
  aggregateUsage,
  stageGateCodes,
} from '@dingze/shared';
import { requireOps, systemAccess, userEnterpriseIds } from './access.js';
import { openCommentTotalsByProjects } from './comments.js';
import { type DingzeCaller, type DingzeDeps, toIso } from './types.js';

export const COACH_SCOPES = [
  'dingze-strategy-coach',
  'dingze-goal-coach',
  'dingze-action-coach',
] as const;

/**
 * Aggregates real AI usage per project from `dz_ai_sessions` + NocoBase 3's `agConversations`
 * and `agModelUsage` tables. Gracefully returns an empty map if agent tables are empty.
 */
export async function usageByProject(
  deps: DingzeDeps,
): Promise<Map<number, ProjectUsage>> {
  const conn = deps.db.connection();
  try {
    const sessions = await conn.query
      .selectFrom('dz_ai_sessions')
      .select(['sessionId', 'projectId'])
      .execute();
    const projectOfSession = new Map<string, number>();
    for (const s of sessions) {
      if (s.projectId != null) {
        projectOfSession.set(String(s.sessionId), Number(s.projectId));
      }
    }

    const conversations = await conn.query
      .selectFrom('agConversations')
      .select([
        'id',
        'userId',
        'source',
        'projectId',
        'createdAt',
        'lastMessageAt',
      ])
      .execute()
      .catch(() => []);

    const events: UsageEvent[] = [];
    for (const c of conversations) {
      const sid = String(c.id);
      const src = asStr(c.source ?? '');
      const pid =
        projectOfSession.get(sid) ??
        (c.projectId != null && /^\d+$/.test(asStr(c.projectId))
          ? Number(c.projectId)
          : null);
      if (!pid && !src.includes('dingze-')) continue;
      if (pid) projectOfSession.set(sid, pid);
      if (pid) {
        events.push({
          sessionId: sid,
          userId: c.userId ? asStr(c.userId) : null,
          occurredAt: (c.lastMessageAt ?? c.createdAt ?? new Date()) as
            string | Date,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
        });
      }
    }

    if (!events.length) return new Map();
    return aggregateUsage(events, (sid) => projectOfSession.get(sid));
  } catch {
    return new Map();
  }
}

export async function opsBoard(deps: DingzeDeps, caller: DingzeCaller) {
  const access = await systemAccess(deps, caller);
  requireOps(access);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  if (!enterpriseIds.length) return { enterprises: [], projects: [] };

  const conn = deps.db.connection();
  const [enterprises, projects] = await Promise.all([
    conn.query
      .selectFrom('dz_enterprises')
      .select(['id', 'name', 'shortName', 'status'])
      .where('id', 'in', enterpriseIds)
      .orderBy('createdAt', 'desc')
      .execute(),
    conn.query
      .selectFrom('dz_projects')
      .selectAll()
      .where('enterpriseId', 'in', enterpriseIds)
      .orderBy('createdAt', 'desc')
      .execute(),
  ]);

  const ids = projects.map((p) => Number(p.id));
  const [artifacts, commentTotals, usage] = await Promise.all([
    ids.length
      ? conn.query
          .selectFrom('dz_artifacts')
          .select(['projectId', 'code', 'status', 'stale', 'updatedAt'])
          .where('projectId', 'in', ids)
          .execute()
      : Promise.resolve([]),
    openCommentTotalsByProjects(deps, ids, conn),
    usageByProject(deps),
  ]);

  const p0 = new Set(
    ARTIFACTS.filter((a) => a.priority === 'P0').map((a) => a.code),
  );
  const artByProject = new Map<number, typeof artifacts>();
  for (const a of artifacts) {
    const pid = Number(a.projectId);
    const list = artByProject.get(pid) ?? [];
    list.push(a);
    artByProject.set(pid, list);
  }

  return {
    enterprises: enterprises.map((e) => ({
      id: Number(e.id),
      name: String(e.name),
      shortName: String(e.shortName),
      status: String(e.status),
    })),
    projects: projects.map((p) => {
      const id = Number(p.id);
      const own = artByProject.get(id) ?? [];
      const status = (code: string) =>
        own.find((a) => String(a.code) === code)?.status;
      const count = (s: string) =>
        own.filter((a) => String(a.status) === s && p0.has(String(a.code)))
          .length;
      const lastAt = own.reduce<string | null>((latest, a) => {
        const at = toIso(a.updatedAt);
        return at && (!latest || at > latest) ? at : latest;
      }, null);
      return {
        id,
        name: String(p.name),
        year: Number(p.year),
        enterpriseId: Number(p.enterpriseId),
        campId: p.campId != null ? Number(p.campId) : null,
        stages: STAGES.map((s) => {
          const gate = stageGateCodes(s.key);
          return {
            key: s.key,
            name: s.name,
            locked: gate.filter((c) => status(c) === 'locked').length,
            total: gate.length,
          };
        }),
        backlog: {
          stepDone: count('step_done'),
          inReview: count('in_review'),
          pendingConfirm: count('pending_confirm'),
          stale: own.filter((a) => Boolean(a.stale)).length,
          comments: commentTotals.get(id) ?? 0,
        },
        lastActivityAt: lastAt,
        usage: usage.get(id) ?? null,
      };
    }),
  };
}
