// @vitest-environment node
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { describe, expect, it } from 'vitest';

import {
  dropProjects,
  initialPassword,
  remapFiles,
  remapUserIds,
  type Snapshot,
} from '../../server/services/dingze/snapshot.js';
import { createStandaloneServer } from '../../server/standalone.js';

describe('snapshot pure helpers (V2 → V3 migration)', () => {
  it('drops excluded projects and their owned rows', () => {
    const tables: Snapshot['tables'] = {
      dz_projects: [
        { id: 1, name: '保留' },
        { id: 2, name: '排除' },
      ],
      dz_artifacts: [
        { id: 10, projectId: 1 },
        { id: 20, projectId: 2 },
      ],
      dz_artifact_versions: [
        { id: 100, artifactId: 10, projectId: 1 },
        { id: 200, artifactId: 20, projectId: 2 },
      ],
    };
    const next = dropProjects(tables, [2]);
    expect(next.dz_projects.map((p) => p.id)).toEqual([1]);
    expect(next.dz_artifacts.map((a) => a.id)).toEqual([10]);
    expect(next.dz_artifact_versions.map((v) => v.id)).toEqual([100]);
  });

  it('remaps V2 numeric user IDs to V3 Better Auth string IDs with fallback', () => {
    const map = new Map<string, string>([['7', 'ba_user_7']]);
    const tables: Snapshot['tables'] = {
      dz_project_members: [
        { id: 1, userId: 7, createdById: 99 },
        { id: 2, userId: 42, createdById: null },
      ],
    };
    const next = remapUserIds(tables, map, 'ba_root');
    expect(next.dz_project_members).toEqual([
      { id: 1, userId: 'ba_user_7', createdById: 'ba_root' },
      { id: 2, userId: 'ba_root', createdById: null },
    ]);
  });

  it('remaps file IDs and generates compliant initial passwords', () => {
    const next = remapFiles(
      {
        dz_materials: [
          { id: 1, fileId: 12 },
          { id: 2, fileId: null },
        ],
      },
      { '12': 'uuid-file-12' },
    );
    expect(next.dz_materials).toEqual([
      { id: 1, fileId: 'uuid-file-12' },
      { id: 2, fileId: null },
    ]);
    const pw = initialPassword();
    expect(pw.length).toBeGreaterThanOrEqual(12);
    expect(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /\d/.test(pw)).toBe(true);
  });
});

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

test('imports a V2 exportSnapshot JSON into a clean V3 database with numeric→string user ID mapping and native enterprise isolation', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const v2Snapshot: Snapshot = {
    info: {
      from: 'ziqu-v2.example.cn',
      at: '2026-11-30T00:00:00Z',
      version: '0.41.0',
    },
    spaces: [{ name: 'dz-legacy01', title: '老客户燃气' }],
    users: [
      {
        id: 101,
        username: 'v2_lead',
        nickname: '老客户负责人',
        email: 'v2lead@example.test',
        phone: '13900139001',
        roles: ['dz_ent_admin'],
        spaces: ['dz-legacy01'],
      },
    ],
    tables: {
      dz_enterprises: [
        {
          id: 1,
          name: '老客户燃气有限公司',
          shortName: '老客户燃气',
          size: 'sme',
          status: 'active',
          selfProjectOff: false,
          allowSelfProject: false,
          trial: false,
          spaceName: 'dz-legacy01',
          createdById: 101,
          updatedById: 101,
        },
      ],
      dz_projects: [
        {
          id: 1,
          enterpriseId: 1,
          name: '2026 年度战略落地',
          year: 2026,
          scene: 'inhouse',
          service: 'self',
          primaryExpression: 'sixfold',
          keyProjectLevel: 2,
          scheduleScale: 'month',
          status: 'active',
          spaceName: 'dz-legacy01',
          createdById: 101,
          updatedById: 101,
        },
      ],
      dz_project_members: [
        {
          id: 1,
          projectId: 1,
          userId: 101,
          projectRole: 'ent_lead',
          orgUnitId: null,
          spaceName: 'dz-legacy01',
          createdById: 101,
          updatedById: 101,
        },
      ],
    },
    files: [],
  };

  // Dry run validates without mutating
  const dryRes = await admin.fetch('/dingze/importSnapshot', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost',
    },
    body: JSON.stringify({ snapshot: v2Snapshot, dryRun: true }),
  });
  expect(dryRes.status).toBe(200);
  expect((await dryRes.json()).data.dryRun).toBe(true);

  // Real import
  const impRes = await admin.fetch('/dingze/importSnapshot', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost',
    },
    body: JSON.stringify({ snapshot: v2Snapshot }),
  });
  expect(impRes.status).toBe(200);
  const imported = (await impRes.json()).data;
  expect(imported.counts.dz_enterprises).toBe(1);
  expect(imported.counts.dz_projects).toBe(1);
  expect(typeof imported.passwords.v2_lead).toBe('string');

  // Imported V2 user signs in on V3 Better Auth, clears forced password change, and sees their V2 project!
  const v2User = await signIn(testApp, {
    username: 'v2_lead',
    password: imported.passwords.v2_lead,
  });
  expect(
    (
      await v2User.fetch('/dingze/changePassword', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost',
        },
        body: JSON.stringify({
          oldPassword: imported.passwords.v2_lead,
          newPassword: 'MigratedV3Pass2026!',
        }),
      })
    ).status,
  ).toBe(200);
  const myProjects = (await (await v2User.fetch('/dingze/myProjects')).json())
    .data;
  expect(myProjects).toHaveLength(1);
  expect(myProjects[0].name).toBe('2026 年度战略落地');
  expect(myProjects[0].projectRole).toBe('ent_lead');
}, 60_000);
