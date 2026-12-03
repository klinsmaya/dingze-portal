import { asStr } from '../services/dingze/types.js';
import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  listResponse,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { lifecycleDescriptionView } from '@nocobase/lifecycle';
import { Hono } from 'hono';
import { z } from 'zod';

import { DINGZE_SETTINGS_WORKFLOWS } from '../dingze-resources.js';
import { DINGZE_LIFECYCLES } from '../lifecycles/dingze-lifecycles.js';
import {
  lifecycleRuntimeToken,
  workflowParameterStoreToken,
} from '../providers/lifecycles.js';

const DEFINITION_META = {
  dingzeArtifacts: {
    key: 'dingzeArtifacts',
    title: '定责成果审批与定版流程',
    description:
      '控制 24 项定三责成果的六阶段流转（未开始 → 进行中 → 本步完成 → 待复核 / 自查复核 → 待确认 → 已定版），包含退回修改、解锁重开、强制定版/退回与下游变更标记。',
    category: '战略定责',
    exitStates: [] as string[],
    parameterFields: [
      {
        key: 'requireReturnReason',
        label: '退回修改必须填写原因',
        description:
          '开启后，咨询师或负责人退回成果时必须写明具体修改原因并写入审计记录。',
        type: 'boolean',
        bindings: [{ kind: 'transition', name: 'returnToEdit' }],
      },
      {
        key: 'autoFlagDownstreamStale',
        label: '上游变动自动标记下游「上游已变更」',
        description:
          '开启后，上游成果本步完成、定版或解锁重开时自动标记受影响的下游表。',
        type: 'boolean',
        bindings: [
          { kind: 'transition', name: 'confirm' },
          { kind: 'transition', name: 'reopen' },
        ],
      },
      {
        key: 'requireSelfReviewChecklist',
        label: '自助模式要求逐条完成自查复核清单',
        description:
          '开启后，自助项目进入待确认前必须逐条核对书中完成检查项与校验提示。',
        type: 'boolean',
        bindings: [{ kind: 'transition', name: 'selfReview' }],
      },
      {
        key: 'allowForceActions',
        label: '允许咨询管理员执行强制定版 / 强制退回',
        description:
          '开启后，咨询管理员可在填写原因且通过硬校验的前提下强制定版或强制退回。',
        type: 'boolean',
        bindings: [
          { kind: 'transition', name: 'forceLock' },
          { kind: 'transition', name: 'forceReturn' },
        ],
      },
    ],
  },
  dingzeExpertRequests: {
    key: 'dingzeExpertRequests',
    title: '专家咨询受理流转流程',
    description:
      '控制企业发起专家咨询后的受理流转（已提交 → 已指派 → 已预约 → 已答复 → 已关闭，或撤回取消），确保专家仅访问获授权引用的已定版快照。',
    category: '专家协作',
    exitStates: ['cancelled'],
    parameterFields: [
      {
        key: 'requireCancelReason',
        label: '撤回咨询申请必须填写原因',
        description: '开启后，申请人或管理员撤回咨询申请时必须说明原因。',
        type: 'boolean',
        bindings: [{ kind: 'transition', name: 'cancel' }],
      },
      {
        key: 'allowApplicantCancelAfterScheduled',
        label: '已预约沟通后允许申请人自行撤回',
        description: '关闭后，已预约沟通时间的咨询申请只能由咨询管理员撤回。',
        type: 'boolean',
        bindings: [
          { kind: 'state', name: 'scheduled' },
          { kind: 'transition', name: 'cancel' },
        ],
      },
    ],
  },
} as const;

const ListExecutionsQuery = z.object({
  workflow: z.string().optional(),
  q: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const SaveParamsBody = z.object({
  parameters: z.record(z.string(), z.unknown()),
  expectedRevision: z.number().int().min(0).optional(),
});

const AnySchema = z.record(z.string(), z.unknown());

/**
 * Workflow management API powering System settings › Workflows and automation › Workflow management.
 */
export const workflowRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const root = new Hono();
    const router = new Hono<{
      Variables: AuthEnv['Variables'] & AuthorizationEnv['Variables'];
    }>();
    const auth = app.container.resolve(authenticationToken);
    const authorization = app.container.resolve(authorizationToken);
    const db = app.container.resolve(databaseManagerToken);
    const runtime = app.container.resolve(lifecycleRuntimeToken);
    const paramStore = app.container.resolve(workflowParameterStoreToken);

    router.onError((error, c) => {
      const code = (error as Error & { code?: string }).code;
      if (code === 'REVISION_CONFLICT') {
        return apiErrorHandler(
          new ApiError({
            status: 'ABORTED',
            reason: 'REVISION_CONFLICT',
            domain: 'workflows',
            message: error.message,
          }),
          c,
        );
      }
      return apiErrorHandler(error, c);
    });

    router.use('*', auth.required(), authorization.middleware());

    async function assertWorkflowAccess(
      authz: AuthorizationEnv['Variables']['authz'],
      action: 'read' | 'manage',
    ): Promise<void> {
      const ok = await authz.can({
        resource: { type: 'settings', id: DINGZE_SETTINGS_WORKFLOWS },
        action,
      });
      if (!ok) {
        throw new ApiError({
          status: 'PERMISSION_DENIED',
          reason: 'WORKFLOWS_SETTINGS_DENIED',
          domain: 'workflows',
          message:
            action === 'manage'
              ? '没有修改工作流参数的权限'
              : '没有查看工作流管理的权限',
        });
      }
    }

    router.get(
      '/definitions',
      describeRoute({
        tags: ['Workflows'],
        summary: 'List registered Dingze lifecycle definitions',
        operationId: 'listDingzeWorkflowDefinitions',
        responses: {
          '200': listResponse(AnySchema),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await assertWorkflowAccess(c.get('authz'), 'read');
        const conn = db.connection();
        const [artRows, expRows, transitions] = await Promise.all([
          conn.query
            .selectFrom('dz_artifacts')
            .select(['id', 'updatedAt'])
            .execute(),
          conn.query
            .selectFrom('dz_expert_requests')
            .select(['id', 'updatedAt'])
            .execute(),
          conn.query
            .selectFrom('lifecycleTransitions')
            .select(['lifecycle', 'at'])
            .orderBy('at', 'desc')
            .limit(200)
            .execute(),
        ]);

        const latestAt = (
          key: string,
          fallbackRows: { updatedAt?: unknown }[],
        ) => {
          const hit = transitions.find((t) => String(t.lifecycle) === key);
          if (hit?.at) return new Date(asStr(hit.at)).toISOString();
          const sorted = fallbackRows
            .map((r) =>
              r.updatedAt ? new Date(asStr(r.updatedAt)).toISOString() : null,
            )
            .filter((x): x is string => Boolean(x))
            .sort()
            .reverse();
          return sorted[0] ?? null;
        };

        const items = DINGZE_LIFECYCLES.map((def) => {
          const key = def.key as keyof typeof DEFINITION_META;
          const meta = DEFINITION_META[key];
          const description = lifecycleDescriptionView(runtime, def.name);
          const count =
            key === 'dingzeArtifacts' ? artRows.length : expRows.length;
          return {
            key: def.key,
            name: def.name,
            version: def.version,
            title: meta.title,
            description: meta.description,
            category: meta.category,
            stateCount: description.description.states.length,
            transitionCount: description.description.transitions.length,
            executionCount: count,
            lastExecutionAt: latestAt(
              def.key,
              key === 'dingzeArtifacts' ? artRows : expRows,
            ),
            exitStates: meta.exitStates,
          };
        });
        return c.json({ data: items, meta: { total: items.length } });
      },
    );

    router.get(
      '/definitions/:key',
      describeRoute({
        tags: ['Workflows'],
        summary: 'Get lifecycle definition diagram and parameters',
        operationId: 'getDingzeWorkflowDefinition',
        responses: {
          '200': dataResponse(AnySchema),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await assertWorkflowAccess(c.get('authz'), 'read');
        const key = c.req.param('key');
        if (!(key in DEFINITION_META)) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'WORKFLOW_NOT_FOUND',
            domain: 'workflows',
            message: '工作流定义不存在',
          });
        }
        const meta = DEFINITION_META[key as keyof typeof DEFINITION_META];
        const description = lifecycleDescriptionView(runtime, key);
        const paramRecord =
          key === 'dingzeArtifacts'
            ? await paramStore.getArtifactParameters()
            : await paramStore.getExpertParameters();
        const canManage = await c.get('authz').can({
          resource: { type: 'settings', id: DINGZE_SETTINGS_WORKFLOWS },
          action: 'manage',
        });
        return c.json({
          data: {
            ...meta,
            version: 1,
            descriptionView: description,
            parameters: paramRecord.parameters,
            revision: paramRecord.revision,
            updatedAt: paramRecord.updatedAt,
            canManage,
          },
        });
      },
    );

    router.put(
      '/definitions/:key/parameters',
      describeRoute({
        tags: ['Workflows'],
        summary: 'Update supported parameters of a lifecycle definition',
        operationId: 'updateDingzeWorkflowParameters',
        responses: {
          '200': dataResponse(AnySchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', SaveParamsBody),
      async (c) => {
        await assertWorkflowAccess(c.get('authz'), 'manage');
        const key = c.req.param('key');
        if (!(key in DEFINITION_META)) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'WORKFLOW_NOT_FOUND',
            domain: 'workflows',
            message: '工作流定义不存在',
          });
        }
        const body = c.req.valid('json');
        const session = c.get('auth');
        const saved = await paramStore.saveParameters(
          key,
          body.parameters,
          body.expectedRevision,
          session?.user.id ?? 'system',
        );
        return c.json({ data: saved });
      },
    );

    router.get(
      '/executions',
      describeRoute({
        tags: ['Workflows'],
        summary:
          'List lifecycle executions across artifacts and expert requests',
        operationId: 'listDingzeWorkflowExecutions',
        responses: {
          '200': listResponse(AnySchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', ListExecutionsQuery),
      async (c) => {
        await assertWorkflowAccess(c.get('authz'), 'read');
        const { workflow, q, page, pageSize } = c.req.valid('query');
        const conn = db.connection();

        const [enterprises, projects, artifacts, experts] = await Promise.all([
          conn.query
            .selectFrom('dz_enterprises')
            .select(['id', 'shortName', 'name'])
            .execute(),
          conn.query
            .selectFrom('dz_projects')
            .select(['id', 'enterpriseId', 'name'])
            .execute(),
          !workflow || workflow === 'dingzeArtifacts'
            ? conn.query
                .selectFrom('dz_artifacts')
                .select([
                  'id',
                  'projectId',
                  'code',
                  'status',
                  'statusChangedAt',
                  'lifecycleVersion',
                  'updatedAt',
                ])
                .orderBy('updatedAt', 'desc')
                .limit(500)
                .execute()
            : Promise.resolve([]),
          !workflow || workflow === 'dingzeExpertRequests'
            ? conn.query
                .selectFrom('dz_expert_requests')
                .select([
                  'id',
                  'projectId',
                  'title',
                  'status',
                  'statusChangedAt',
                  'lifecycleVersion',
                  'updatedAt',
                ])
                .orderBy('updatedAt', 'desc')
                .limit(500)
                .execute()
            : Promise.resolve([]),
        ]);
        const entName = new Map(
          enterprises.map((e) => [
            Number(e.id),
            asStr(e.shortName || e.name || ''),
          ]),
        );
        const projLabel = new Map(
          projects.map((p) => {
            const ent = entName.get(Number(p.enterpriseId));
            const name = asStr(p.name);
            return [Number(p.id), ent ? `${ent} · ${name}` : name];
          }),
        );

        let all = [
          ...artifacts.map((a) => ({
            id: `dingzeArtifacts:${Number(a.id)}`,
            workflowKey: 'dingzeArtifacts',
            workflowTitle: DEFINITION_META.dingzeArtifacts.title,
            recordId: String(a.id),
            recordTitle: `${projLabel.get(Number(a.projectId)) ?? `项目 #${Number(a.projectId)}`} · ${String(a.code)}`,
            status: String(a.status),
            version: Number(a.lifecycleVersion ?? 0),
            updatedAt: a.updatedAt
              ? new Date(asStr(a.updatedAt)).toISOString()
              : null,
          })),
          ...experts.map((e) => ({
            id: `dingzeExpertRequests:${Number(e.id)}`,
            workflowKey: 'dingzeExpertRequests',
            workflowTitle: DEFINITION_META.dingzeExpertRequests.title,
            recordId: String(e.id),
            recordTitle: `${projLabel.get(Number(e.projectId)) ?? `项目 #${Number(e.projectId)}`} · ${String(e.title)}`,
            status: String(e.status),
            version: Number(e.lifecycleVersion ?? 0),
            updatedAt: e.updatedAt
              ? new Date(asStr(e.updatedAt)).toISOString()
              : null,
          })),
        ].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));

        const needle = q?.trim().toLowerCase();
        if (needle) {
          all = all.filter(
            (item) =>
              item.recordTitle.toLowerCase().includes(needle) ||
              item.workflowTitle.toLowerCase().includes(needle) ||
              item.status.toLowerCase().includes(needle),
          );
        }
        const total = all.length;
        const start = (page - 1) * pageSize;
        const rows = all.slice(start, start + pageSize);
        return c.json({
          data: rows,
          meta: { page, pageSize, total },
        });
      },
    );

    router.get(
      '/executions/:key/:recordId',
      describeRoute({
        tags: ['Workflows'],
        summary: 'Inspect one workflow execution and its transition history',
        operationId: 'getDingzeWorkflowExecution',
        responses: {
          '200': dataResponse(AnySchema),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await assertWorkflowAccess(c.get('authz'), 'read');
        const key = c.req.param('key');
        const recordId = c.req.param('recordId');
        if (!(key in DEFINITION_META)) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'WORKFLOW_NOT_FOUND',
            domain: 'workflows',
            message: '工作流定义不存在',
          });
        }
        const conn = db.connection();
        const table =
          key === 'dingzeArtifacts' ? 'dz_artifacts' : 'dz_expert_requests';
        const record = await conn.query
          .selectFrom(table)
          .selectAll()
          .where('id', '=', Number(recordId))
          .executeTakeFirst();
        if (!record) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'EXECUTION_NOT_FOUND',
            domain: 'workflows',
            message: '流程记录不存在',
          });
        }
        const history = await conn.query
          .selectFrom('lifecycleTransitions')
          .selectAll()
          .where('lifecycle', '=', key)
          .where('recordId', '=', String(recordId))
          .orderBy('id', 'asc')
          .execute();
        const effects = await conn.query
          .selectFrom('lifecycleEffectRuns')
          .selectAll()
          .where('lifecycle', '=', key)
          .where('recordId', '=', String(recordId))
          .orderBy('id', 'asc')
          .execute();

        const meta = DEFINITION_META[key as keyof typeof DEFINITION_META];
        return c.json({
          data: {
            workflowKey: key,
            workflowTitle: meta.title,
            exitStates: meta.exitStates,
            recordId: String(recordId),
            status: String(record.status),
            lifecycleVersion: Number(record.lifecycleVersion ?? 0),
            descriptionView: lifecycleDescriptionView(runtime, key),
            history: history.map((h) => ({
              id: String(h.id),
              transition: String(h.transition),
              from: h.from ? asStr(h.from) : null,
              to: String(h.to),
              actorId: String(h.actorId),
              at: h.at ? new Date(asStr(h.at)).toISOString() : null,
              version: Number(h.version),
            })),
            effects: effects.map((e) => ({
              id: String(e.id),
              effect: String(e.effect),
              status: String(e.status),
              attempts: Number(e.attempts ?? 0),
              error: e.error ? asStr(e.error) : null,
            })),
          },
        });
      },
    );

    root.route('/workflows', router);
    return root;
  });

export default workflowRoutes;
