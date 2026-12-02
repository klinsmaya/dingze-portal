import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import type {
  OnlineAgentJson,
  OnlineAgentToolContext,
} from '@nocobase/app-plugin-agents/server/online-agent';
import type { Application } from '@nocobase/app-server/application';
import { ServiceProvider } from '@nocobase/service-provider';
import { z } from 'zod';

import {
  STATUS_LABELS,
  getArtifactDef,
  isArtifactCode,
  searchSnippets,
  validateArtifact,
} from '@dingze/shared';
import { DINGZE_COACH_PROMPTS, DINGZE_SKILL_DOCS } from '../ai/prompts.js';
import { loadProjectContext } from '../services/dingze/access.js';
import { lastEvents } from '../services/dingze/artifacts.js';
import { materialScope } from '../services/dingze/materials.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  parseJson,
  asStr,
} from '../services/dingze/types.js';
import {
  userDisplayName,
  usersByIds,
} from '../services/dingze/users-lookup.js';
import { dingzeDepsToken } from './dingze-services.js';

const COACH_PROMPTS = {
  'dingze-strategy-coach': [
    DINGZE_COACH_PROMPTS['dingze-strategy-coach'],
    '---',
    DINGZE_SKILL_DOCS['dingze-workspace'],
    '---',
    DINGZE_SKILL_DOCS['dingze-content-consensus'],
    DINGZE_SKILL_DOCS['dingze-logic-consensus'],
    DINGZE_SKILL_DOCS['dingze-measure-consensus'],
  ].join('\n\n'),
  'dingze-goal-coach': [
    DINGZE_COACH_PROMPTS['dingze-goal-coach'],
    '---',
    DINGZE_SKILL_DOCS['dingze-workspace'],
    '---',
    DINGZE_SKILL_DOCS['dingze-find-path'],
    DINGZE_SKILL_DOCS['dingze-raci-cascade'],
  ].join('\n\n'),
  'dingze-action-coach': [
    DINGZE_COACH_PROMPTS['dingze-action-coach'],
    '---',
    DINGZE_SKILL_DOCS['dingze-workspace'],
    '---',
    DINGZE_SKILL_DOCS['dingze-action-plan'],
  ].join('\n\n'),
} as const;

export const DINGZE_COACH_DEFINITIONS = [
  {
    scope: 'dingze-strategy-coach',
    stage: 'strategy' as const,
    nickname: '定战略责咨询师',
    position: '数字咨询师 · 定战略责',
    greeting:
      '我们先把三件事说清楚：往哪打、怎么走、谁负责。材料不齐也能先标待补，下面是这张表要做的事。',
  },
  {
    scope: 'dingze-goal-coach',
    stage: 'goal' as const,
    nickname: '定目标责咨询师',
    position: '数字咨询师 · 定目标责',
    greeting:
      '目标不可谈，路径和资源放开谈。下面是这张表要做的事，点一句就能开始，也可以直接说你的情况。',
  },
  {
    scope: 'dingze-action-coach',
    stage: 'action' as const,
    nickname: '定行动责咨询师',
    position: '数字咨询师 · 定行动责',
    greeting:
      '计划不在厚，在于节点有验收、资源有着落。下面是这张表要做的事，点一句就能开始。',
  },
] as const;

function callerFromToolContext(context: OnlineAgentToolContext): DingzeCaller {
  const userId = context.user.id;
  return {
    userId,
    user: {
      id: userId,
      name: userId,
      username: null,
      email: null,
    },
  };
}

const GetArtifactInput = z.object({
  projectId: z.number().int().positive(),
  code: z.string().min(1).max(32),
});

const SearchMaterialsInput = z.object({
  projectId: z.number().int().positive(),
  query: z.string().max(200).optional(),
  id: z.number().int().positive().optional(),
  offset: z.number().int().min(0).optional(),
});

const ProposeChangesInput = z.object({
  summary: z.string().max(300).optional(),
  changes: z
    .array(
      z.object({
        path: z.string().min(1).max(200),
        op: z.enum(['set', 'remove', 'split', 'move']).optional(),
        value: z.unknown().optional(),
        label: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(50),
});

const CoachVariables = z.object({
  projectId: z.number().int().positive().optional(),
  code: z.string().max(32).optional(),
  artifactName: z.string().max(120).optional(),
  focusAnchor: z.string().max(200).optional(),
});

async function runGetArtifact(
  deps: DingzeDeps,
  context: OnlineAgentToolContext,
  args: z.infer<typeof GetArtifactInput>,
) {
  if (!isArtifactCode(args.code)) {
    return { status: 'error', content: `未知的成果编号 ${args.code}` };
  }
  const caller = callerFromToolContext(context);
  const pc = await loadProjectContext(deps, caller, args.projectId);
  const def = getArtifactDef(args.code);
  const projectId = pc.project.id;
  const conn = deps.db.connection();

  // Attribute AI conversation session to projectId once for Ops usage reporting.
  if (context.sessionId) {
    await conn.query
      .insertInto('dz_ai_sessions')
      .values({
        sessionId: context.sessionId,
        projectId,
        stage: def.stage,
        coachScope: `dingze-${def.stage}-coach`,
        createdAt: new Date(),
      })
      .execute()
      .catch(() => undefined);
  }

  const row = await conn.query
    .selectFrom('dz_artifacts')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', def.code)
    .executeTakeFirst();
  const event =
    (await lastEvents(deps, [projectId], conn)).get(
      `${projectId}:${def.code}`,
    ) ?? null;
  const returned =
    row?.status === 'in_progress' &&
    event &&
    ['returnToEdit', 'forceReturn'].includes(event.action);

  const comments = await conn.query
    .selectFrom('dz_comments')
    .selectAll()
    .where('projectId', '=', projectId)
    .where('code', '=', def.code)
    .where('resolved', '=', false)
    .orderBy('id', 'asc')
    .limit(40)
    .execute();
  const users = await usersByIds(
    deps,
    comments.map((c) => (c.createdById ? asStr(c.createdById) : null)),
    conn,
  );
  const threads = comments.filter((c) => c.parentId == null);
  const openComments = threads.slice(0, 12).map((c) => ({
    where: asStr(c.anchorLabel || '整张表'),
    author: userDisplayName(users, c.createdById ? asStr(c.createdById) : null),
    content: asStr(c.content ?? '').slice(0, 200),
    replies: comments
      .filter((r) => r.parentId != null && Number(r.parentId) === Number(c.id))
      .map(
        (r) =>
          `${userDisplayName(users, r.createdById ? asStr(r.createdById) : null)}：${asStr(r.content ?? '').slice(0, 120)}`,
      ),
  }));

  const loadVersion = async (id: unknown) => {
    if (id == null) return null;
    const v = await conn.query
      .selectFrom('dz_artifact_versions')
      .select(['id', 'rev', 'payload'])
      .where('id', '=', Number(id))
      .executeTakeFirst();
    return v
      ? {
          id: Number(v.id),
          rev: Number(v.rev),
          payload: parseJson<unknown>(v.payload, null),
        }
      : null;
  };

  const [currentV, stepDoneV, lockedV] = await Promise.all([
    loadVersion(row?.currentVersionId),
    loadVersion(row?.stepDoneVersionId),
    loadVersion(row?.lockedVersionId),
  ]);
  const payload = currentV?.payload ?? null;
  const upstreamPayloads: Record<string, unknown> = {};
  const upstream = [];
  for (const depCode of def.dependsOn) {
    const up = await conn.query
      .selectFrom('dz_artifacts')
      .selectAll()
      .where('projectId', '=', projectId)
      .where('code', '=', depCode)
      .executeTakeFirst();
    const [upLocked, upStep, upCur] = await Promise.all([
      loadVersion(up?.lockedVersionId),
      loadVersion(up?.stepDoneVersionId),
      loadVersion(up?.currentVersionId),
    ]);
    const [chosen, basis] = upLocked
      ? [upLocked, '已定版']
      : upStep
        ? [upStep, '本步完成时的版本']
        : [upCur, '草稿（尚未完成，可能还会改）'];
    upstreamPayloads[depCode] = chosen?.payload ?? null;
    upstream.push({
      code: depCode,
      name: getArtifactDef(depCode).name,
      status: up
        ? STATUS_LABELS[String(up.status) as keyof typeof STATUS_LABELS]
        : '未开始',
      basis: chosen ? basis : null,
      payload: chosen?.payload ?? null,
    });
  }
  const issues = validateArtifact(def.code, payload, upstreamPayloads);
  return {
    status: 'success',
    content: JSON.stringify({
      code: def.code,
      name: def.name,
      task: def.task,
      step: def.step,
      bookRef: def.bookRef,
      status: row
        ? STATUS_LABELS[String(row.status) as keyof typeof STATUS_LABELS]
        : '未开始',
      rev: row?.currentRev != null ? Number(row.currentRev) : 0,
      returned: returned
        ? {
            reason: event.reason || '（退回时没有写原因，请看批注）',
            by: event.by ?? null,
          }
        : null,
      confirmation:
        row?.status === 'locked'
          ? `已定版 v${lockedV?.rev ?? 0}：企业确认过的版本`
          : lockedV
            ? `当前是重开后的草稿，尚未确认；上一次定版是 v${lockedV.rev}`
            : '尚未定版：表里的内容都是草稿，不是企业已确认的事实',
      stepDoneRev: stepDoneV?.rev ?? null,
      lockedRev: lockedV?.rev ?? null,
      upstreamChanged: row?.stale
        ? asStr(row.staleReason || '上游表有改动')
        : null,
      openComments,
      issues,
      payload,
      upstream,
    }),
  };
}

async function runSearchMaterials(
  deps: DingzeDeps,
  context: OnlineAgentToolContext,
  args: z.infer<typeof SearchMaterialsInput>,
) {
  const caller = callerFromToolContext(context);
  const pc = await loadProjectContext(deps, caller, args.projectId);
  const conn = deps.db.connection();
  const { projectId, siblingMap } = await materialScope(deps, pc, conn);
  const siblingIds = [...siblingMap.keys()];

  let q = conn.query
    .selectFrom('dz_materials')
    .select(['id', 'projectId', 'title', 'text', 'chars', 'inLibrary']);
  if (siblingIds.length) {
    q = q.where((eb) =>
      eb.or([
        eb('projectId', '=', projectId),
        eb.and([eb('shared', '=', true), eb('projectId', 'in', siblingIds)]),
      ]),
    );
  } else {
    q = q.where('projectId', '=', projectId);
  }
  const rows = (await q.execute()).filter(
    (r) =>
      Number(r.projectId) === projectId ||
      (r.inLibrary !== false && r.inLibrary !== 0),
  );

  if (args.id) {
    const m = rows.find((r) => Number(r.id) === args.id);
    if (!m) return { status: 'error', content: `资料 ${args.id} 不存在` };
    const fullText = asStr(m.text ?? '');
    const from = Math.max(0, args.offset ?? 0);
    const page = fullText.slice(from, from + 8000);
    const more =
      from + page.length < fullText.length
        ? `（共 ${fullText.length} 字，下一段 offset=${from + page.length}）`
        : '';
    return {
      status: 'success',
      content: `[资料 ${Number(m.id)}《${String(m.title)}》]${more}\n${page}`,
    };
  }

  const lib = rows.filter((r) => r.inLibrary !== false && r.inLibrary !== 0);
  if (!args.query?.trim()) {
    if (!lib.length)
      return { status: 'success', content: '企业还没有上传资料。' };
    return {
      status: 'success',
      content: `企业资料清单：\n${lib.map((m) => `[资料 ${Number(m.id)}]《${String(m.title)}》${Number(m.chars ?? 0)} 字`).join('\n')}\n传 id 读全文，或传 query 检索。`,
    };
  }
  const hits = searchSnippets(
    lib.map((m) => ({
      id: Number(m.id),
      title: asStr(m.title ?? ''),
      text: asStr(m.text ?? ''),
    })),
    args.query,
  );
  if (!hits.length) {
    return {
      status: 'success',
      content: '资料里没有找到相关内容。请向用户询问，或记为“待补”。',
    };
  }
  return {
    status: 'success',
    content: hits
      .map((h) => `[资料 ${h.materialId}《${h.title}》] ${h.snippet}`)
      .join('\n'),
  };
}

/**
 * Registers Dingze's 3 stage Digital Consultants (`dingze-strategy-coach`, `dingze-goal-coach`,
 * `dingze-action-coach`) and 3 versioned SDK tools on NocoBase 3's `@nocobase/app-plugin-agents`
 * `OnlineAgentService`. Never binds to dev agents and never fakes replies when no model is configured.
 */
export default class DingzeAgentsProvider extends ServiceProvider<Application> {
  public readonly name: string = 'dingze/agents';

  public override boot(): Promise<void> {
    if (
      !this.app.container.has(agentsToken) ||
      !this.app.container.has(dingzeDepsToken)
    ) {
      return Promise.resolve();
    }
    const online = this.app.container.resolve(agentsToken).onlineAgent;
    const cfg = online.configurator;

    cfg.registerTool('dingzeGetArtifact', {
      version: '1',
      definition: (services) => ({
        description:
          '读取当前项目某张成果表（成果编号如 S1-01）的最新草稿、状态、退回原因、未解决批注、校验问题和上游依赖成果。提修改建议前务必先调用本工具。',
        inputSchema: GetArtifactInput,
        public: {
          input: (input) => GetArtifactInput.parse(input),
          output: (output) => output,
        },
        execute: async (input, { context }) => {
          const deps = services.resolve(dingzeDepsToken);
          return runGetArtifact(deps, context, GetArtifactInput.parse(input));
        },
      }),
    });

    cfg.registerTool('dingzeSearchMaterials', {
      version: '1',
      definition: (services) => ({
        description:
          '检索本企业上传的参考资料（含同企业共用资料）。传 query 检索带出处片段，传 id 分页读全文，都不传返回资料清单。严禁编造资料中没有的数字。',
        inputSchema: SearchMaterialsInput,
        public: {
          input: (input) => SearchMaterialsInput.parse(input),
          output: (output) => output,
        },
        execute: async (input, { context }) => {
          const deps = services.resolve(dingzeDepsToken);
          return runSearchMaterials(
            deps,
            context,
            SearchMaterialsInput.parse(input),
          );
        },
      }),
    });

    // Pure proposal tool: emits structured changes as a card in the workspace;
    // the user must explicitly click 「确认修改」 to apply to browser draft, and manually save to persist.
    cfg.registerTool('dingzeProposeChanges', {
      version: '1',
      definition: {
        description:
          '向当前成果表提出结构化修改建议（修改卡）。不会直接写入数据库，必须等用户在界面上点击「确认修改」写入草稿并手动保存。支持 set / remove / split / move 操作，数组项按 id 定位，追加用 数组名.+。',
        inputSchema: ProposeChangesInput,
        public: {
          input: (input) =>
            JSON.parse(
              JSON.stringify(ProposeChangesInput.parse(input)),
            ) as OnlineAgentJson,
          output: (output) =>
            JSON.parse(JSON.stringify(output)) as OnlineAgentJson,
        },
        execute: (input) => {
          const parsed = ProposeChangesInput.parse(input);
          return JSON.parse(
            JSON.stringify({
              status: 'proposed',
              summary: parsed.summary ?? '',
              changes: parsed.changes,
              note: '修改建议卡已生成，等待用户在工作台确认后写入草稿（确认前不会改动表格内容）。',
            }),
          ) as OnlineAgentJson;
        },
      },
    });

    for (const coach of DINGZE_COACH_DEFINITIONS) {
      const basePrompt = COACH_PROMPTS[coach.scope];
      cfg.registerOnlineAgentScope(coach.scope, {
        agentId: 'online',
        tool: [
          'dingzeGetArtifact',
          'dingzeSearchMaterials',
          'dingzeProposeChanges',
        ],
        systemPromptTemplate: {
          variableSchema: CoachVariables,
          template: ({ variable }) => {
            const v = (variable ?? {}) as z.infer<typeof CoachVariables>;
            const ctxLines = [
              v.projectId ? `当前项目 ID：${v.projectId}` : null,
              v.code
                ? `当前成果编号：${v.code}${v.artifactName ? `（${v.artifactName}）` : ''}`
                : null,
              v.focusAnchor ? `用户当前聚焦位置：${v.focusAnchor}` : null,
            ].filter(Boolean);
            return ctxLines.length
              ? `${basePrompt}\n\n# 当前工作台上下文\n${ctxLines.join('\n')}`
              : basePrompt;
          },
        },
      });
    }

    return Promise.resolve();
  }
}
