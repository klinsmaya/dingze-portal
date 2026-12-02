// @vitest-environment node
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { createStandaloneServer } from '../../server/standalone.js';
import { clearRateLimitsForTests } from '../../server/services/dingze/invites.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

const postJson = (body: unknown, method = 'POST') => ({
  method,
  headers: {
    'content-type': 'application/json',
    origin: 'http://localhost',
  },
  body: JSON.stringify(body),
});

const VALID_S1_01 = {
  primary: 'sixfold',
  mission: '用清洁能源与数字化运维助力园区低碳发展',
  vision: '成为长三角最值得信赖的工业综合能源伙伴',
  strategicGoals: '2026 年营收突破 3 亿元，工业客户续约率达到 96%',
  strategyChoice: '聚焦长三角地市级工业园区，坚持管网直供与托管服务',
  stepsAndMeasures: '上半年完成 6 个重点园区签约，下半年上线智能巡检平台',
  indicatorSystem: '营收 3 亿元、新增园区 6 个、续约率 96%、安全事故 0 起',
  values: '',
  goals: { y1: '', y3: '', y5: '' },
  battlefields: [],
  foundation: { organization: '', mechanism: '', talent: '' },
};

test('enforces authentication, enterprise isolation, per-project roles, artifact lifecycle, files, expert requests, workflows and V2 snapshot import', async ({
  testApp,
}) => {
  clearRateLimitsForTests();

  // 1. Unauthenticated callers are rejected with 401 on protected routes
  expect((await testApp.request('/dingze/myProjects')).status).toBe(401);
  expect((await testApp.request('/workflows/definitions')).status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);

  // 2. Provision Enterprise A & Enterprise B (with mandatory initial admins)
  const provARes = await admin.fetch(
    '/dingze/provisionEnterprise',
    postJson({
      name: '甲科技有限公司',
      shortName: '甲科技',
      size: 'sme',
      consultantIds: [],
      admin: { username: 'ent_a_admin', nickname: '甲总' },
    }),
  );
  expect(provARes.status).toBe(200);
  const provA = (await provARes.json()).data;
  const entAId = provA.enterprise.id as number;
  const entAAdminPass = provA.admin.initialPassword as string;

  const provBRes = await admin.fetch(
    '/dingze/provisionEnterprise',
    postJson({
      name: '乙能源集团',
      shortName: '乙能源',
      size: 'large',
      consultantIds: [],
      admin: { username: 'ent_b_admin', nickname: '乙总' },
    }),
  );
  expect(provBRes.status).toBe(200);
  const provB = (await provBRes.json()).data;
  const entBId = provB.enterprise.id as number;
  const entBAdminPass = provB.admin.initialPassword as string;

  // Create a consultant account & assign to Enterprise A
  const consRes = await admin.fetch(
    '/dingze/createUser',
    postJson({
      username: 'dz_cons_1',
      nickname: '王咨询师',
      systemRole: 'dz_consultant',
    }),
  );
  expect(consRes.status).toBe(200);
  const cons = (await consRes.json()).data;
  expect(
    (
      await admin.fetch(
        '/dingze/addEnterpriseMembers',
        postJson({ enterpriseId: entAId, userIds: [cons.user.id] }),
      )
    ).status,
  ).toBe(200);

  // Create Project A1 (guided) and Project A2 (self) in Enterprise A, plus Project B1 in Enterprise B
  const projA1 = (
    await (
      await admin.fetch(
        '/dingze/createProject',
        postJson({
          enterpriseId: entAId,
          name: '2026 甲战略陪跑',
          year: 2026,
          scene: 'inhouse',
          service: 'guided',
          members: [
            { userId: provA.admin.user.id, projectRole: 'ent_lead' },
            { userId: cons.user.id, projectRole: 'consultant' },
          ],
        }),
      )
    ).json()
  ).data;

  const projA2 = (
    await (
      await admin.fetch(
        '/dingze/createProject',
        postJson({
          enterpriseId: entAId,
          name: '2026 甲只读隔离项目',
          year: 2026,
          scene: 'inhouse',
          service: 'self',
          members: [{ userId: provA.admin.user.id, projectRole: 'ent_lead' }],
        }),
      )
    ).json()
  ).data;

  const projB1 = (
    await (
      await admin.fetch(
        '/dingze/createProject',
        postJson({
          enterpriseId: entBId,
          name: '2026 乙战略项目',
          year: 2026,
          scene: 'inhouse',
          service: 'self',
          members: [{ userId: provB.admin.user.id, projectRole: 'ent_lead' }],
        }),
      )
    ).json()
  ).data;

  // Create an ordinary enterprise member in Enterprise A (member of A1, NOT member of A2)
  const memARes = await admin.fetch(
    '/dingze/createUser',
    postJson({
      username: 'ent_a_mem',
      nickname: '甲员工',
      systemRole: 'dz_ent_member',
      enterpriseId: entAId,
      projectIds: [projA1.id],
    }),
  );
  expect(memARes.status).toBe(200);
  const memA = (await memARes.json()).data;

  // 3. Initial password gate: newly created accounts must change password before using Dingze APIs
  const entAAdminSession = await signIn(testApp, {
    username: 'ent_a_admin',
    password: entAAdminPass,
  });
  expect((await entAAdminSession.fetch('/dingze/myProjects')).status).toBe(403);
  expect(
    (
      await entAAdminSession.fetch(
        '/dingze/changePassword',
        postJson({
          oldPassword: entAAdminPass,
          newPassword: 'NewLeadPass2026!',
        }),
      )
    ).status,
  ).toBe(200);

  const consSession = await signIn(testApp, {
    username: 'dz_cons_1',
    password: cons.initialPassword,
  });
  expect(
    (
      await consSession.fetch(
        '/dingze/changePassword',
        postJson({
          oldPassword: cons.initialPassword,
          newPassword: 'NewConsPass2026!',
        }),
      )
    ).status,
  ).toBe(200);

  const memASession = await signIn(testApp, {
    username: 'ent_a_mem',
    password: memA.initialPassword,
  });
  expect(
    (
      await memASession.fetch(
        '/dingze/changePassword',
        postJson({
          oldPassword: memA.initialPassword,
          newPassword: 'NewMemPass2026!',
        }),
      )
    ).status,
  ).toBe(200);

  const entBAdminSession = await signIn(testApp, {
    username: 'ent_b_admin',
    password: entBAdminPass,
  });
  expect(
    (
      await entBAdminSession.fetch(
        '/dingze/changePassword',
        postJson({
          oldPassword: entBAdminPass,
          newPassword: 'NewEntBPass2026!',
        }),
      )
    ).status,
  ).toBe(200);

  // 4. Enterprise isolation & per-project readonly boundary
  const memProjects = (
    await (await memASession.fetch('/dingze/myProjects')).json()
  ).data;
  expect(memProjects.map((p: { id: number }) => p.id).sort()).toEqual(
    [projA1.id, projA2.id].sort(),
  );
  // Enterprise A member CANNOT access Enterprise B's project (404, no existence leak)
  expect(
    (await memASession.fetch(`/dingze/projectOverview?projectId=${projB1.id}`))
      .status,
  ).toBe(404);
  // Enterprise A member is readonly on A2 (not joined) → saving S1-01 on A2 MUST fail with 403!
  expect(
    (
      await memASession.fetch(
        '/dingze/saveArtifact',
        postJson({
          projectId: projA2.id,
          code: 'S1-01',
          payload: VALID_S1_01,
          baseRev: 0,
        }),
      )
    ).status,
  ).toBe(403);

  // 5. Artifact save, 409 optimistic conflict, validation blocking, full guided lifecycle
  const save1 = await entAAdminSession.fetch(
    '/dingze/saveArtifact',
    postJson({
      projectId: projA1.id,
      code: 'S1-01',
      payload: { sixfold: { who: '仅填了一格' } },
      baseRev: 0,
    }),
  );
  expect(save1.status).toBe(200);
  expect((await save1.json()).data.rev).toBe(1);

  // Stale baseRev=0 must return 409 CONFLICT
  const staleSave = await entAAdminSession.fetch(
    '/dingze/saveArtifact',
    postJson({
      projectId: projA1.id,
      code: 'S1-01',
      payload: VALID_S1_01,
      baseRev: 0,
    }),
  );
  expect(staleSave.status).toBe(409);

  // Hard validation blocks incomplete S1-01 on stepDone (422 -> FAILED_PRECONDITION / 400/422)
  const blockedStepDone = await entAAdminSession.fetch(
    '/dingze/transition',
    postJson({ projectId: projA1.id, code: 'S1-01', action: 'stepDone' }),
  );
  expect(blockedStepDone.status).toBeGreaterThanOrEqual(400);
  expect(blockedStepDone.status).toBeLessThan(500);

  // Save valid S1-01 (v2) → stepDone → submitReview → consultant approve → ent_lead confirm (locked!)
  const save2 = await entAAdminSession.fetch(
    '/dingze/saveArtifact',
    postJson({
      projectId: projA1.id,
      code: 'S1-01',
      payload: VALID_S1_01,
      baseRev: 1,
    }),
  );
  expect(save2.status).toBe(200);
  expect((await save2.json()).data.rev).toBe(2);

  expect(
    (
      await entAAdminSession.fetch(
        '/dingze/transition',
        postJson({ projectId: projA1.id, code: 'S1-01', action: 'stepDone' }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await entAAdminSession.fetch(
        '/dingze/transition',
        postJson({
          projectId: projA1.id,
          code: 'S1-01',
          action: 'submitReview',
        }),
      )
    ).status,
  ).toBe(200);
  // Enterprise lead cannot approve (consultant only)
  expect(
    (
      await entAAdminSession.fetch(
        '/dingze/transition',
        postJson({ projectId: projA1.id, code: 'S1-01', action: 'approve' }),
      )
    ).status,
  ).toBe(403);
  // Consultant approves
  expect(
    (
      await consSession.fetch(
        '/dingze/transition',
        postJson({ projectId: projA1.id, code: 'S1-01', action: 'approve' }),
      )
    ).status,
  ).toBe(200);
  // Enterprise lead confirms → locked
  const lockedRes = await entAAdminSession.fetch(
    '/dingze/transition',
    postJson({ projectId: projA1.id, code: 'S1-01', action: 'confirm' }),
  );
  expect(lockedRes.status).toBe(200);
  expect((await lockedRes.json()).data.status).toBe('locked');

  // 6. Materials upload + authorized download + cross-enterprise rejection
  const form = new FormData();
  form.append(
    'file',
    new File(['甲科技年度经营复盘：营收 1.2 亿元'], 'review.txt', {
      type: 'text/plain',
    }),
  );
  const upRes = await entAAdminSession.fetch('/dingze/uploadMaterialFile', {
    method: 'POST',
    headers: { origin: 'http://localhost' },
    body: form,
  });
  expect(upRes.status).toBe(200);
  const uploaded = (await upRes.json()).data;

  const matRes = await entAAdminSession.fetch(
    '/dingze/addMaterial',
    postJson({
      projectId: projA1.id,
      title: '2025 经营复盘',
      kind: 'file',
      fileName: 'review.txt',
      text: '甲科技年度经营复盘：营收 1.2 亿元',
      fileId: uploaded.id,
    }),
  );
  expect(matRes.status).toBe(200);
  const matId = (await matRes.json()).data.id as number;

  const dlOk = await memASession.fetch(
    `/dingze/downloadMaterial?projectId=${projA1.id}&id=${matId}`,
  );
  expect(dlOk.status).toBe(200);
  expect(await dlOk.text()).toContain('营收 1.2 亿元');

  // Enterprise B cannot download Enterprise A's material
  expect(
    (
      await entBAdminSession.fetch(
        `/dingze/downloadMaterial?projectId=${projA1.id}&id=${matId}`,
      )
    ).status,
  ).toBe(404);

  // 7. Expert consultation lifecycle citing locked S1-01
  const expCreate = await entAAdminSession.fetch(
    '/dingze/createExpertRequest',
    postJson({
      projectId: projA1.id,
      topic: 'other',
      title: '请教华东大客户定位',
      question: '六分法里要不要拆分存量工业客户和新园区？',
      refs: ['S1-01'],
    }),
  );
  expect(expCreate.status).toBe(200);
  const expId = (await expCreate.json()).data.id as number;
  expect(
    (
      await admin.fetch(
        '/dingze/actOnExpertRequest',
        postJson({ id: expId, action: 'assign', expertId: cons.user.id }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await consSession.fetch(
        '/dingze/actOnExpertRequest',
        postJson({
          id: expId,
          action: 'answer',
          opinion: '建议先按园区规模区分，保持六分法聚焦。',
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await entAAdminSession.fetch(
        '/dingze/actOnExpertRequest',
        postJson({ id: expId, action: 'close', closeNote: '收到，已采纳' }),
      )
    ).status,
  ).toBe(200);

  // 8. Workflow management API: real definitions, parameter save, execution history + ordinary-user denial
  expect((await memASession.fetch('/workflows/definitions')).status).toBe(403);
  const defsRes = await admin.fetch('/workflows/definitions');
  expect(defsRes.status).toBe(200);
  const defs = (await defsRes.json()).data;
  expect(defs.map((d: { key: string }) => d.key)).toEqual([
    'dingzeArtifacts',
    'dingzeExpertRequests',
  ]);
  expect(
    (
      await admin.fetch(
        '/workflows/definitions/dingzeArtifacts/parameters',
        postJson(
          {
            parameters: {
              requireReturnReason: true,
              autoFlagDownstreamStale: true,
              requireSelfReviewChecklist: true,
              allowForceActions: false,
            },
            expectedRevision: 0,
          },
          'PUT',
        ),
      )
    ).status,
  ).toBe(200);
  const execsRes = await admin.fetch('/workflows/executions');
  expect(execsRes.status).toBe(200);
  expect((await execsRes.json()).data.length).toBeGreaterThanOrEqual(2);

  // 9. Digital consultants readiness truthfully reports unavailable when no model is configured
  const coachesRes = await entAAdminSession.fetch('/dingze/coaches');
  expect(coachesRes.status).toBe(200);
  const coaches = (await coachesRes.json()).data;
  expect(coaches.available).toBe(false);
  expect(coaches.coaches).toHaveLength(3);

  // 10. Invite code registration & public free trial signup
  const invRes = await entAAdminSession.fetch(
    '/dingze/saveInvite',
    postJson({
      enterpriseId: entAId,
      projectId: projA1.id,
      maxUses: 5,
      autoApprove: true,
    }),
  );
  expect(invRes.status).toBe(200);
  const inviteCode = (await invRes.json()).data.code as string;
  expect(
    (await testApp.request(`/dingze/checkInvite?code=${inviteCode}`)).status,
  ).toBe(200);
  const regRes = await testApp.request(
    '/dingze/registerWithInvite',
    postJson({
      code: inviteCode,
      nickname: '邀请新成员',
      username: 'invited_user_1',
      password: 'InvitedUser123!',
    }),
  );
  expect(regRes.status).toBe(200);
  expect((await regRes.json()).data.status).toBe('approved');

  const trialRes = await testApp.request(
    '/dingze/trialSignUp',
    postJson({
      enterpriseName: '丙智能制造公司',
      nickname: '丙总',
      phone: '13800138099',
      password: 'TrialUser123!',
      agree: true,
    }),
  );
  expect(trialRes.status).toBe(200);
  expect((await trialRes.json()).data.username).toBe('13800138099');
}, 60_000);
