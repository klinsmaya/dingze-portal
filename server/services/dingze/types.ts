import { randomBytes, randomInt } from 'node:crypto';

import type {
  Auth,
  UserAdministrationService,
} from '@nocobase/app-plugin-authentication';
import type { AppAuthorization } from '@nocobase/app-plugin-authorization/server';
import type { ServerFileRepositoryManager } from '@nocobase/app-plugin-file/server';
import type { NotificationService } from '@nocobase/app-plugin-notification/server';
import type { UserManagementService } from '@nocobase/app-plugin-users/server';
import type { driveManagerToken } from '@nocobase/app-server/drive';
import { ApiError } from '@nocobase/app-server/router';
import type { DatabaseManager } from '@nocobase/db';
import type { LifecycleRuntime } from '@nocobase/lifecycle';
import type { Logger } from '@nocobase/logging';
import type { ServiceToken } from '@nocobase/service-provider';

type AppDriveManager =
  typeof driveManagerToken extends ServiceToken<infer T> ? T : never;

import { LifecycleError as DingzeLifecycleError } from '@dingze/shared';
import type { DingzeWorkflowParameterStore } from '../../providers/lifecycles.js';

export const SYSTEM_ROLES = {
  consultAdmin: 'dz_consult_admin',
  consultant: 'dz_consultant',
  entAdmin: 'dz_ent_admin',
  entMember: 'dz_ent_member',
  ops: 'dz_ops',
} as const;

export const DZ_SYSTEM_ROLES: readonly string[] = Object.values(SYSTEM_ROLES);
export const PRIVILEGED_SYSTEM_ROLES: readonly string[] = [
  SYSTEM_ROLES.consultAdmin,
  SYSTEM_ROLES.ops,
];
export const ENTERPRISE_SIDE_ROLES: readonly string[] = [
  SYSTEM_ROLES.entAdmin,
  SYSTEM_ROLES.entMember,
];
export const NEUTRAL_SYSTEM_ROLES: readonly string[] = ['member', 'anonymous'];

export const APP_VERSION = '3.0.0';

export class DingzeError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'DINGZE_ERROR',
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DingzeError';
  }
}

const LIFECYCLE_HTTP: Record<DingzeLifecycleError['code'], number> = {
  FORBIDDEN: 403,
  INVALID_STATE: 409,
  REASON_REQUIRED: 400,
  LOCKED_STEP: 409,
  VALIDATION_FAILED: 422,
};

export function toDingzeError(error: unknown): unknown {
  if (error instanceof DingzeLifecycleError) {
    return new DingzeError(
      LIFECYCLE_HTTP[error.code],
      error.message,
      error.code,
    );
  }
  return error;
}

export function toApiError(raw: unknown): unknown {
  const err = toDingzeError(raw);
  if (!(err instanceof DingzeError)) return err;
  const statusMap: Record<
    number,
    ConstructorParameters<typeof ApiError>[0]['status']
  > = {
    400: 'INVALID_ARGUMENT',
    401: 'UNAUTHENTICATED',
    403: 'PERMISSION_DENIED',
    404: 'NOT_FOUND',
    409: 'ABORTED',
    410: 'NOT_FOUND',
    422: 'FAILED_PRECONDITION',
    429: 'RESOURCE_EXHAUSTED',
  };
  return new ApiError({
    status: statusMap[err.status] ?? 'INTERNAL',
    reason: err.code,
    domain: 'dingze',
    message: err.message,
    metadata:
      err.details && typeof err.details === 'object'
        ? (err.details as Record<string, unknown>)
        : undefined,
  });
}

export interface DingzeUserInfo {
  readonly id: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
}

export interface DingzeCaller {
  readonly userId: string | null;
  readonly user: DingzeUserInfo | null;
  readonly ip?: string;
  readonly origin?: string;
}

export interface DingzeDeps {
  readonly db: DatabaseManager;
  readonly auth: Auth;
  readonly authz: AppAuthorization;
  readonly users: UserManagementService;
  readonly userAdmin: UserAdministrationService;
  readonly files?: ServerFileRepositoryManager;
  readonly drive?: AppDriveManager;
  readonly notifications?: NotificationService;
  readonly lifecycle?: LifecycleRuntime;
  readonly workflowParams?: DingzeWorkflowParameterStore;
  readonly logger?: Logger;
}

export function requireCallerUserId(caller: DingzeCaller): string {
  if (!caller.userId) throw new DingzeError(401, '请先登录', 'UNAUTHENTICATED');
  return caller.userId;
}

export function actorDisplayName(caller: DingzeCaller): string {
  return caller.user?.name || caller.user?.username || '有人';
}

export function text(value: unknown, label: string, max = 100): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new DingzeError(400, `请填写${label}`, 'INVALID_ARGUMENT');
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new DingzeError(
      400,
      `${label}不能超过 ${max} 个字`,
      'INVALID_ARGUMENT',
    );
  }
  return trimmed;
}

export function optionalText(
  value: unknown,
  label: string,
  max = 100,
): string | null {
  if (value === undefined || value === null || value === '') return null;
  return text(value, label, max);
}

export function positiveId(value: unknown, label: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new DingzeError(400, `缺少${label}`, 'INVALID_ARGUMENT');
  }
  return id;
}

export function generatePassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const letters = Array.from(
    randomBytes(6),
    (b) => alphabet[b % alphabet.length],
  ).join('');
  return `Dz${letters}${randomInt(1000, 10000)}`;
}

export function generateSpaceName(): string {
  return `dz-${randomBytes(5).toString('hex')}`;
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/** Safe primitive-to-string conversion for untyped Kysely / JSON values. */
export function asStr(value: unknown, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${value}`;
  }
  return fallback;
}

/** Safe nullable primitive-to-string conversion for untyped Kysely / JSON values. */
export function asOptStr(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const s = asStr(value);
  return s || null;
}

export function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
  }
  return null;
}

export function syntheticEmailForUsername(username: string): string {
  const safe = username
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .slice(0, 48);
  return `${safe || 'user'}@dingze.local`;
}
