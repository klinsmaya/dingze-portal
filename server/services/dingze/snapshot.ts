import { randomBytes } from 'node:crypto';

import {
  addUsersToEnterprise,
  rolesByUserIds,
  systemAccess,
} from './access.js';
import { patchAccount } from './accounts.js';
import {
  MATERIAL_FILE_DISK,
  MATERIAL_STORAGE_PREFIX,
  uploadMaterialFile,
} from './materials.js';
import {
  APP_VERSION,
  DZ_SYSTEM_ROLES,
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  ENTERPRISE_SIDE_ROLES,
  syntheticEmailForUsername,
  asStr,
} from './types.js';
import { usersByIds } from './users-lookup.js';

/** Insertion order preserving foreign-key dependencies. Compatible with V2 `exportSnapshot` JSON! */
export const SNAPSHOT_ORDER = [
  'dz_camps',
  'dz_enterprises',
  'dz_org_units',
  'dz_projects',
  'dz_project_members',
  'dz_artifacts',
  'dz_artifact_versions',
  'dz_comments',
  'dz_dissents',
  'dz_proposals',
  'dz_step_exceptions',
  'dz_audit_events',
  'dz_exports',
  'dz_expert_requests',
  'dz_invites',
  'dz_registrations',
  'dz_guidance_gaps',
  'dz_notifications',
  'dz_profiles',
  'dz_materials',
] as const;

export const USER_FKS = [
  'createdById',
  'updatedById',
  'userId',
  'headId',
  'expertId',
  'decidedById',
  'reviewedById',
  'resolvedById',
] as const;

export interface SnapshotUser {
  id: string | number;
  username: string;
  nickname: string | null;
  email: string | null;
  phone: string | null;
  roles: string[];
  spaces: string[];
}

export interface SnapshotFile {
  id: string | number;
  title: string | null;
  filename: string | null;
  extname: string | null;
  mimetype: string | null;
  size: number | null;
  base64?: string;
}

export interface Snapshot {
  info: { from: string; at: string; version: string };
  spaces: { name: string; title: string | null }[];
  users: SnapshotUser[];
  tables: Record<string, Record<string, unknown>[]>;
  files: SnapshotFile[];
}

export function initialPassword(): string {
  const pick = (set: string) => set[randomBytes(1)[0] % set.length];
  const body = randomBytes(12).toString('base64url').replace(/[-_]/g, 'x');
  return `${pick('ABCDEFGHJKLMNPQRSTUVWXYZ')}${pick('abcdefghijkmnpqrstuvwxyz')}${pick('23456789')}${body}!`;
}

export function dropProjects(
  rows: Snapshot['tables'],
  projectIds: number[],
): Snapshot['tables'] {
  if (!projectIds.length) return rows;
  const drop = new Set(projectIds);
  const artifactIds = new Set(
    (rows.dz_artifacts ?? [])
      .filter((r) => drop.has(Number(r.projectId)))
      .map((r) => Number(r.id)),
  );
  const out: Snapshot['tables'] = {};
  for (const [name, list] of Object.entries(rows)) {
    out[name] = list.filter((r) => {
      if (name === 'dz_projects') return !drop.has(Number(r.id));
      if (
        r.projectId !== undefined &&
        r.projectId !== null &&
        drop.has(Number(r.projectId))
      ) {
        return false;
      }
      if (
        name === 'dz_artifact_versions' &&
        artifactIds.has(Number(r.artifactId))
      ) {
        return false;
      }
      return true;
    });
  }
  return out;
}

/** Remap V2 numeric or V3 string user foreign keys to the target V3 Better Auth string user IDs. */
export function remapUserIds(
  rows: Snapshot['tables'],
  userIdMap: Map<string, string>,
  fallbackUserId: string,
): Snapshot['tables'] {
  const out: Snapshot['tables'] = {};
  for (const [name, list] of Object.entries(rows)) {
    out[name] = list.map((r) => {
      const next: Record<string, unknown> = { ...r };
      for (const key of USER_FKS) {
        const v = next[key];
        if (v !== undefined && v !== null && v !== '') {
          next[key] = userIdMap.get(asStr(v)) ?? fallbackUserId;
        }
      }
      return next;
    });
  }
  return out;
}

export function remapFiles(
  rows: Snapshot['tables'],
  fileMap: Record<string, string>,
): Snapshot['tables'] {
  return {
    ...rows,
    dz_materials: (rows.dz_materials ?? []).map((m) =>
      m.fileId ? { ...m, fileId: fileMap[asStr(m.fileId)] ?? null } : m,
    ),
  };
}

export async function exportSnapshot(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { excludeProjectIds?: unknown; withFiles?: unknown },
): Promise<Snapshot> {
  const access = await systemAccess(deps, caller);
  if (!access.isRoot) {
    throw new DingzeError(
      403,
      '只有超级管理员可以导出或导入数据快照',
      'FORBIDDEN',
    );
  }
  const conn = deps.db.connection();
  const enterprises = await conn.query
    .selectFrom('dz_enterprises')
    .selectAll()
    .execute();
  const spaceByEnt = new Map(
    enterprises.map((e) => [
      Number(e.id),
      asStr(e.spaceName ?? `dz-${Number(e.id)}`),
    ]),
  );
  const entMembers = await conn.query
    .selectFrom('dz_enterprise_members')
    .select(['enterpriseId', 'userId'])
    .execute();
  const roleAssignments = await conn.query
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['subjectId', 'permissionSetKey'])
    .where('subjectType', '=', 'user')
    .where('permissionSetKey', 'in', [...DZ_SYSTEM_ROLES])
    .execute();

  const uids = [
    ...new Set([
      ...entMembers.map((m) => String(m.userId)),
      ...roleAssignments.map((r) => String(r.subjectId)),
    ]),
  ];
  const [users, roleMap, accountRows] = await Promise.all([
    usersByIds(deps, uids, conn),
    rolesByUserIds(deps, uids, conn),
    uids.length
      ? conn.query
          .selectFrom('dz_accounts')
          .select(['userId', 'phone'])
          .where('userId', 'in', uids)
          .execute()
      : Promise.resolve([]),
  ]);
  const phoneByUser = new Map(
    accountRows.map((a) => [String(a.userId), a.phone ? asStr(a.phone) : null]),
  );

  const snapshotUsers: SnapshotUser[] = [];
  for (const uid of uids) {
    const u = users.get(uid);
    if (!u) continue;
    const roles = (roleMap.get(uid) ?? []).filter((r) =>
      DZ_SYSTEM_ROLES.includes(r),
    );
    if (!roles.length) continue;
    const spaces = [
      ...new Set(
        entMembers
          .filter((m) => String(m.userId) === uid)
          .map((m) => spaceByEnt.get(Number(m.enterpriseId)))
          .filter((s): s is string => Boolean(s)),
      ),
    ];
    snapshotUsers.push({
      id: u.id,
      username: u.username,
      nickname: u.name,
      email: u.email?.endsWith('@dingze.local') ? null : u.email,
      phone: phoneByUser.get(uid) ?? null,
      roles,
      spaces,
    });
  }

  let tables: Snapshot['tables'] = {};
  for (const name of SNAPSHOT_ORDER) {
    tables[name] = await conn.query.selectFrom(name).selectAll().execute();
  }
  const exclude = Array.isArray(input.excludeProjectIds)
    ? input.excludeProjectIds.map(Number).filter((n) => n > 0)
    : [];
  tables = dropProjects(tables, exclude);

  const fileIds = [
    ...new Set(
      (tables.dz_materials ?? [])
        .map((m) => (m.fileId ? asStr(m.fileId) : null))
        .filter((x): x is string => Boolean(x)),
    ),
  ];
  const fileRows = fileIds.length
    ? await conn.query
        .selectFrom('dz_material_files')
        .selectAll()
        .where('id', 'in', fileIds)
        .execute()
    : [];
  const files: SnapshotFile[] = [];
  for (const f of fileRows) {
    const item: SnapshotFile = {
      id: String(f.id),
      title: asStr(f.filename ?? ''),
      filename: asStr(f.filename ?? ''),
      extname: asStr(f.ext ?? ''),
      mimetype: asStr(f.mimeType ?? 'application/octet-stream'),
      size: Number(f.size ?? 0),
    };
    if (input.withFiles !== false && deps.drive) {
      const bytes = await deps.drive
        .use(asStr(f.disk || MATERIAL_FILE_DISK))
        .getBytes(String(f.key))
        .catch(() => null);
      if (bytes) item.base64 = Buffer.from(bytes).toString('base64');
    }
    files.push(item);
  }

  return {
    info: {
      from: caller.origin ?? 'dingze-v3',
      at: new Date().toISOString(),
      version: APP_VERSION,
    },
    spaces: enterprises.map((e) => ({
      name: asStr(e.spaceName ?? `dz-${Number(e.id)}`),
      title: asStr(e.shortName ?? e.name ?? ''),
    })),
    users: snapshotUsers,
    tables,
    files,
  };
}

/**
 * Import a V2 (`dingze:exportSnapshot`) or V3 snapshot into an empty V3 database.
 * - Creates Better Auth accounts with random compliant passwords and assigns Permission Sets.
 * - Maps V2 numeric user IDs → new Better Auth string user IDs across every table & foreign key.
 * - Maps V2 `spaces` memberships → native `dz_enterprise_members` + `dz_accounts`.
 * - Imports embedded base64 material originals into V3 `@nocobase/app-plugin-file` storage.
 */
export async function importSnapshot(
  deps: DingzeDeps,
  caller: DingzeCaller,
  input: { snapshot: Snapshot; dryRun?: boolean },
) {
  const access = await systemAccess(deps, caller);
  if (!access.isRoot) {
    throw new DingzeError(
      403,
      '只有超级管理员可以导出或导入数据快照',
      'FORBIDDEN',
    );
  }
  const snap = input.snapshot;
  if (!snap?.tables || !Array.isArray(snap.users)) {
    throw new DingzeError(400, '快照格式不正确', 'INVALID_SNAPSHOT');
  }
  const conn0 = deps.db.connection();
  const existingEnts = await conn0.query
    .selectFrom('dz_enterprises')
    .select('id')
    .execute();
  if (existingEnts.length) {
    throw new DingzeError(
      409,
      `目标实例已有 ${existingEnts.length} 家企业，导入只用于空库`,
      'TARGET_NOT_EMPTY',
    );
  }

  const usernames = snap.users.map((u) => u.username).filter(Boolean);
  if (usernames.length) {
    const clash = await conn0.query
      .selectFrom('user')
      .select(['username'])
      .where('username', 'in', usernames)
      .execute();
    if (clash.length) {
      throw new DingzeError(
        409,
        `目标实例已有同名账号：${clash.map((u) => String(u.username)).join('、')}`,
        'USERNAME_CLASH',
      );
    }
  }

  const counts: Record<string, number> = {
    users: snap.users.length,
    files: (snap.files ?? []).length,
  };
  for (const name of SNAPSHOT_ORDER) {
    counts[name] = (snap.tables[name] ?? []).length;
  }
  if (input.dryRun) {
    return { dryRun: true, counts };
  }

  const fallbackUserId = caller.userId ?? 'admin';
  const userIdMap = new Map<string, string>();
  const passwords: Record<string, string> = {};

  for (const u of snap.users) {
    const password = initialPassword();
    passwords[u.username] = password;
    const validRoles = (u.roles ?? []).filter((r) =>
      DZ_SYSTEM_ROLES.includes(r),
    );
    const created = await deps.users.create({
      name: u.nickname || u.username,
      username: u.username,
      email: u.email || syntheticEmailForUsername(u.username),
      password,
      roleScopes: {
        app: validRoles.length ? validRoles : ['dz_ent_member'],
      },
    });
    userIdMap.set(String(u.id), created.id);
  }

  // Upload embedded base64 files into V3 FileRepository if present.
  const fileMap: Record<string, string> = {};
  for (const f of snap.files ?? []) {
    if (!f.base64 || !deps.files) continue;
    const buf = Buffer.from(f.base64, 'base64');
    const fileName = f.filename || `${f.title || 'material'}${f.extname || ''}`;
    const file = new File([buf], fileName, {
      type: f.mimetype || 'application/octet-stream',
    });
    const uploaded = await uploadMaterialFile(deps, caller, file);
    fileMap[String(f.id)] = uploaded.id;
  }

  let rows = remapUserIds(snap.tables, userIdMap, fallbackUserId);
  rows = remapFiles(rows, fileMap);

  const now = new Date();
  await deps.db.transaction(async (conn) => {
    const pointers = (rows.dz_artifacts ?? []).map((a) => ({
      id: Number(a.id),
      currentVersionId:
        a.currentVersionId != null ? Number(a.currentVersionId) : null,
      stepDoneVersionId:
        a.stepDoneVersionId != null ? Number(a.stepDoneVersionId) : null,
      lockedVersionId:
        a.lockedVersionId != null ? Number(a.lockedVersionId) : null,
    }));

    for (const name of SNAPSHOT_ORDER) {
      const list = [...(rows[name] ?? [])];
      if (name === 'dz_org_units') {
        list.sort(
          (a, b) =>
            Number(a.parentId ?? 0) - Number(b.parentId ?? 0) ||
            Number(a.id) - Number(b.id),
        );
      }
      for (const raw of list) {
        const rec: Record<string, unknown> = { ...raw };
        if (!rec.createdAt) rec.createdAt = now;
        if (!rec.updatedAt) rec.updatedAt = now;
        if (name === 'dz_artifacts') {
          rec.currentVersionId = null;
          rec.stepDoneVersionId = null;
          rec.lockedVersionId = null;
          rec.statusChangedAt = rec.updatedAt;
          rec.lifecycleVersion = rec.lifecycleVersion ?? 0;
          rec.lifecycleDefinition = 'dingzeArtifacts';
        }
        if (name === 'dz_expert_requests') {
          rec.statusChangedAt = rec.updatedAt;
          rec.lifecycleVersion = rec.lifecycleVersion ?? 0;
          rec.lifecycleDefinition = 'dingzeExpertRequests';
        }
        // Stringify JSON fields for direct Kysely inserts.
        for (const [k, v] of Object.entries(rec)) {
          if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
            rec[k] = JSON.stringify(v);
          }
        }
        await conn.query.insertInto(name).values(rec).execute();
      }
    }

    for (const p of pointers) {
      await conn.query
        .updateTable('dz_artifacts')
        .set({
          currentVersionId: p.currentVersionId,
          stepDoneVersionId: p.stepDoneVersionId,
          lockedVersionId: p.lockedVersionId,
        })
        .where('id', '=', p.id)
        .execute();
    }

    // Bind claimed V3 material files to their projects.
    for (const m of rows.dz_materials ?? []) {
      if (m.fileId && m.projectId) {
        await conn.query
          .updateTable('dz_material_files')
          .set({ projectId: Number(m.projectId), updatedAt: now })
          .where('id', '=', asStr(m.fileId))
          .execute();
      }
    }

    // Populate native V3 `dz_enterprise_members` + `dz_accounts` from V2 spaces.
    const entBySpace = new Map(
      (rows.dz_enterprises ?? []).map((e) => [
        asStr(e.spaceName ?? ''),
        Number(e.id),
      ]),
    );
    for (const u of snap.users) {
      const uid = userIdMap.get(String(u.id));
      if (!uid) continue;
      let firstEntId: number | null = null;
      for (const sp of u.spaces ?? []) {
        const eid = entBySpace.get(sp);
        if (!eid) continue;
        if (firstEntId == null) firstEntId = eid;
        await addUsersToEnterprise(deps, eid, [uid], fallbackUserId, conn);
      }
      const isEnterpriseSide = (u.roles ?? []).some((r) =>
        ENTERPRISE_SIDE_ROLES.includes(r),
      );
      await patchAccount(
        deps,
        uid,
        {
          enterpriseId: isEnterpriseSide ? firstEntId : null,
          phone: u.phone ?? null,
          mustChangePassword: true,
        },
        fallbackUserId,
        conn,
      );
    }
  });

  // Register storage prefix usage reference
  void MATERIAL_STORAGE_PREFIX;

  return { dryRun: false, counts, passwords };
}
