import { asStr } from './types.js';
import { addUsersToEnterprise, staffUserIds } from './access.js';
import { patchAccount } from './accounts.js';
import { limit } from './invites.js';
import { notify } from './notify.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  generateSpaceName,
  syntheticEmailForUsername,
} from './types.js';

const PHONE = /^1\d{10}$/;

export interface TrialInput {
  enterpriseName?: unknown;
  nickname?: unknown;
  phone?: unknown;
  password?: unknown;
  agree?: unknown;
  website?: unknown;
}

export function checkTrialInput(input: TrialInput) {
  if (input.website) {
    throw new DingzeError(400, '提交内容不正确', 'INVALID_ARGUMENT');
  }
  const enterpriseName = asStr(input.enterpriseName ?? '').trim();
  const nickname = asStr(input.nickname ?? '').trim();
  const phone = asStr(input.phone ?? '').trim();
  const password = asStr(input.password ?? '');
  if (enterpriseName.length < 2 || enterpriseName.length > 60) {
    throw new DingzeError(
      400,
      '请填写企业名称（2～60 个字）',
      'INVALID_ARGUMENT',
    );
  }
  if (!nickname || nickname.length > 50) {
    throw new DingzeError(400, '请填写你的姓名', 'INVALID_ARGUMENT');
  }
  if (!PHONE.test(phone)) {
    throw new DingzeError(400, '请填写 11 位手机号', 'INVALID_ARGUMENT');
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
  if (input.agree !== true) {
    throw new DingzeError(400, '请先勾选同意试用说明', 'INVALID_ARGUMENT');
  }
  return { enterpriseName, nickname, phone, password };
}

export async function trialSignUp(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: TrialInput,
) {
  limit(`trial:${caller.ip ?? 'unknown'}`, 5, 60 * 60_000);
  const { enterpriseName, nickname, phone, password } = checkTrialInput(input);
  limit('trial:all', 200, 24 * 60 * 60_000);

  const conn0 = deps.db.connection();
  const [existingUser, existingPhone] = await Promise.all([
    conn0.query
      .selectFrom('user')
      .select('id')
      .where('username', '=', phone)
      .executeTakeFirst(),
    conn0.query
      .selectFrom('dz_accounts')
      .select('id')
      .where('phone', '=', phone)
      .executeTakeFirst(),
  ]);
  if (existingUser || existingPhone) {
    throw new DingzeError(
      409,
      '这个手机号已经注册过，请直接登录',
      'PHONE_TAKEN',
    );
  }

  const staffIds = await staffUserIds(deps, conn0);
  const spaceName = generateSpaceName();
  const shortName = enterpriseName.slice(0, 20);
  const year = new Date().getFullYear();

  const user = await deps.users.create({
    name: nickname,
    username: phone,
    email: syntheticEmailForUsername(phone),
    password,
    roleScopes: { app: [SYSTEM_ROLES.entAdmin] },
  });
  const userId = user.id;

  const created = await deps.db.transaction(async (conn) => {
    const now = new Date();
    const ent = await conn.repository('dz_enterprises').createOne({
      values: {
        name: enterpriseName,
        shortName,
        size: 'sme',
        status: 'active',
        selfProjectOff: false,
        allowSelfProject: false,
        trial: true,
        spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const enterpriseId = Number(ent.record.id);
    await addUsersToEnterprise(
      deps,
      enterpriseId,
      [userId, ...staffIds],
      userId,
      conn,
    );
    const proj = await conn.repository('dz_projects').createOne({
      values: {
        enterpriseId,
        name: `${year} 年度战略落地`,
        year,
        scene: 'inhouse',
        service: 'self',
        primaryExpression: 'sixfold',
        keyProjectLevel: 2,
        scheduleScale: 'month',
        status: 'active',
        spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const projectId = Number(proj.record.id);
    await conn.query
      .insertInto('dz_project_members')
      .values({
        projectId,
        userId,
        projectRole: 'ent_lead',
        orgUnitId: null,
        spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await patchAccount(
      deps,
      userId,
      { enterpriseId, phone, mustChangePassword: false },
      userId,
      conn,
    );
    await conn.query
      .insertInto('dz_audit_events')
      .values({
        projectId,
        code: null,
        action: 'trial.signup',
        reason: null,
        fromStatus: null,
        toStatus: null,
        rev: null,
        meta: JSON.stringify({
          enterpriseId,
          projectId,
          userId,
          actorId: userId,
        }),
        spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    return { enterpriseId, projectId };
  });

  await notify(deps, caller, {
    projectId: created.projectId,
    spaceName,
    userIds: staffIds,
    kind: 'registration',
    title: `新试用企业：${enterpriseName}`,
    content: `${nickname} · ${phone.slice(0, 3)}****${phone.slice(-4)} 自助注册试用，已开好自助项目`,
    link: `/ops/enterprises/${created.enterpriseId}`,
  }).catch(() => undefined);

  return { username: phone, projectId: created.projectId };
}
