import { asStr } from '../services/dingze/types.js';
import type { Application } from '@nocobase/app-server/application';
import { jobExecutorServiceToken } from '@nocobase/app-server/jobs';
import { loggingToken } from '@nocobase/app-server/logging';
import { databaseManagerToken } from '@nocobase/db';
import {
  createRepositoryLifecycleStore,
  LifecycleRuntime,
} from '@nocobase/lifecycle';
import {
  createLifecycleJobs,
  type LifecycleJobs,
} from '@nocobase/lifecycle/jobs';
import {
  createServiceToken,
  ServiceProvider,
  type ServiceToken,
} from '@nocobase/service-provider';

import {
  DEFAULT_ARTIFACT_PARAMETERS,
  DEFAULT_EXPERT_PARAMETERS,
  dingzeArtifactsLifecycle,
  dingzeExpertRequestsLifecycle,
  type DingzeArtifactParameters,
  type DingzeExpertParameters,
} from '../lifecycles/dingze-lifecycles.js';

const SCOPE = 'dingze-portal';

export const lifecycleRuntimeToken: ServiceToken<LifecycleRuntime> =
  createServiceToken<LifecycleRuntime>('dingze/lifecycle-runtime');

export interface LifecycleParameterRecord<T> {
  readonly definitionName: string;
  readonly lifecycleKey: string;
  readonly version: number;
  readonly revision: number;
  readonly parameters: T;
  readonly updatedById: string | null;
  readonly updatedAt: string | null;
}

export interface DingzeWorkflowParameterStore {
  getArtifactParameters(): Promise<
    LifecycleParameterRecord<DingzeArtifactParameters>
  >;
  getExpertParameters(): Promise<
    LifecycleParameterRecord<DingzeExpertParameters>
  >;
  saveParameters(
    definitionName: string,
    values: Record<string, unknown>,
    expectedRevision: number | undefined,
    actorId: string,
  ): Promise<LifecycleParameterRecord<Record<string, unknown>>>;
}

export const workflowParameterStoreToken: ServiceToken<DingzeWorkflowParameterStore> =
  createServiceToken<DingzeWorkflowParameterStore>(
    'dingze/workflow-parameter-store',
  );

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export default class LifecycleProvider extends ServiceProvider<Application> {
  public readonly name: string = 'dingze/lifecycle-provider';
  private jobs: LifecycleJobs | undefined;
  private runtime: LifecycleRuntime | undefined;

  public override register(): void {
    this.app.container.singleton(lifecycleRuntimeToken, () =>
      this.lifecycleRuntime(),
    );
    this.app.container.singleton(workflowParameterStoreToken, () =>
      this.createParameterStore(),
    );
  }

  public override async start(): Promise<void> {
    const { container } = this.app;
    if (
      !container.has(databaseManagerToken) ||
      !container.has(jobExecutorServiceToken)
    ) {
      return;
    }
    const collections = container.resolve(databaseManagerToken).collections();
    if (!(await collections.get('lifecycleEffectRuns'))) {
      if (container.has(loggingToken)) {
        container
          .resolve(loggingToken)
          .getLogger('lifecycle')
          .warn(
            'Lifecycle recovery is idle because its log collections are not installed.',
          );
      }
      return;
    }
    await this.effectJobs().start(this.lifecycleRuntime());
  }

  public override async shutdown(): Promise<void> {
    await this.jobs?.shutdown();
  }

  private effectJobs(): LifecycleJobs {
    if (this.jobs) return this.jobs;
    const executors = this.app.container.resolve(jobExecutorServiceToken);
    this.jobs = createLifecycleJobs({
      jobs: executors.getJobExecutor(SCOPE),
      schedule: executors.getScheduleExecutor(SCOPE),
      jobName: `${SCOPE}/lifecycle-effect`,
      sweepEveryMs: 60_000,
      onSweep: async () => {
        await this.lifecycleRuntime().prune({
          olderThan: new Date(Date.now() - 7 * 86_400_000),
        });
      },
    });
    return this.jobs;
  }

  private lifecycleRuntime(): LifecycleRuntime {
    if (this.runtime) return this.runtime;
    const logger = this.app.container.has(loggingToken)
      ? this.app.container.resolve(loggingToken).getLogger('lifecycle')
      : undefined;
    const runtime = new LifecycleRuntime({
      store: createRepositoryLifecycleStore(
        this.app.container.resolve(databaseManagerToken),
      ),
      dispatcher: this.app.container.has(jobExecutorServiceToken)
        ? this.effectJobs()
        : undefined,
      logger: logger
        ? {
            warn: (message, details) => logger.warn({ details }, message),
            error: (message, details) => logger.error({ details }, message),
          }
        : undefined,
    });
    runtime.register(dingzeArtifactsLifecycle, { services: {} });
    runtime.register(dingzeExpertRequestsLifecycle, { services: {} });
    this.runtime = runtime;
    return runtime;
  }

  private createParameterStore(): DingzeWorkflowParameterStore {
    const db = this.app.container.resolve(databaseManagerToken);
    const readRow = async <T extends object>(
      definitionName: string,
      lifecycleKey: string,
      defaults: T,
    ): Promise<LifecycleParameterRecord<T>> => {
      const row = await db
        .connection()
        .query.selectFrom('lifecycleDefinitionParameters')
        .selectAll()
        .where('definitionName', '=', definitionName)
        .executeTakeFirst();
      if (!row) {
        return {
          definitionName,
          lifecycleKey,
          version: 1,
          revision: 0,
          parameters: { ...defaults },
          updatedById: null,
          updatedAt: null,
        };
      }
      return {
        definitionName,
        lifecycleKey: asStr(row.lifecycleKey ?? lifecycleKey),
        version: Number(row.version ?? 1),
        revision: Number(row.revision ?? 1),
        parameters: {
          ...defaults,
          ...parseJsonObject(row.parameters),
        },
        updatedById: row.updatedById ? asStr(row.updatedById) : null,
        updatedAt: row.updatedAt
          ? new Date(asStr(row.updatedAt)).toISOString()
          : null,
      };
    };

    return {
      getArtifactParameters: () =>
        readRow(
          'dingzeArtifacts',
          'dingzeArtifacts',
          DEFAULT_ARTIFACT_PARAMETERS,
        ),
      getExpertParameters: () =>
        readRow(
          'dingzeExpertRequests',
          'dingzeExpertRequests',
          DEFAULT_EXPERT_PARAMETERS,
        ),
      saveParameters: async (
        definitionName,
        values,
        expectedRevision,
        actorId,
      ) => {
        const isArtifact = definitionName === 'dingzeArtifacts';
        const isExpert = definitionName === 'dingzeExpertRequests';
        if (!isArtifact && !isExpert) {
          throw new Error(`Unknown lifecycle definition: ${definitionName}`);
        }
        const defaults = isArtifact
          ? DEFAULT_ARTIFACT_PARAMETERS
          : DEFAULT_EXPERT_PARAMETERS;
        const sanitized: Record<string, unknown> = {};
        for (const [k, defVal] of Object.entries(defaults)) {
          const incoming = values[k];
          sanitized[k] = typeof incoming === 'boolean' ? incoming : defVal;
        }
        const now = new Date();
        return db.transaction(async (connection) => {
          const existing = await connection.query
            .selectFrom('lifecycleDefinitionParameters')
            .selectAll()
            .where('definitionName', '=', definitionName)
            .executeTakeFirst();
          const currentRevision = existing ? Number(existing.revision ?? 0) : 0;
          if (
            expectedRevision !== undefined &&
            expectedRevision !== currentRevision
          ) {
            const err = new Error(
              '工作流参数已被其他管理员更新，请刷新后再保存',
            );
            (err as Error & { code?: string; currentRevision?: number }).code =
              'REVISION_CONFLICT';
            (
              err as Error & { code?: string; currentRevision?: number }
            ).currentRevision = currentRevision;
            throw err;
          }
          const nextRevision = currentRevision + 1;
          if (existing) {
            await connection.query
              .updateTable('lifecycleDefinitionParameters')
              .set({
                parameters: JSON.stringify(sanitized),
                revision: nextRevision,
                updatedById: actorId,
                updatedAt: now,
              })
              .where('definitionName', '=', definitionName)
              .execute();
          } else {
            await connection.query
              .insertInto('lifecycleDefinitionParameters')
              .values({
                definitionName,
                lifecycleKey: definitionName,
                version: 1,
                revision: nextRevision,
                parameters: JSON.stringify(sanitized),
                updatedById: actorId,
                createdAt: now,
                updatedAt: now,
              })
              .execute();
          }
          return {
            definitionName,
            lifecycleKey: definitionName,
            version: 1,
            revision: nextRevision,
            parameters: sanitized,
            updatedById: actorId,
            updatedAt: now.toISOString(),
          };
        });
      },
    };
  }
}
