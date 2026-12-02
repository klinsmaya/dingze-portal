import { asStr } from './types.js';
import crypto from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';

import {
  INVITE_DEFAULT_AUTO_APPROVE,
  INVITE_DEFAULT_DAYS,
  PROJECT_ROLE_LABELS,
  type ProjectRole,
  normalizeProjectRole,
} from '@dingze/shared';
import {
  type ProjectRow,
  loadEnterpriseScope,
  rolesByUserIds,
} from './access.js';
import { upsertMembers } from './members.js';
import { notify } from './notify.js';
import { audit, insertUser } from './ops.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const USERNAME = /^[A-Za-z0-9_.@-]{3,50}$/;

const hits = new Map<string, number[]>();

export function limit(key: string, max: number, windowMs: number): void {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    throw new DingzeError(429, '操作太频繁，请稍后再试', 'RATE_LIMITED');
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    }
  }
}

export function clearRateLimitsForTests(): void {
  hits.clear();
}

function newCode(): string {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join(
    '',
  );
}

const normCode = (value: unknown) =>
  asStr(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 16);

const inviteRole = (invite: Record<string, unknown>): ProjectRole | null =>
  invite.projectId != null
    ? normalizeProjectRole(asStr(invite.projectRole ?? 'member'))
    : null;

async function usedCount(deps: DingzeDeps, inviteId: number): Promise<number> {
  const rows = await deps.db
    .connection()
    .query.selectFrom('dz_registrations')
    .select('id')
    .where('inviteId', '=', inviteId)
    .where('status', 'in', ['pending', 'approved'])
    .execute();
  return rows.length;
}

async function usableInvite(deps: DingzeDeps, code: string) {
  const conn = deps.db.connection();
  const invite = code
    ? await conn.query
        .selectFrom('dz_invites')
        .selectAll()
        .where('code', '=', code)
        .executeTakeFirst()
    : undefined;
  if (!invite || String(invite.status) !== 'active') {
    throw new DingzeError(404, '邀请码无效，请向发码人确认', 'INVITE_INVALID');
  }
  const ent = await conn.query
    .selectFrom('dz_enterprises')
    .selectAll()
    .where('id', '=', Number(invite.enterpriseId))
    .executeTakeFirst();
  if (!ent || String(ent.status) !== 'active') {
    throw new DingzeError(404, '邀请码无效，请向发码人确认', 'INVITE_INVALID');
  }
  if (
    invite.expiresAt &&
    new Date(asStr(invite.expiresAt)).getTime() < Date.now()
  ) {
    throw new DingzeError(
      410,
      '邀请码已过期，请向发码人要新的',
      'INVITE_EXPIRED',
    );
  }
  const project =
    invite.projectId != null
      ? await conn.query
          .selectFrom('dz_projects')
          .selectAll()
          .where('id', '=', Number(invite.projectId))
          .executeTakeFirst()
      : undefined;
  if (project && String(project.status) === 'archived') {
    throw new DingzeError(
      410,
      '这个邀请码绑定的项目已归档，请向发码人要新的',
      'INVITE_ARCHIVED',
    );
  }
  const orgUnit =
    invite.orgUnitId != null
      ? await conn.query
          .selectFrom('dz_org_units')
          .select(['id', 'name'])
          .where('id', '=', Number(invite.orgUnitId))
          .executeTakeFirst()
      : undefined;
  if (
    (await usedCount(deps, Number(invite.id))) >= Number(invite.maxUses ?? 0)
  ) {
    throw new DingzeError(
      410,
      '这个邀请码的名额已用完，请向发码人要新的',
      'INVITE_EXHAUSTED',
    );
  }
  return {
    invite,
    enterprise: ent as Record<string, unknown>,
    project: project,
    orgUnit: orgUnit,
  };
}

function describe(loaded: Awaited<ReturnType<typeof usableInvite>>) {
  const role = inviteRole(loaded.invite);
  return {
    enterprise: asStr(
      loaded.enterprise.shortName || loaded.enterprise.name || '',
    ),
    project: role && loaded.project ? String(loaded.project.name) : null,
    role: role ? PROJECT_ROLE_LABELS[role] : null,
    dept: loaded.orgUnit ? String(loaded.orgUnit.name) : null,
    autoApprove: Boolean(loaded.invite.autoApprove),
  };
}

async function activateRegistration(
  deps: DingzeDeps,
  caller: DingzeCaller,
  invite: Record<string, unknown>,
  reg: Record<string, unknown>,
  spaceName: string | null,
  plainPassword?: string,
): Promise<string> {
  const reviewerId = caller.userId;
  const auto = !reviewerId;
  const enterpriseId = Number(reg.enterpriseId);
  const orgUnitId = invite.orgUnitId != null ? Number(invite.orgUnitId) : null;
  const conn0 = deps.db.connection();
  const unit = orgUnitId
    ? await conn0.query
        .selectFrom('dz_org_units')
        .select('id')
        .where('id', '=', orgUnitId)
        .where('enterpriseId', '=', enterpriseId)
        .executeTakeFirst()
    : undefined;

  const created = await insertUser(
    deps,
    caller,
    {
      username: String(reg.username),
      nickname: String(reg.nickname),
      email: reg.email ? asStr(reg.email) : undefined,
      phone: reg.phone ? asStr(reg.phone) : undefined,
      systemRole: SYSTEM_ROLES.entMember,
    },
    enterpriseId,
    {
      enterpriseId,
      orgUnitId: unit ? orgUnitId : null,
      selfService: auto,
      ownPassword: true,
      password: plainPassword,
    },
  );
  const userId = created.user.id;
  const actorId = reviewerId ?? userId;

  await deps.db.transaction(async (conn) => {
    // When activated on later approval, apply the pre-hashed Better Auth credential hash.
    if (!plainPassword && reg.passwordHash) {
      await conn.query
        .updateTable('account')
        .set({ password: asStr(reg.passwordHash), updatedAt: new Date() })
        .where('userId', '=', userId)
        .where('providerId', '=', 'credential')
        .execute();
    }
    const now = new Date();
    await conn.query
      .updateTable('dz_registrations')
      .set({
        status: 'approved',
        userId,
        passwordHash: null,
        reviewedById: reviewerId ?? null,
        reviewedAt: now,
        updatedById: actorId,
        updatedAt: now,
      })
      .where('id', '=', Number(reg.id))
      .execute();

    await audit(
      deps,
      caller,
      spaceName,
      auto ? 'registration.auto' : 'registration.approve',
      { registrationId: Number(reg.id), userId, username: reg.username },
      conn,
      actorId,
    );

    const role = inviteRole(invite);
    const project =
      role && invite.projectId != null
        ? await conn.query
            .selectFrom('dz_projects')
            .select(['id', 'status', 'enterpriseId'])
            .where('id', '=', Number(invite.projectId))
            .executeTakeFirst()
        : undefined;
    if (
      role &&
      project &&
      String(project.status) !== 'archived' &&
      Number(project.enterpriseId) === enterpriseId
    ) {
      await upsertMembers(
        deps,
        caller,
        Number(project.id),
        [{ userId, projectRole: role }],
        conn,
        actorId,
      );
    }
  });
  return userId;
}

export async function checkInvite(
  deps: DingzeDeps,
  caller: DingzeCaller,
  params: { code?: unknown },
) {
  limit(`check:${caller.ip ?? 'unknown'}`, 120, 10 * 60_000);
  return describe(await usableInvite(deps, normCode(params.code)));
}

export async function registerWithInvite(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    code?: unknown;
    nickname?: unknown;
    username?: unknown;
    password?: unknown;
    phone?: unknown;
    email?: unknown;
    remark?: unknown;
  },
) {
  limit(`register:${caller.ip ?? 'unknown'}`, 60, 10 * 60_000);
  const code = normCode(input.code);
  limit(`register-code:${code}`, 200, 60 * 60_000);
  const loaded = await usableInvite(deps, code);
  const { invite, enterprise } = loaded;

  const nickname = asStr(input.nickname ?? '')
    .trim()
    .slice(0, 50);
  const username = asStr(input.username ?? '').trim();
  const password = asStr(input.password ?? '');
  const phone =
    asStr(input.phone ?? '')
      .trim()
      .slice(0, 20) || null;
  const email =
    asStr(input.email ?? '')
      .trim()
      .slice(0, 100) || null;
  if (!nickname) throw new DingzeError(400, '请填写姓名', 'INVALID_ARGUMENT');
  if (!USERNAME.test(username)) {
    throw new DingzeError(
      400,
      '登录名只能用字母、数字和 _ . @ -，3～50 位',
      'INVALID_USERNAME',
    );
  }
  if (
    password.length < 8 ||
    password.length > 64 ||
    !/[A-Za-z]/.test(password) ||
    !/\d/.test(password)
  ) {
    throw new DingzeError(
      400,
      '密码至少 8 位，并同时包含字母和数字',
      'INVALID_PASSWORD',
    );
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new DingzeError(400, '邮箱格式不正确', 'INVALID_ARGUMENT');
  }

  const conn = deps.db.connection();
  const [uByName, regByName] = await Promise.all([
    conn.query
      .selectFrom('user')
      .select('id')
      .where('username', '=', username)
      .executeTakeFirst(),
    conn.query
      .selectFrom('dz_registrations')
      .select('id')
      .where('username', '=', username)
      .where('status', '=', 'pending')
      .executeTakeFirst(),
  ]);
  if (uByName || regByName) {
    throw new DingzeError(
      409,
      `登录名 ${username} 已被使用，请换一个`,
      'USERNAME_TAKEN',
    );
  }
  if (email) {
    const [uByEmail, regByEmail] = await Promise.all([
      conn.query
        .selectFrom('user')
        .select('id')
        .where('email', '=', email)
        .executeTakeFirst(),
      conn.query
        .selectFrom('dz_registrations')
        .select('id')
        .where('email', '=', email)
        .where('status', '=', 'pending')
        .executeTakeFirst(),
    ]);
    if (uByEmail || regByEmail) {
      throw new DingzeError(409, '这个邮箱已被使用', 'EMAIL_TAKEN');
    }
  }
  if (phone) {
    const [aByPhone, regByPhone] = await Promise.all([
      conn.query
        .selectFrom('dz_accounts')
        .select('id')
        .where('phone', '=', phone)
        .executeTakeFirst(),
      conn.query
        .selectFrom('dz_registrations')
        .select('id')
        .where('phone', '=', phone)
        .where('status', '=', 'pending')
        .executeTakeFirst(),
    ]);
    if (aByPhone || regByPhone) {
      throw new DingzeError(409, '这个手机号已被使用', 'PHONE_TAKEN');
    }
  }

  const passwordHash = await hashPassword(password);
  const spaceName = enterprise.spaceName ? asStr(enterprise.spaceName) : null;
  const now = new Date();
  const createdReg = await conn.repository('dz_registrations').createOne({
    values: {
      inviteId: Number(invite.id),
      enterpriseId: Number(invite.enterpriseId),
      nickname,
      username,
      phone,
      email,
      passwordHash,
      remark:
        asStr(input.remark ?? '')
          .trim()
          .slice(0, 100) || null,
      status: 'pending',
      spaceName,
      createdAt: now,
      updatedAt: now,
    },
  });
  const reg = createdReg.record as Record<string, unknown>;
  const scope = describe(loaded);

  if (invite.autoApprove) {
    try {
      await activateRegistration(
        deps,
        caller,
        invite,
        reg,
        spaceName,
        password,
      );
    } catch (error) {
      await conn.query
        .deleteFrom('dz_registrations')
        .where('id', '=', Number(reg.id))
        .execute()
        .catch(() => undefined);
      throw error;
    }
    return {
      status: 'approved',
      enterprise: scope.enterprise,
      projectId:
        scope.project && invite.projectId != null
          ? Number(invite.projectId)
          : null,
    };
  }

  const entMembers = await conn.query
    .selectFrom('dz_enterprise_members')
    .select('userId')
    .where('enterpriseId', '=', Number(invite.enterpriseId))
    .execute();
  const uids = [...new Set(entMembers.map((m) => String(m.userId)))];
  const roleMap = await rolesByUserIds(deps, uids, conn);
  const admins = uids.filter((id) =>
    (roleMap.get(id) ?? []).includes(SYSTEM_ROLES.entAdmin),
  );
  const reviewers = admins.length
    ? { userIds: admins, link: '/enterprise/invites' }
    : {
        userIds: uids.filter((id) =>
          (roleMap.get(id) ?? []).some(
            (r) =>
              r === SYSTEM_ROLES.ops ||
              r === SYSTEM_ROLES.consultAdmin ||
              r === 'root',
          ),
        ),
        link: `/ops/enterprises/${Number(invite.enterpriseId)}?tab=invites`,
      };
  await notify(deps, caller, {
    projectId: invite.projectId != null ? Number(invite.projectId) : null,
    spaceName,
    userIds: reviewers.userIds,
    kind: 'registration',
    title: `${nickname} 凭邀请码申请加入，待审核`,
    content: [
      `登录名 ${username}`,
      scope.project && `项目 ${scope.project}`,
      scope.role,
      scope.dept,
      reg.remark ? `自述：${asStr(reg.remark)}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    link: reviewers.link,
  });
  return { status: 'pending', enterprise: scope.enterprise, projectId: null };
}

export async function registrationStatus(
  deps: DingzeDeps,
  caller: DingzeCaller,
  params: { account?: unknown },
): Promise<{ status: 'none' | 'pending' | 'rejected' }> {
  limit(`status:${caller.ip ?? 'unknown'}`, 120, 10 * 60_000);
  const account = asStr(params.account ?? '').trim();
  if (!account) return { status: 'none' };
  const conn = deps.db.connection();
  const existingUser = await conn.query
    .selectFrom('user')
    .select('id')
    .where((eb) =>
      eb.or([eb('username', '=', account), eb('email', '=', account)]),
    )
    .executeTakeFirst();
  if (existingUser) return { status: 'none' };
  const reg = await conn.query
    .selectFrom('dz_registrations')
    .select('status')
    .where((eb) =>
      eb.or([eb('username', '=', account), eb('email', '=', account)]),
    )
    .orderBy('createdAt', 'desc')
    .executeTakeFirst();
  if (!reg || String(reg.status) === 'approved') return { status: 'none' };
  return { status: String(reg.status) as 'pending' | 'rejected' };
}

export async function listInvites(
  deps: DingzeDeps,
  caller: DingzeCaller,
  enterpriseId: unknown,
) {
  const scope = await loadEnterpriseScope(deps, caller, enterpriseId, true);
  const id = scope.enterpriseId;
  const conn = deps.db.connection();
  const [invites, registrations, projects, units] = await Promise.all([
    conn.query
      .selectFrom('dz_invites')
      .selectAll()
      .where('enterpriseId', '=', id)
      .orderBy('createdAt', 'desc')
      .execute(),
    conn.query
      .selectFrom('dz_registrations')
      .selectAll()
      .where('enterpriseId', '=', id)
      .orderBy('createdAt', 'desc')
      .limit(200)
      .execute(),
    conn.query
      .selectFrom('dz_projects')
      .select(['id', 'name', 'status'])
      .where('enterpriseId', '=', id)
      .execute(),
    conn.query
      .selectFrom('dz_org_units')
      .select(['id', 'name'])
      .where('enterpriseId', '=', id)
      .execute(),
  ]);
  const projById = new Map(projects.map((p) => [Number(p.id), p]));
  const unitById = new Map(units.map((u) => [Number(u.id), u]));
  const users = await usersByIds(
    deps,
    [
      ...invites.map((i) => (i.createdById ? asStr(i.createdById) : null)),
      ...registrations.map((r) =>
        r.reviewedById ? asStr(r.reviewedById) : null,
      ),
    ],
    conn,
  );
  return {
    invites: invites.map((i) => {
      const rec = i as Record<string, unknown>;
      const proj =
        i.projectId != null ? projById.get(Number(i.projectId)) : undefined;
      const unit =
        i.orgUnitId != null ? unitById.get(Number(i.orgUnitId)) : undefined;
      return {
        id: Number(i.id),
        code: String(i.code),
        projectId: i.projectId != null ? Number(i.projectId) : null,
        projectName: proj ? String(proj.name) : null,
        projectRole: inviteRole(rec),
        projectArchived: proj ? String(proj.status) === 'archived' : false,
        orgUnitId: i.orgUnitId != null ? Number(i.orgUnitId) : null,
        orgUnitName: unit ? String(unit.name) : null,
        maxUses: Number(i.maxUses ?? 20),
        used: registrations.filter(
          (r) =>
            Number(r.inviteId) === Number(i.id) &&
            String(r.status) !== 'rejected',
        ).length,
        expiresAt: toIso(i.expiresAt),
        status: String(i.status),
        note: i.note ? asStr(i.note) : null,
        autoApprove: Boolean(i.autoApprove),
        createdBy:
          userDisplayName(users, i.createdById ? asStr(i.createdById) : null) ||
          null,
        createdAt: toIso(i.createdAt) ?? '',
      };
    }),
    registrations: registrations.map((r) => ({
      id: Number(r.id),
      inviteId: Number(r.inviteId),
      nickname: String(r.nickname),
      username: String(r.username),
      phone: r.phone ? asStr(r.phone) : null,
      email: r.email ? asStr(r.email) : null,
      remark: r.remark ? asStr(r.remark) : null,
      status: String(r.status),
      reason: r.reason ? asStr(r.reason) : null,
      reviewedBy:
        userDisplayName(users, r.reviewedById ? asStr(r.reviewedById) : null) ||
        null,
      reviewedAt: toIso(r.reviewedAt),
      createdAt: toIso(r.createdAt) ?? '',
    })),
  };
}

export async function saveInvite(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    enterpriseId: number;
    id?: number;
    projectId?: number | null;
    orgUnitId?: number | null;
    maxUses?: number;
    expiresAt?: string | null;
    status?: string;
    note?: string;
    autoApprove?: boolean;
  },
) {
  const scope = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    true,
  );
  const enterpriseId = scope.enterpriseId;
  const actorId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const existing = input.id
    ? await conn.query
        .selectFrom('dz_invites')
        .selectAll()
        .where('id', '=', Number(input.id))
        .executeTakeFirst()
    : undefined;
  if (
    input.id &&
    (!existing || Number(existing.enterpriseId) !== enterpriseId)
  ) {
    throw new DingzeError(404, '邀请码不存在', 'NOT_FOUND');
  }
  const status = input.status === 'disabled' ? 'disabled' : 'active';

  let projectId: number | null = null;
  if (input.projectId) {
    const project = await conn.query
      .selectFrom('dz_projects')
      .select(['id', 'enterpriseId', 'status'])
      .where('id', '=', Number(input.projectId))
      .executeTakeFirst();
    if (!project || Number(project.enterpriseId) !== enterpriseId) {
      throw new DingzeError(400, '项目不属于这家企业', 'INVALID_ARGUMENT');
    }
    if (String(project.status) === 'archived' && status === 'active') {
      throw new DingzeError(
        400,
        '项目已归档，不能用它的邀请码；先恢复项目',
        'PROJECT_ARCHIVED',
      );
    }
    projectId = Number(project.id);
  }
  let orgUnitId: number | null = null;
  if (input.orgUnitId) {
    const unit = await conn.query
      .selectFrom('dz_org_units')
      .select(['id', 'enterpriseId'])
      .where('id', '=', Number(input.orgUnitId))
      .executeTakeFirst();
    if (!unit || Number(unit.enterpriseId) !== enterpriseId) {
      throw new DingzeError(400, '部门不属于这家企业', 'INVALID_ARGUMENT');
    }
    orgUnitId = Number(unit.id);
  }
  const maxUses = Math.min(
    Math.max(Math.round(Number(input.maxUses) || 20), 1),
    500,
  );
  const expiresAt =
    input.expiresAt === undefined
      ? existing
        ? existing.expiresAt
          ? new Date(asStr(existing.expiresAt))
          : null
        : new Date(Date.now() + INVITE_DEFAULT_DAYS * 86400_000)
      : input.expiresAt
        ? new Date(input.expiresAt)
        : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) {
    throw new DingzeError(400, '有效期格式不正确', 'INVALID_ARGUMENT');
  }
  const now = new Date();
  const values = {
    projectId,
    projectRole: projectId ? 'member' : null,
    orgUnitId,
    maxUses,
    expiresAt,
    status,
    note:
      String(input.note ?? '')
        .trim()
        .slice(0, 100) || null,
    autoApprove:
      input.autoApprove === undefined
        ? existing
          ? Boolean(existing.autoApprove)
          : INVITE_DEFAULT_AUTO_APPROVE
        : input.autoApprove === true,
  };

  if (existing) {
    await conn.query
      .updateTable('dz_invites')
      .set({ ...values, updatedById: actorId, updatedAt: now })
      .where('id', '=', Number(existing.id))
      .execute();
    await audit(deps, caller, scope.spaceName, 'invite.update', {
      inviteId: Number(existing.id),
      status: values.status,
    });
    return { ...existing, ...values };
  }

  let code = newCode();
  while (
    await conn.query
      .selectFrom('dz_invites')
      .select('id')
      .where('code', '=', code)
      .executeTakeFirst()
  ) {
    code = newCode();
  }
  const created = await conn.repository('dz_invites').createOne({
    values: {
      ...values,
      code,
      enterpriseId,
      spaceName: scope.spaceName,
      createdById: actorId,
      updatedById: actorId,
      createdAt: now,
      updatedAt: now,
    },
  });
  await audit(deps, caller, scope.spaceName, 'invite.create', {
    inviteId: Number(created.record.id),
    projectId,
    maxUses,
    autoApprove: values.autoApprove,
  });
  return created.record;
}

export async function reviewRegistration(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: {
    enterpriseId: number;
    id: number;
    approve: boolean;
    reason?: string;
  },
) {
  const scope = await loadEnterpriseScope(
    deps,
    caller,
    input.enterpriseId,
    true,
  );
  const conn = deps.db.connection();
  const reg = await conn.query
    .selectFrom('dz_registrations')
    .selectAll()
    .where('id', '=', Number(input.id))
    .executeTakeFirst();
  if (!reg || Number(reg.enterpriseId) !== scope.enterpriseId) {
    throw new DingzeError(404, '申请不存在', 'NOT_FOUND');
  }
  if (String(reg.status) !== 'pending') {
    throw new DingzeError(409, '这条申请已经审核过了', 'CONFLICT');
  }
  const actorId = requireCallerUserId(caller);
  const now = new Date();
  if (!input.approve) {
    const reason = String(input.reason ?? '')
      .trim()
      .slice(0, 200);
    if (!reason) {
      throw new DingzeError(400, '请写明不通过的原因', 'REASON_REQUIRED');
    }
    await conn.query
      .updateTable('dz_registrations')
      .set({
        status: 'rejected',
        reason,
        passwordHash: null,
        reviewedById: actorId,
        reviewedAt: now,
        updatedById: actorId,
        updatedAt: now,
      })
      .where('id', '=', Number(reg.id))
      .execute();
    await audit(deps, caller, scope.spaceName, 'registration.reject', {
      registrationId: Number(reg.id),
      username: reg.username,
      reason,
    });
    return { status: 'rejected' };
  }

  const invite = await conn.query
    .selectFrom('dz_invites')
    .selectAll()
    .where('id', '=', Number(reg.inviteId))
    .executeTakeFirst();
  const userId = await activateRegistration(
    deps,
    caller,
    invite ?? {},
    reg,
    scope.spaceName,
  );
  return { status: 'approved', userId };
}

export async function ensureTeamInvite(
  deps: DingzeDeps,
  caller: DingzeCaller,
  project: ProjectRow,
  opts: { maxUses?: number; days?: number } = {},
) {
  const conn = deps.db.connection();
  const existing = await conn.query
    .selectFrom('dz_invites')
    .selectAll()
    .where('projectId', '=', project.id)
    .where('status', '=', 'active')
    .where('autoApprove', '=', true)
    .where('projectRole', '=', 'member')
    .where('orgUnitId', 'is', null)
    .orderBy('createdAt', 'desc')
    .executeTakeFirst();
  if (
    existing &&
    (!existing.expiresAt ||
      new Date(asStr(existing.expiresAt)).getTime() > Date.now())
  ) {
    const used = await usedCount(deps, Number(existing.id));
    if (used < Number(existing.maxUses ?? 0)) {
      return { invite: existing as Record<string, unknown>, created: false };
    }
  }
  const actorId = requireCallerUserId(caller);
  let code = newCode();
  while (
    await conn.query
      .selectFrom('dz_invites')
      .select('id')
      .where('code', '=', code)
      .executeTakeFirst()
  ) {
    code = newCode();
  }
  const now = new Date();
  const maxUses = Math.min(Math.max(Number(opts.maxUses) || 20, 1), 500);
  const created = await conn.repository('dz_invites').createOne({
    values: {
      code,
      enterpriseId: project.enterpriseId,
      projectId: project.id,
      projectRole: 'member',
      orgUnitId: null,
      maxUses,
      expiresAt: new Date(
        Date.now() + (opts.days ?? INVITE_DEFAULT_DAYS) * 86400_000,
      ),
      status: 'active',
      autoApprove: true,
      note: '团队码',
      spaceName: project.spaceName,
      createdById: actorId,
      updatedById: actorId,
      createdAt: now,
      updatedAt: now,
    },
  });
  await audit(deps, caller, project.spaceName, 'invite.create', {
    inviteId: Number(created.record.id),
    projectId: project.id,
    projectRole: 'member',
    maxUses,
    autoApprove: true,
    team: true,
  });
  return {
    invite: created.record as Record<string, unknown>,
    created: true,
  };
}
