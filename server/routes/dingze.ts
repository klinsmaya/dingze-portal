import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorHandler,
  apiErrorResponses,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import type { LifecycleAction } from '@dingze/shared';
import { DINGZE_COACH_DEFINITIONS } from '../providers/dingze-agents.js';
import { dingzeDepsToken } from '../providers/dingze-services.js';
import {
  assertAccountUsable,
  loadProjectContext,
  systemAccess,
} from '../services/dingze/access.js';
import { accountStatus, changePassword } from '../services/dingze/accounts.js';
import {
  acknowledgeUpstream,
  artifactDetail,
  dismissOrgNotice,
  grantStepException,
  importArtifacts,
  importSources,
  projectOverview,
  recordDissent,
  requireArtifactDef,
  saveArtifact,
  transitionArtifact,
  upstreamChanges,
} from '../services/dingze/artifacts.js';
import { consultantBoard } from '../services/dingze/board.js';
import {
  campAccounts,
  campAttach,
  campClose,
  campDetail,
  campEnroll,
  campInvites,
  campRemind,
  listCamps,
  saveCamp,
} from '../services/dingze/camps.js';
import {
  addComment,
  listComments,
  resolveComment,
} from '../services/dingze/comments.js';
import {
  createOwnProject,
  createProject,
  listEnterprises,
  myProjects,
  provisionEnterprise,
} from '../services/dingze/enterprises.js';
import {
  actOnExpertRequest,
  createExpertRequest,
  expertRequestDetail,
  listExpertRequests,
} from '../services/dingze/expert.js';
import {
  addGuidanceGap,
  listGuidanceGaps,
  reviewGuidanceGap,
} from '../services/dingze/guidance.js';
import {
  checkInvite,
  listInvites,
  registerWithInvite,
  registrationStatus,
  reviewRegistration,
  saveInvite,
} from '../services/dingze/invites.js';
import {
  addMaterial,
  deleteMaterial,
  downloadMaterial,
  getMaterial,
  getProfile,
  listAttachments,
  listMaterials,
  saveProfile,
  searchMaterials,
  setMaterialLibrary,
  setMaterialShared,
  uploadMaterialFile,
} from '../services/dingze/materials.js';
import {
  addEnterpriseMembers,
  createUser,
  createUsers,
  projectMembers,
  removeEnterpriseMember,
  removeProjectMember,
  setAccountDisabled,
  setEnterpriseAdmin,
  setMemberDepartment,
  setProjectMembers,
} from '../services/dingze/members.js';
import {
  markNotificationsRead,
  myNotifications,
} from '../services/dingze/notify.js';
import {
  deleteOrgUnit,
  deleteProject,
  enterpriseDetail,
  importOrgUnits,
  listUsers,
  resetPassword,
  saveOrgUnit,
  setProjectArchived,
  updateEnterprise,
  updateProject,
} from '../services/dingze/ops.js';
import { planBookSources } from '../services/dingze/plan-book-sources.js';
import {
  artifactHistory,
  artifactRegistry,
  deliveryBundle,
  recordExport,
  versionDiff,
  versionPayload,
} from '../services/dingze/registry.js';
import { exportSnapshot, importSnapshot } from '../services/dingze/snapshot.js';
import { trialSignUp } from '../services/dingze/trial.js';
import {
  type DingzeCaller,
  DingzeError,
  toApiError,
  asStr,
} from '../services/dingze/types.js';
import { opsBoard } from '../services/dingze/usage.js';

const TRANSITIONS: LifecycleAction[] = [
  'stepDone',
  'submitReview',
  'approve',
  'returnToEdit',
  'confirm',
  'reopen',
  'forceLock',
  'forceReturn',
  'selfReview',
];

const AnyData = z.unknown();

function callerFrom(c: Context<AuthEnv>): DingzeCaller {
  const session = c.get('auth');
  const user = session?.user;
  const forwarded = c.req.header('x-forwarded-for');
  const ip =
    forwarded?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'local';
  const origin =
    c.req.header('origin') ||
    (() => {
      try {
        return new URL(c.req.url).origin;
      } catch {
        return undefined;
      }
    })();
  return {
    userId: user?.id ?? null,
    user: user
      ? {
          id: user.id,
          name: user.name || user.email || user.id,
          username: (user as { username?: string | null }).username ?? null,
          email: user.email ?? null,
        }
      : null,
    ip,
    origin,
  };
}

async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await c.req.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function docGet(summary: string, operationId: string, isPublic = false) {
  return describeRoute({
    tags: ['Dingze'],
    summary,
    operationId,
    ...(isPublic ? { security: [] } : {}),
    responses: {
      '200': dataResponse(AnyData),
      ...apiErrorResponses,
    },
  });
}

function docPost(summary: string, operationId: string, isPublic = false) {
  return describeRoute({
    tags: ['Dingze'],
    summary,
    operationId,
    ...(isPublic ? { security: [] } : {}),
    responses: {
      '200': dataResponse(AnyData),
      ...apiErrorResponses,
    },
  });
}

/**
 * Full Dingze business API mounted under `/api/dingze/*`.
 * - Every authenticated route requires Better Auth session + account usability check (not disabled, password changed).
 * - Public routes (invite lookup/register, registration status, free trial signup) are explicitly marked
 *   `security: []` and protected by IP & invite-code rate limits.
 * - Enterprise and per-project isolation is enforced authoritatively inside every service handler.
 */
export const dingzeRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const root = new Hono();
    const router = new Hono<AuthEnv>();
    const auth = app.container.resolve(authenticationToken);
    const deps = app.container.resolve(dingzeDepsToken);

    router.onError((error, c) => apiErrorHandler(toApiError(error), c));

    // ── Public invite & trial routes (rate-limited; security: []) ──────────
    router.get(
      '/checkInvite',
      docGet(
        'Validate invite code before registration',
        'dingzeCheckInvite',
        true,
      ),
      async (c) => {
        const data = await checkInvite(deps, callerFrom(c), {
          code: c.req.query('code'),
        });
        return c.json({ data });
      },
    );

    router.post(
      '/registerWithInvite',
      docPost(
        'Register an enterprise member using an invite code',
        'dingzeRegisterWithInvite',
        true,
      ),
      async (c) => {
        const body = await readJsonBody(c);
        const data = await registerWithInvite(deps, callerFrom(c), body);
        return c.json({ data });
      },
    );

    router.get(
      '/registrationStatus',
      docGet(
        'Check pending/rejected registration status before login',
        'dingzeRegistrationStatus',
        true,
      ),
      async (c) => {
        const data = await registrationStatus(deps, callerFrom(c), {
          account: c.req.query('account'),
        });
        return c.json({ data });
      },
    );

    router.post(
      '/trialSignUp',
      docPost(
        'Self-service free trial signup (creates trial enterprise, admin and self-service project)',
        'dingzeTrialSignUp',
        true,
      ),
      async (c) => {
        const body = await readJsonBody(c);
        const data = await trialSignUp(deps, callerFrom(c), body);
        return c.json({ data });
      },
    );

    // ── Authenticated account status & self password change (exempt from mustChangePassword) ──
    router.get(
      '/accountStatus',
      auth.required(),
      docGet(
        'Check current account status (disabled / mustChangePassword)',
        'dingzeAccountStatus',
      ),
      async (c) => {
        const caller = callerFrom(c);
        const [status, access] = await Promise.all([
          accountStatus(deps, caller),
          systemAccess(deps, caller),
        ]);
        return c.json({
          data: {
            ...status,
            roles: access.roles,
            user: caller.user,
          },
        });
      },
    );

    router.post(
      '/changePassword',
      auth.required(),
      docPost(
        'Change own password and clear initial-password gate',
        'dingzeChangePassword',
      ),
      async (c) => {
        const body = await readJsonBody(c);
        const data = await changePassword(
          deps,
          callerFrom(c),
          body,
          c.req.raw.headers,
        );
        return c.json({ data });
      },
    );

    // ── Helper to register authenticated, account-checked GET/POST handlers ──
    const authedGet = (
      path: string,
      summary: string,
      operationId: string,
      fn: (c: Context<AuthEnv>, caller: DingzeCaller) => Promise<unknown>,
    ) => {
      router.get(
        path,
        auth.required(),
        docGet(summary, operationId),
        async (c) => {
          const caller = callerFrom(c);
          await assertAccountUsable(deps, caller);
          const data = await fn(c, caller);
          return c.json({ data });
        },
      );
    };

    const authedPost = (
      path: string,
      summary: string,
      operationId: string,
      fn: (
        c: Context<AuthEnv>,
        caller: DingzeCaller,
        body: Record<string, unknown>,
      ) => Promise<unknown>,
    ) => {
      router.post(
        path,
        auth.required(),
        docPost(summary, operationId),
        async (c) => {
          const caller = callerFrom(c);
          await assertAccountUsable(deps, caller);
          const body = await readJsonBody(c);
          const data = await fn(c, caller, body);
          return c.json({ data });
        },
      );
    };

    // ── Digital consultant availability (checks real NocoBase 3 Agents model services) ──
    authedGet(
      '/coaches',
      'List stage digital consultants and real model-service readiness',
      'dingzeCoaches',
      async () => {
        let modelAvailable = false;
        let models: { service: string; model: string; label?: string }[] = [];
        if (app.container.has(agentsToken)) {
          try {
            const conn = deps.db.connection();
            const services = await conn.query
              .selectFrom('agModelServices')
              .selectAll()
              .execute();
            for (const svc of services) {
              if (svc.enabled === false || svc.enabled === 0) continue;
              const rawModels =
                typeof svc.models === 'string'
                  ? (JSON.parse(svc.models) as unknown[])
                  : Array.isArray(svc.models)
                    ? svc.models
                    : [];
              for (const m of rawModels as Record<string, unknown>[]) {
                const kind = asStr(m.kind ?? m.type ?? 'chat');
                if (kind === 'chat' && m.enabled !== false) {
                  models.push({
                    service: String(svc.name ?? svc.id),
                    model: asStr(m.id ?? m.model ?? ''),
                    label: asStr(m.name ?? m.id ?? ''),
                  });
                }
              }
            }
            modelAvailable = models.length > 0;
          } catch {
            modelAvailable = false;
            models = [];
          }
        }
        return {
          available: modelAvailable,
          models,
          coaches: DINGZE_COACH_DEFINITIONS,
        };
      },
    );

    // ── Projects & overview ──
    authedGet(
      '/myProjects',
      'List projects visible to the caller',
      'dingzeMyProjects',
      (c, caller) =>
        myProjects(deps, caller, {
          q: c.req.query('q') || undefined,
          year: c.req.query('year') ? Number(c.req.query('year')) : undefined,
          service:
            c.req.query('service') === 'self' ||
            c.req.query('service') === 'guided'
              ? (c.req.query('service') as 'self' | 'guided')
              : undefined,
          status:
            (c.req.query('status') as
              'active' | 'archived' | 'all' | undefined) || undefined,
          page: c.req.query('page') ? Number(c.req.query('page')) : undefined,
          pageSize: c.req.query('pageSize')
            ? Number(c.req.query('pageSize'))
            : undefined,
        }),
    );

    authedGet(
      '/consultantBoard',
      'Consultant workload board',
      'dingzeConsultantBoard',
      (_c, caller) => consultantBoard(deps, caller),
    );

    authedGet(
      '/opsBoard',
      'Operations dashboard and AI usage',
      'dingzeOpsBoard',
      (_c, caller) => opsBoard(deps, caller),
    );

    authedGet(
      '/projectOverview',
      'Project overview, org units, team and artifacts',
      'dingzeProjectOverview',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return projectOverview(deps, pc);
      },
    );

    // ── Artifacts, versions, transitions, upstream & imports ──
    authedGet(
      '/artifactDetail',
      'Artifact detail and current/locked versions',
      'dingzeArtifactDetail',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return artifactDetail(
          deps,
          pc,
          requireArtifactDef(c.req.query('code')),
        );
      },
    );

    authedPost(
      '/saveArtifact',
      'Save artifact draft with optimistic concurrency lock',
      'dingzeSaveArtifact',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return saveArtifact(deps, caller, pc, requireArtifactDef(v.code), {
          payload: v.payload,
          baseRev: Number(v.baseRev ?? 0),
          note: typeof v.note === 'string' ? v.note : undefined,
          fromProposalId: v.fromProposalId
            ? Number(v.fromProposalId)
            : undefined,
          aiSuggested: v.aiSuggested === true,
          changes: v.changes,
        });
      },
    );

    authedPost(
      '/transition',
      'Execute artifact lifecycle transition',
      'dingzeTransitionArtifact',
      async (_c, caller, v) => {
        const act = asStr(v.action ?? '') as LifecycleAction;
        if (!TRANSITIONS.includes(act)) {
          throw new DingzeError(400, '未知的操作', 'INVALID_ACTION');
        }
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return transitionArtifact(
          deps,
          caller,
          pc,
          requireArtifactDef(v.code),
          act,
          typeof v.reason === 'string' ? v.reason : undefined,
          {
            answers: Array.isArray(v.answers)
              ? (v.answers as { key: string; ok: boolean; note?: string }[])
              : undefined,
            expectRev:
              v.expectRev !== undefined ? Number(v.expectRev) : undefined,
          },
        );
      },
    );

    authedGet(
      '/artifactRegistry',
      'Artifact registry summary',
      'dingzeArtifactRegistry',
      async (c, caller) =>
        artifactRegistry(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
        ),
    );

    authedGet(
      '/artifactHistory',
      'Artifact version and audit history',
      'dingzeArtifactHistory',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return artifactHistory(
          deps,
          pc,
          requireArtifactDef(c.req.query('code')),
        );
      },
    );

    authedGet(
      '/versionPayload',
      'Read a specific saved version payload',
      'dingzeVersionPayload',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return versionPayload(
          deps,
          pc,
          requireArtifactDef(c.req.query('code')),
          c.req.query('rev'),
        );
      },
    );

    authedGet(
      '/versionDiff',
      'Diff two saved versions of an artifact',
      'dingzeVersionDiff',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return versionDiff(
          deps,
          pc,
          requireArtifactDef(c.req.query('code')),
          c.req.query('from'),
          c.req.query('to'),
        );
      },
    );

    authedGet(
      '/deliveryBundle',
      'Delivery payloads and export log',
      'dingzeDeliveryBundle',
      async (c, caller) =>
        deliveryBundle(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
        ),
    );

    authedGet(
      '/planBookSources',
      'Exact locked/draft source versions for plan book export',
      'dingzePlanBookSources',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return planBookSources(deps, pc, String(c.req.query('code') ?? ''));
      },
    );

    authedPost(
      '/recordExport',
      'Record an Excel/Word/SVG/PNG export',
      'dingzeRecordExport',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return recordExport(deps, caller, pc, requireArtifactDef(v.code), v);
      },
    );

    authedGet(
      '/upstreamChanges',
      'Inspect upstream artifact changes since baseline',
      'dingzeUpstreamChanges',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return upstreamChanges(
          deps,
          pc,
          requireArtifactDef(c.req.query('code')),
        );
      },
    );

    authedPost(
      '/acknowledgeUpstream',
      'Acknowledge reviewed upstream changes',
      'dingzeAcknowledgeUpstream',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return acknowledgeUpstream(
          deps,
          caller,
          pc,
          requireArtifactDef(v.code),
          typeof v.note === 'string' ? v.note : undefined,
        );
      },
    );

    authedPost(
      '/dismissOrgNotice',
      'Dismiss organization-change notice on a locked table',
      'dingzeDismissOrgNotice',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return dismissOrgNotice(
          deps,
          caller,
          pc,
          asStr(v.code ?? ''),
          typeof v.note === 'string' ? v.note : undefined,
        );
      },
    );

    authedPost(
      '/recordDissent',
      'Record team dissent on an artifact',
      'dingzeRecordDissent',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return recordDissent(
          deps,
          caller,
          pc,
          requireArtifactDef(v.code),
          asStr(v.content ?? ''),
        );
      },
    );

    authedPost(
      '/grantException',
      'Grant step-unlock exception (still enforces validation)',
      'dingzeGrantException',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return grantStepException(
          deps,
          caller,
          pc,
          requireArtifactDef(v.code),
          asStr(v.reason ?? ''),
        );
      },
    );

    authedGet(
      '/importSources',
      'List sibling projects eligible to import artifacts from',
      'dingzeImportSources',
      async (c, caller) =>
        importSources(
          deps,
          caller,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
        ),
    );

    authedPost(
      '/importArtifacts',
      'Import selected artifacts as drafts from a sibling project',
      'dingzeImportArtifacts',
      async (_c, caller, v) =>
        importArtifacts(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          { sourceProjectId: v.sourceProjectId, codes: v.codes },
        ),
    );

    // ── Comments ──
    authedGet(
      '/listComments',
      'List comment threads for an artifact',
      'dingzeListComments',
      async (c, caller) => {
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        return listComments(deps, pc, requireArtifactDef(c.req.query('code')));
      },
    );

    authedPost(
      '/addComment',
      'Add a comment or reply with anchors and mentions',
      'dingzeAddComment',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return addComment(deps, caller, pc, requireArtifactDef(v.code), v);
      },
    );

    authedPost(
      '/resolveComment',
      'Resolve or reopen a comment thread',
      'dingzeResolveComment',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return resolveComment(deps, caller, pc, v);
      },
    );

    // ── Materials, files & enterprise profile ──
    router.post(
      '/uploadMaterialFile',
      auth.required(),
      docPost(
        'Upload a raw material original into V3 file storage',
        'dingzeUploadMaterialFile',
      ),
      async (c) => {
        const caller = callerFrom(c);
        await assertAccountUsable(deps, caller);
        const form = await c.req.formData();
        const file = form.get('file');
        if (!(file instanceof File)) {
          throw new DingzeError(400, '请选择要上传的文件', 'INVALID_ARGUMENT');
        }
        const data = await uploadMaterialFile(deps, caller, file);
        return c.json({ data });
      },
    );

    router.get(
      '/downloadMaterial',
      auth.required(),
      docGet(
        'Stream an authorized material original file',
        'dingzeDownloadMaterial',
      ),
      async (c) => {
        const caller = callerFrom(c);
        await assertAccountUsable(deps, caller);
        const pc = await loadProjectContext(
          deps,
          caller,
          c.req.query('projectId'),
        );
        const { bytes, fileName, contentType } = await downloadMaterial(
          deps,
          pc,
          c.req.query('id'),
        );
        return new Response(Buffer.from(bytes), {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            'Cache-Control': 'private, no-store',
          },
        });
      },
    );

    authedGet(
      '/listMaterials',
      'List project and enterprise-shared library materials',
      'dingzeListMaterials',
      async (c, caller) =>
        listMaterials(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
        ),
    );

    authedGet(
      '/listAttachments',
      'List artifact-level attachments',
      'dingzeListAttachments',
      async (c, caller) =>
        listAttachments(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
          c.req.query('code'),
        ),
    );

    authedPost(
      '/setMaterialLibrary',
      'Add or remove an attachment in the project library',
      'dingzeSetMaterialLibrary',
      async (_c, caller, v) =>
        setMaterialLibrary(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v.id,
          v.inLibrary,
        ),
    );

    authedPost(
      '/setMaterialShared',
      'Mark or unmark a library material as enterprise-shared',
      'dingzeSetMaterialShared',
      async (_c, caller, v) =>
        setMaterialShared(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v.id,
          v.shared,
        ),
    );

    authedGet(
      '/getMaterial',
      'Read extracted material text with offset paging',
      'dingzeGetMaterial',
      async (c, caller) =>
        getMaterial(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
          c.req.query('id'),
          c.req.query('offset'),
        ),
    );

    authedPost(
      '/addMaterial',
      'Create a material record and claim optional uploaded original',
      'dingzeAddMaterial',
      async (_c, caller, v) =>
        addMaterial(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v,
        ),
    );

    authedPost(
      '/deleteMaterial',
      'Delete a project material and its stored file',
      'dingzeDeleteMaterial',
      async (_c, caller, v) =>
        deleteMaterial(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v.id,
        ),
    );

    authedGet(
      '/searchMaterials',
      'Keyword search across readable library materials',
      'dingzeSearchMaterials',
      async (c, caller) =>
        searchMaterials(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
          c.req.query('query'),
        ),
    );

    authedGet(
      '/getProfile',
      'Get project enterprise profile items',
      'dingzeGetProfile',
      async (c, caller) =>
        getProfile(
          deps,
          await loadProjectContext(deps, caller, c.req.query('projectId')),
        ),
    );

    authedPost(
      '/saveProfile',
      'Save project enterprise profile with optimistic rev check',
      'dingzeSaveProfile',
      async (_c, caller, v) =>
        saveProfile(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v,
        ),
    );

    // ── Notifications ──
    authedGet(
      '/myNotifications',
      'List caller notifications',
      'dingzeMyNotifications',
      (c, caller) =>
        myNotifications(deps, caller, {
          limit: c.req.query('limit'),
          unread: c.req.query('unread'),
        }),
    );

    authedPost(
      '/markNotificationsRead',
      'Mark notifications as read',
      'dingzeMarkNotificationsRead',
      (_c, caller, v) => markNotificationsRead(deps, caller, v),
    );

    // ── Expert consultation ──
    authedGet(
      '/listExpertRequests',
      'List visible expert consultation requests',
      'dingzeListExpertRequests',
      (c, caller) =>
        listExpertRequests(deps, caller, {
          projectId: c.req.query('projectId'),
        }),
    );

    authedGet(
      '/expertRequestDetail',
      'Get expert consultation detail and authorized citations',
      'dingzeExpertRequestDetail',
      (c, caller) => expertRequestDetail(deps, caller, c.req.query('id')),
    );

    authedPost(
      '/createExpertRequest',
      'Create a new expert consultation request',
      'dingzeCreateExpertRequest',
      async (_c, caller, v) =>
        createExpertRequest(
          deps,
          caller,
          await loadProjectContext(deps, caller, v.projectId),
          v,
        ),
    );

    authedPost(
      '/actOnExpertRequest',
      'Advance expert consultation lifecycle',
      'dingzeActOnExpertRequest',
      (_c, caller, v) => actOnExpertRequest(deps, caller, v),
    );

    // ── Guidance gaps ──
    authedPost(
      '/addGuidanceGap',
      'Report a methodology/AI guidance gap',
      'dingzeAddGuidanceGap',
      async (_c, caller, v) => {
        const pc = await loadProjectContext(deps, caller, v.projectId);
        return addGuidanceGap(deps, caller, pc, requireArtifactDef(v.code), v);
      },
    );

    authedGet(
      '/listGuidanceGaps',
      'List reported guidance gaps',
      'dingzeListGuidanceGaps',
      (_c, caller) => listGuidanceGaps(deps, caller),
    );

    authedPost(
      '/reviewGuidanceGap',
      'Review or ship a guidance gap',
      'dingzeReviewGuidanceGap',
      (_c, caller, v) => reviewGuidanceGap(deps, caller, v),
    );

    // ── Camps ──
    authedGet(
      '/listCamps',
      'List training camps',
      'dingzeListCamps',
      (_c, caller) => listCamps(deps, caller),
    );

    authedPost(
      '/saveCamp',
      'Create or update a training camp',
      'dingzeSaveCamp',
      (_c, caller, v) => saveCamp(deps, caller, v as never),
    );

    authedGet(
      '/campDetail',
      'Get camp readiness, live board and closing summary',
      'dingzeCampDetail',
      (c, caller) => campDetail(deps, caller, c.req.query('campId')),
    );

    authedPost(
      '/campEnroll',
      'Bulk enroll enterprises into a camp',
      'dingzeCampEnroll',
      (_c, caller, v) => campEnroll(deps, caller, v as never),
    );

    authedPost(
      '/campAttach',
      'Attach or detach projects to a camp',
      'dingzeCampAttach',
      (_c, caller, v) => campAttach(deps, caller, v as never),
    );

    authedPost(
      '/campAccounts',
      'Bulk create member accounts for a camp project',
      'dingzeCampAccounts',
      (_c, caller, v) => campAccounts(deps, caller, v as never),
    );

    authedPost(
      '/campRemind',
      'Send pre-camp readiness reminders to project leads',
      'dingzeCampRemind',
      (_c, caller, v) => campRemind(deps, caller, v as never),
    );

    authedPost(
      '/campInvites',
      'Issue team invite codes for camp projects',
      'dingzeCampInvites',
      (_c, caller, v) => campInvites(deps, caller, v as never),
    );

    authedPost(
      '/campClose',
      'Close camp and transition projects to in-house mode',
      'dingzeCampClose',
      (_c, caller, v) => campClose(deps, caller, v as never),
    );

    // ── Invites & registrations (authenticated admin) ──
    authedGet(
      '/listInvites',
      'List enterprise invite codes and registrations',
      'dingzeListInvites',
      (c, caller) => listInvites(deps, caller, c.req.query('enterpriseId')),
    );

    authedPost(
      '/saveInvite',
      'Create or update an enterprise invite code',
      'dingzeSaveInvite',
      (_c, caller, v) => saveInvite(deps, caller, v as never),
    );

    authedPost(
      '/reviewRegistration',
      'Approve or reject a pending invite registration',
      'dingzeReviewRegistration',
      (_c, caller, v) => reviewRegistration(deps, caller, v as never),
    );

    // ── Enterprises, org units, projects, members & accounts ──
    authedPost(
      '/provisionEnterprise',
      'Provision an enterprise and its initial admin',
      'dingzeProvisionEnterprise',
      (_c, caller, v) => provisionEnterprise(deps, caller, v as never),
    );

    authedGet(
      '/listEnterprises',
      'List enterprises with optional search and pagination',
      'dingzeListEnterprises',
      (c, caller) =>
        listEnterprises(deps, caller, {
          q: c.req.query('q') || undefined,
          page: c.req.query('page') ? Number(c.req.query('page')) : undefined,
          pageSize: c.req.query('pageSize')
            ? Number(c.req.query('pageSize'))
            : undefined,
        }),
    );

    authedGet(
      '/enterpriseDetail',
      'Get enterprise profile, projects, org units and members',
      'dingzeEnterpriseDetail',
      (c, caller) =>
        enterpriseDetail(deps, caller, c.req.query('enterpriseId')),
    );

    authedPost(
      '/updateEnterprise',
      'Update enterprise profile or self-project switch',
      'dingzeUpdateEnterprise',
      (_c, caller, v) => updateEnterprise(deps, caller, v as never),
    );

    authedPost(
      '/createProject',
      'Create a consulting project (ops)',
      'dingzeCreateProject',
      (_c, caller, v) => createProject(deps, caller, v as never),
    );

    authedPost(
      '/createOwnProject',
      'Create a self-service project (enterprise admin)',
      'dingzeCreateOwnProject',
      (_c, caller, v) => createOwnProject(deps, caller, v as never),
    );

    authedPost(
      '/updateProject',
      'Update project settings (ops)',
      'dingzeUpdateProject',
      (_c, caller, v) => updateProject(deps, caller, v as never),
    );

    authedPost(
      '/setProjectArchived',
      'Archive or restore a project',
      'dingzeSetProjectArchived',
      (_c, caller, v) => setProjectArchived(deps, caller, v as never),
    );

    authedPost(
      '/deleteProject',
      'Permanently delete a project after exact name confirmation',
      'dingzeDeleteProject',
      (_c, caller, v) => deleteProject(deps, caller, v as never),
    );

    authedGet(
      '/projectMembers',
      'List project members and assignable candidates',
      'dingzeProjectMembers',
      (c, caller) => projectMembers(deps, caller, c.req.query('projectId')),
    );

    authedPost(
      '/setProjectMembers',
      'Add or update project members within caller tier',
      'dingzeSetProjectMembers',
      (_c, caller, v) =>
        setProjectMembers(deps, caller, v.projectId, v.members),
    );

    authedPost(
      '/removeProjectMember',
      'Remove a member from a project',
      'dingzeRemoveProjectMember',
      (_c, caller, v) => removeProjectMember(deps, caller, v as never),
    );

    authedPost(
      '/addEnterpriseMembers',
      'Assign consulting accounts to an enterprise',
      'dingzeAddEnterpriseMembers',
      (_c, caller, v) => addEnterpriseMembers(deps, caller, v as never),
    );

    authedPost(
      '/removeEnterpriseMember',
      'Remove an account from an enterprise',
      'dingzeRemoveEnterpriseMember',
      (_c, caller, v) => removeEnterpriseMember(deps, caller, v as never),
    );

    authedPost(
      '/setEnterpriseAdmin',
      'Grant or revoke enterprise admin role',
      'dingzeSetEnterpriseAdmin',
      (_c, caller, v) => setEnterpriseAdmin(deps, caller, v as never),
    );

    authedPost(
      '/setAccountDisabled',
      'Disable or re-enable a Dingze user account',
      'dingzeSetAccountDisabled',
      (_c, caller, v) => setAccountDisabled(deps, caller, v as never),
    );

    authedPost(
      '/saveOrgUnit',
      'Create or update an organization unit',
      'dingzeSaveOrgUnit',
      (_c, caller, v) => saveOrgUnit(deps, caller, v as never),
    );

    authedPost(
      '/importOrgUnits',
      'Bulk import organization units from tabular rows',
      'dingzeImportOrgUnits',
      (_c, caller, v) => importOrgUnits(deps, caller, v as never),
    );

    authedPost(
      '/deleteOrgUnit',
      'Delete an empty organization unit',
      'dingzeDeleteOrgUnit',
      (_c, caller, v) => deleteOrgUnit(deps, caller, v as never),
    );

    authedPost(
      '/setMemberDepartment',
      'Assign an enterprise member to an org unit',
      'dingzeSetMemberDepartment',
      (_c, caller, v) => setMemberDepartment(deps, caller, v as never),
    );

    authedGet(
      '/listUsers',
      'List Dingze user accounts (ops)',
      'dingzeListUsers',
      (c, caller) =>
        listUsers(deps, caller, {
          q: c.req.query('q') || undefined,
          role: c.req.query('role') || undefined,
        }),
    );

    authedPost(
      '/createUser',
      'Create a Dingze account and optional project memberships',
      'dingzeCreateUser',
      (_c, caller, v) => createUser(deps, caller, v as never),
    );

    authedPost(
      '/createUsers',
      'Batch create enterprise member accounts',
      'dingzeCreateUsers',
      (_c, caller, v) => createUsers(deps, caller, v as never),
    );

    authedPost(
      '/resetPassword',
      'Reset a Dingze user password and require change on login',
      'dingzeResetPassword',
      (_c, caller, v) => resetPassword(deps, caller, v as never),
    );

    // ── Snapshot export / V2→V3 import (root only) ──
    authedPost(
      '/exportSnapshot',
      'Export Dingze data snapshot (root only)',
      'dingzeExportSnapshot',
      (_c, caller, v) => exportSnapshot(deps, caller, v),
    );

    authedPost(
      '/importSnapshot',
      'Import V2/V3 Dingze snapshot into empty DB (root only)',
      'dingzeImportSnapshot',
      (_c, caller, v) => importSnapshot(deps, caller, v as never),
    );

    root.route('/dingze', router);
    return root;
  });

export default dingzeRoutes;
