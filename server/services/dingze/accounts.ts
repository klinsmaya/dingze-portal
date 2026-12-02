import { asStr } from './types.js';
import type { DatabaseConnection } from '@nocobase/db';

import { passwordProblem } from '@dingze/shared';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  requireCallerUserId,
} from './types.js';

export interface AccountFacts {
  readonly enterpriseId: number | null;
  readonly orgUnitId: number | null;
  readonly phone: string | null;
  readonly disabled: boolean;
  readonly mustChangePassword: boolean;
}

function toFacts(
  row: Record<string, unknown> | undefined,
  userDisabledAt?: unknown,
): AccountFacts {
  return {
    enterpriseId: row?.enterpriseId != null ? Number(row.enterpriseId) : null,
    orgUnitId: row?.orgUnitId != null ? Number(row.orgUnitId) : null,
    phone: row?.phone ? asStr(row.phone) : null,
    disabled: Boolean(row?.disabledAt) || Boolean(userDisabledAt),
    mustChangePassword: Boolean(row?.mustChangePassword),
  };
}

export async function accountFacts(
  deps: DingzeDeps,
  userId: string,
  connection?: DatabaseConnection,
): Promise<AccountFacts> {
  const conn = connection ?? deps.db.connection();
  const [row, userRow] = await Promise.all([
    conn.query
      .selectFrom('dz_accounts')
      .selectAll()
      .where('userId', '=', userId)
      .executeTakeFirst(),
    conn.query
      .selectFrom('user')
      .select(['id', 'disabledAt'])
      .where('id', '=', userId)
      .executeTakeFirst(),
  ]);
  return toFacts(row, userRow?.disabledAt);
}

export async function accountFactsOf(
  deps: DingzeDeps,
  userIds: readonly string[],
  connection?: DatabaseConnection,
): Promise<Map<string, AccountFacts>> {
  const map = new Map<string, AccountFacts>();
  if (!userIds.length) return map;
  const conn = connection ?? deps.db.connection();
  const [rows, users] = await Promise.all([
    conn.query
      .selectFrom('dz_accounts')
      .selectAll()
      .where('userId', 'in', [...userIds])
      .execute(),
    conn.query
      .selectFrom('user')
      .select(['id', 'disabledAt'])
      .where('id', 'in', [...userIds])
      .execute(),
  ]);
  const disabledById = new Map(users.map((u) => [String(u.id), u.disabledAt]));
  const byUser = new Map(
    rows.map((r) => [String(r.userId), r as Record<string, unknown>]),
  );
  for (const id of userIds) {
    map.set(id, toFacts(byUser.get(id), disabledById.get(id)));
  }
  return map;
}

export async function patchAccount(
  deps: DingzeDeps,
  userId: string,
  values: Partial<{
    enterpriseId: number | null;
    orgUnitId: number | null;
    phone: string | null;
    disabledAt: Date | null;
    disabledById: string | null;
    mustChangePassword: boolean;
  }>,
  actorId: string | null,
  connection?: DatabaseConnection,
): Promise<void> {
  const conn = connection ?? deps.db.connection();
  const existing = await conn.query
    .selectFrom('dz_accounts')
    .select('id')
    .where('userId', '=', userId)
    .executeTakeFirst();
  const now = new Date();
  if (existing) {
    await conn.query
      .updateTable('dz_accounts')
      .set({
        ...values,
        updatedById: actorId,
        updatedAt: now,
      })
      .where('userId', '=', userId)
      .execute();
  } else {
    await conn.query
      .insertInto('dz_accounts')
      .values({
        userId,
        enterpriseId: values.enterpriseId ?? null,
        orgUnitId: values.orgUnitId ?? null,
        phone: values.phone ?? null,
        disabledAt: values.disabledAt ?? null,
        disabledById: values.disabledById ?? null,
        mustChangePassword: values.mustChangePassword ?? false,
        createdById: actorId,
        updatedById: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }
}

export async function setAccountDepartment(
  deps: DingzeDeps,
  enterpriseId: number,
  userId: string,
  orgUnitId: number | null,
  actorId: string | null,
  connection?: DatabaseConnection,
): Promise<number> {
  const conn = connection ?? deps.db.connection();
  await patchAccount(deps, userId, { enterpriseId, orgUnitId }, actorId, conn);
  const projects = await conn.query
    .selectFrom('dz_projects')
    .select('id')
    .where('enterpriseId', '=', enterpriseId)
    .execute();
  const projectIds = projects.map((p) => Number(p.id));
  if (!projectIds.length) return 0;
  const rows = await conn.query
    .selectFrom('dz_project_members')
    .select(['id', 'orgUnitId'])
    .where('userId', '=', userId)
    .where('projectId', 'in', projectIds)
    .execute();
  const now = new Date();
  for (const row of rows) {
    if ((row.orgUnitId != null ? Number(row.orgUnitId) : null) !== orgUnitId) {
      await conn.query
        .updateTable('dz_project_members')
        .set({ orgUnitId, updatedById: actorId, updatedAt: now })
        .where('id', '=', Number(row.id))
        .execute();
    }
  }
  return rows.length;
}

export async function accountStatus(
  deps: DingzeDeps,
  caller: DingzeCaller,
): Promise<{ disabled: boolean; mustChangePassword: boolean }> {
  const userId = requireCallerUserId(caller);
  const account = await accountFacts(deps, userId);
  return {
    disabled: account.disabled,
    mustChangePassword: account.mustChangePassword,
  };
}

export async function changePassword(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { oldPassword?: unknown; newPassword?: unknown },
  requestHeaders: Headers,
): Promise<{ ok: true }> {
  const userId = requireCallerUserId(caller);
  const account = await accountFacts(deps, userId);
  if (account.disabled) {
    throw new DingzeError(
      403,
      '这个账号已停用，请联系本企业管理员或咨询机构',
      'ACCOUNT_DISABLED',
    );
  }
  const oldPassword = asStr(input.oldPassword ?? '');
  const newPassword = asStr(input.newPassword ?? '');
  const problem = passwordProblem(newPassword);
  if (problem) throw new DingzeError(400, problem, 'INVALID_PASSWORD');
  if (newPassword === oldPassword) {
    throw new DingzeError(400, '新密码不能和原密码一样', 'INVALID_PASSWORD');
  }

  // Verify old password & update through Better Auth's native change-password flow.
  const changeReq = new Request(
    `${caller.origin || 'http://localhost'}/api/auth/change-password`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: caller.origin || 'http://localhost',
        ...(requestHeaders.get('cookie')
          ? { cookie: requestHeaders.get('cookie')! }
          : {}),
        ...(requestHeaders.get('authorization')
          ? { authorization: requestHeaders.get('authorization')! }
          : {}),
      },
      body: JSON.stringify({
        currentPassword: oldPassword,
        newPassword,
        revokeOtherSessions: false,
      }),
    },
  );
  const res = await deps.auth.handler(changeReq);
  if (!res.ok) {
    throw new DingzeError(400, '原密码不对', 'INVALID_PASSWORD');
  }

  await patchAccount(deps, userId, { mustChangePassword: false }, userId);
  const now = new Date();
  await deps.db
    .connection()
    .query.insertInto('dz_audit_events')
    .values({
      projectId: null,
      code: null,
      action: 'user.changePassword',
      reason: null,
      fromStatus: null,
      toStatus: null,
      rev: null,
      meta: JSON.stringify({ userId, actorId: userId }),
      spaceName: null,
      createdById: userId,
      updatedById: userId,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  return { ok: true };
}
