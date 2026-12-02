import { asStr } from './types.js';
import type { DatabaseConnection } from '@nocobase/db';

import {
  type EnterpriseProfile,
  MATERIAL_TEXT_LIMIT,
  canManageLibrary,
  isArtifactCode,
  reconcileProfile,
  searchSnippets,
} from '@dingze/shared';
import type { ProjectContext } from './access.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  parseJson,
  requireCallerUserId,
  toIso,
} from './types.js';
import { userDisplayName, usersByIds } from './users-lookup.js';

export const MATERIAL_FILE_DISK = 'local';
export const MATERIAL_STORAGE_PREFIX = 'dingze-materials';

function requireEditor(pc: ProjectContext): void {
  if (pc.access.isConsultAdmin) return;
  if (!pc.projectRole || pc.projectRole === 'readonly') {
    throw new DingzeError(
      403,
      '你还没加入这个项目，不能修改资料与画像',
      'FORBIDDEN',
    );
  }
}

function requireLibraryManager(pc: ProjectContext): void {
  if (
    !canManageLibrary(pc.projectRole, pc.access.isConsultAdmin) &&
    !pc.access.isEntAdmin
  ) {
    throw new DingzeError(
      403,
      '只有企业管理员和咨询师可以管理项目资料库和企业画像',
      'FORBIDDEN',
    );
  }
}

const isInLibrary = (m: Record<string, unknown>): boolean =>
  m.inLibrary !== false && m.inLibrary !== 0;

export async function materialScope(
  deps: DingzeDeps,
  pc: ProjectContext,
  connection?: DatabaseConnection,
): Promise<{ projectId: number; siblingMap: Map<number, string> }> {
  const conn = connection ?? deps.db.connection();
  const projectId = pc.project.id;
  const others = await conn.query
    .selectFrom('dz_projects')
    .select(['id', 'name'])
    .where('enterpriseId', '=', pc.project.enterpriseId)
    .where('id', '!=', projectId)
    .execute();
  const siblingMap = new Map<number, string>(
    others.map((p) => [Number(p.id), asStr(p.name ?? '')]),
  );
  return { projectId, siblingMap };
}

async function queryReadableMaterials(
  deps: DingzeDeps,
  pc: ProjectContext,
  connection?: DatabaseConnection,
) {
  const conn = connection ?? deps.db.connection();
  const { projectId, siblingMap } = await materialScope(deps, pc, conn);
  const siblingIds = [...siblingMap.keys()];
  let q = conn.query.selectFrom('dz_materials').selectAll();
  if (siblingIds.length) {
    q = q.where((eb) =>
      eb.or([
        eb('projectId', '=', projectId),
        eb.and([eb('shared', '=', true), eb('projectId', 'in', siblingIds)]),
      ]),
    );
  } else {
    q = q.where('projectId', '=', projectId);
  }
  const rows = await q.orderBy('createdAt', 'desc').execute();
  return { rows, siblingMap };
}

async function findReadable(
  deps: DingzeDeps,
  pc: ProjectContext,
  id: unknown,
): Promise<Record<string, unknown>> {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    throw new DingzeError(404, '资料不存在', 'MATERIAL_NOT_FOUND');
  }
  const { rows } = await queryReadableMaterials(deps, pc);
  const m = rows.find((r) => Number(r.id) === numId);
  if (!m || (Number(m.projectId) !== pc.project.id && !isInLibrary(m))) {
    throw new DingzeError(404, '资料不存在', 'MATERIAL_NOT_FOUND');
  }
  return m;
}

function summarize(
  m: Record<string, unknown>,
  users: Map<
    string,
    {
      id: string;
      name: string;
      username: string;
      email: string | null;
      createdAt: string | null;
    }
  >,
  siblingMap?: Map<number, string>,
) {
  const byId = m.createdById ? asStr(m.createdById) : '';
  return {
    id: Number(m.id),
    title: asStr(m.title ?? ''),
    kind: asStr(m.kind ?? 'file'),
    artifactCode: m.artifactCode ? asStr(m.artifactCode) : null,
    inLibrary: isInLibrary(m),
    shared: Boolean(m.shared),
    fromProject: siblingMap?.get(Number(m.projectId)) ?? null,
    fileName: m.fileName ? asStr(m.fileName) : '',
    size: Number(m.size ?? 0),
    chars: Number(m.chars ?? 0),
    hasFile: Boolean(m.fileId),
    at: toIso(m.createdAt) ?? '',
    by: userDisplayName(users, byId),
    byId,
  };
}

export async function listMaterials(deps: DingzeDeps, pc: ProjectContext) {
  const { rows, siblingMap } = await queryReadableMaterials(deps, pc);
  const filtered = rows.filter(isInLibrary);
  const users = await usersByIds(
    deps,
    filtered.map((m) => (m.createdById ? asStr(m.createdById) : null)),
  );
  return filtered.map((m) => summarize(m, users, siblingMap));
}

export async function listAttachments(
  deps: DingzeDeps,
  pc: ProjectContext,
  code: unknown,
) {
  const all = code === undefined || code === null || code === '';
  if (!all && !isArtifactCode(asStr(code))) {
    throw new DingzeError(400, '没有这张表', 'INVALID_ARGUMENT');
  }
  const conn = deps.db.connection();
  let q = conn.query
    .selectFrom('dz_materials')
    .selectAll()
    .where('projectId', '=', pc.project.id)
    .where('kind', '=', 'attachment');
  if (!all) q = q.where('artifactCode', '=', asStr(code));
  const rows = await q.orderBy('createdAt', 'desc').execute();
  const users = await usersByIds(
    deps,
    rows.map((m) => (m.createdById ? asStr(m.createdById) : null)),
    conn,
  );
  return rows.map((m) => summarize(m, users));
}

export async function setMaterialLibrary(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  id: unknown,
  on: unknown,
) {
  requireLibraryManager(pc);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const m = await conn.query
    .selectFrom('dz_materials')
    .selectAll()
    .where('id', '=', Number(id))
    .where('projectId', '=', pc.project.id)
    .executeTakeFirst();
  if (!m) throw new DingzeError(404, '资料不存在', 'MATERIAL_NOT_FOUND');
  if (String(m.kind) !== 'attachment') {
    throw new DingzeError(
      400,
      '只有表下附件需要加入资料库',
      'INVALID_ARGUMENT',
    );
  }
  const next = on !== false && on !== 'false';
  const now = new Date();
  await conn.query
    .updateTable('dz_materials')
    .set(
      next
        ? { inLibrary: true, updatedById: userId, updatedAt: now }
        : {
            inLibrary: false,
            shared: false,
            updatedById: userId,
            updatedAt: now,
          },
    )
    .where('id', '=', Number(m.id))
    .execute();
  const updated: Record<string, unknown> = {
    ...m,
    inLibrary: next,
    shared: next ? m.shared : false,
  };
  const users = await usersByIds(
    deps,
    [updated.createdById ? asStr(updated.createdById) : null],
    conn,
  );
  return summarize(updated, users);
}

export async function setMaterialShared(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  id: unknown,
  on: unknown,
) {
  requireLibraryManager(pc);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const m = await conn.query
    .selectFrom('dz_materials')
    .selectAll()
    .where('id', '=', Number(id))
    .where('projectId', '=', pc.project.id)
    .executeTakeFirst();
  if (!m) {
    throw new DingzeError(
      404,
      '资料不存在，或是别的项目共用过来的（请到上传它的项目里改）',
      'MATERIAL_NOT_FOUND',
    );
  }
  if (!isInLibrary(m)) {
    throw new DingzeError(
      400,
      '先把这份附件加入资料库，才能设为企业共用',
      'INVALID_ARGUMENT',
    );
  }
  const next = on !== false && on !== 'false';
  const now = new Date();
  await conn.query
    .updateTable('dz_materials')
    .set({ shared: next, updatedById: userId, updatedAt: now })
    .where('id', '=', Number(m.id))
    .execute();
  const updated: Record<string, unknown> = { ...m, shared: next };
  const users = await usersByIds(
    deps,
    [updated.createdById ? asStr(updated.createdById) : null],
    conn,
  );
  return summarize(updated, users);
}

export async function getMaterial(
  deps: DingzeDeps,
  pc: ProjectContext,
  id: unknown,
  offset: unknown,
) {
  const m = await findReadable(deps, pc, id);
  const content = asStr(m.text ?? '');
  const from = Math.max(0, Number(offset) || 0);
  return {
    id: Number(m.id),
    title: asStr(m.title ?? ''),
    fileName: m.fileName ? asStr(m.fileName) : '',
    hasFile: Boolean(m.fileId),
    chars: content.length,
    offset: from,
    text: content.slice(from, from + 20_000),
  };
}

/**
 * Upload an original file through NocoBase 3's `@nocobase/app-plugin-file` (`ServerFileRepositoryManager`),
 * stamping `uploadedById` so only the uploader can claim it in `addMaterial`.
 */
export async function uploadMaterialFile(
  deps: DingzeDeps,
  caller: DingzeCaller,
  file: File,
): Promise<{
  id: string;
  filename: string;
  size: number;
  mimeType: string;
}> {
  const userId = requireCallerUserId(caller);
  if (!deps.files) {
    throw new DingzeError(
      503,
      '文件存储服务未启用',
      'FILE_SERVICE_UNAVAILABLE',
    );
  }
  const repo = deps.files.repository('dz_material_files', {
    connection: 'main',
    disk: MATERIAL_FILE_DISK,
    storagePrefix: MATERIAL_STORAGE_PREFIX,
    accessPath: '/uploads/dingze-materials',
    policy: {
      read: true,
      create: { scope: true, defaults: { uploadedById: userId } },
      update: false,
      delete: true,
    },
  });
  const result = await repo.uploadOne({ file });
  return {
    id: result.record.id,
    filename: result.record.filename,
    size: Number(result.record.size),
    mimeType: result.record.mimeType,
  };
}

export async function addMaterial(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  input: {
    title?: unknown;
    kind?: unknown;
    fileName?: unknown;
    size?: unknown;
    text?: unknown;
    fileId?: unknown;
    artifactCode?: unknown;
    shared?: unknown;
  },
) {
  const attachment = input.kind === 'attachment';
  if (attachment) {
    requireEditor(pc);
    if (!isArtifactCode(asStr(input.artifactCode ?? ''))) {
      throw new DingzeError(400, '附件要挂在一张表下', 'INVALID_ARGUMENT');
    }
  } else {
    requireLibraryManager(pc);
  }
  const userId = requireCallerUserId(caller);
  const extracted = asStr(input.text ?? '').trim();
  const projectId = pc.project.id;

  return deps.db.transaction(async (conn) => {
    let claimedFile: Record<string, unknown> | undefined;
    if (input.fileId) {
      const fid = asStr(input.fileId);
      claimedFile = await conn.query
        .selectFrom('dz_material_files')
        .selectAll()
        .where('id', '=', fid)
        .executeTakeFirst();
      if (
        !claimedFile ||
        asStr(claimedFile.uploadedById ?? '') !== userId ||
        claimedFile.projectId != null
      ) {
        throw new DingzeError(
          400,
          '原件不存在或已被使用，请重新上传',
          'INVALID_FILE',
        );
      }
      await conn.query
        .updateTable('dz_material_files')
        .set({ projectId, updatedAt: new Date() })
        .where('id', '=', fid)
        .execute();
    }

    if (!extracted && !claimedFile) {
      throw new DingzeError(400, '没有读到文字内容', 'INVALID_ARGUMENT');
    }

    const title =
      asStr(input.title ?? input.fileName ?? claimedFile?.filename ?? '')
        .trim()
        .slice(0, 200) || '未命名资料';
    const stored = extracted.slice(0, MATERIAL_TEXT_LIMIT);
    const now = new Date();
    const created = await conn.repository('dz_materials').createOne({
      values: {
        projectId,
        title,
        kind: attachment
          ? 'attachment'
          : input.kind === 'note'
            ? 'note'
            : 'file',
        artifactCode: attachment ? String(input.artifactCode) : null,
        inLibrary: !attachment,
        shared: !attachment && input.shared === true,
        fileName: asStr(input.fileName ?? claimedFile?.filename ?? '').slice(
          0,
          200,
        ),
        size: Number(input.size) || Number(claimedFile?.size ?? 0),
        mimetype: claimedFile?.mimeType ? asStr(claimedFile.mimeType) : null,
        fileId: claimedFile ? String(claimedFile.id) : null,
        text: stored,
        chars: stored.length,
        spaceName: pc.spaceName,
        createdById: userId,
        updatedById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
    return {
      id: Number(created.record.id),
      truncated: extracted.length > MATERIAL_TEXT_LIMIT,
      searchable: stored.length > 0,
    };
  });
}

/**
 * Authorized stream download of the original uploaded file via `@nocobase/drive`.
 * Verifies project membership (or enterprise-shared scope) before reading storage bytes.
 */
export async function downloadMaterial(
  deps: DingzeDeps,
  pc: ProjectContext,
  id: unknown,
): Promise<{
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
}> {
  const m = await findReadable(deps, pc, id);
  if (!m.fileId) {
    throw new DingzeError(
      404,
      '这份资料没有保存原件（是直接粘贴的文字）',
      'FILE_NOT_FOUND',
    );
  }
  const file = await deps.db
    .connection()
    .query.selectFrom('dz_material_files')
    .selectAll()
    .where('id', '=', asStr(m.fileId))
    .where('projectId', '=', Number(m.projectId))
    .executeTakeFirst();
  if (!file) {
    throw new DingzeError(404, '原件已不存在', 'FILE_NOT_FOUND');
  }
  if (!deps.drive) {
    throw new DingzeError(503, '文件存储驱动未启用', 'DRIVE_UNAVAILABLE');
  }
  const disk = deps.drive.use(asStr(file.disk || MATERIAL_FILE_DISK));
  const bytes = await disk.getBytes(String(file.key));
  return {
    bytes,
    fileName: asStr(m.fileName || file.filename || 'material'),
    contentType: asStr(file.mimeType || 'application/octet-stream'),
  };
}

export async function deleteMaterial(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  id: unknown,
) {
  requireEditor(pc);
  const userId = requireCallerUserId(caller);
  const conn = deps.db.connection();
  const m = await conn.query
    .selectFrom('dz_materials')
    .selectAll()
    .where('id', '=', Number(id))
    .where('projectId', '=', pc.project.id)
    .executeTakeFirst();
  if (!m) {
    throw new DingzeError(
      404,
      '资料不存在，或是别的项目共用过来的（请到上传它的项目里删）',
      'MATERIAL_NOT_FOUND',
    );
  }
  const mine = asStr(m.createdById ?? '') === userId;
  const isManager =
    canManageLibrary(pc.projectRole, pc.access.isConsultAdmin) ||
    pc.access.isEntAdmin;
  if (String(m.kind) === 'attachment' ? !mine && !isManager : !isManager) {
    throw new DingzeError(
      403,
      String(m.kind) === 'attachment'
        ? '只有上传人或企业管理员可以删除这份附件'
        : '只有企业管理员和咨询师可以删除资料库的资料',
      'FORBIDDEN',
    );
  }
  const fileId = m.fileId ? asStr(m.fileId) : null;
  await conn.query
    .deleteFrom('dz_materials')
    .where('id', '=', Number(m.id))
    .execute();
  if (fileId) {
    const file = await conn.query
      .selectFrom('dz_material_files')
      .select(['id', 'disk', 'key'])
      .where('id', '=', fileId)
      .executeTakeFirst();
    await conn.query
      .deleteFrom('dz_material_files')
      .where('id', '=', fileId)
      .execute();
    if (file && deps.drive) {
      await deps.drive
        .use(asStr(file.disk || MATERIAL_FILE_DISK))
        .delete(String(file.key))
        .catch(() => undefined);
    }
  }
  return { ok: true };
}

export async function searchMaterials(
  deps: DingzeDeps,
  pc: ProjectContext,
  query: unknown,
) {
  const { rows } = await queryReadableMaterials(deps, pc);
  return searchSnippets(
    rows.filter(isInLibrary).map((m) => ({
      id: Number(m.id),
      title: asStr(m.title ?? ''),
      text: asStr(m.text ?? ''),
    })),
    asStr(query ?? ''),
  );
}

export async function getProfile(deps: DingzeDeps, pc: ProjectContext) {
  const conn = deps.db.connection();
  const row = await conn.query
    .selectFrom('dz_profiles')
    .selectAll()
    .where('projectId', '=', pc.project.id)
    .executeTakeFirst();
  const users = row?.updatedById
    ? await usersByIds(deps, [asStr(row.updatedById)], conn)
    : new Map<string, never>();
  return {
    items: parseJson<EnterpriseProfile['items']>(row?.items, []),
    rev: row?.rev != null ? Number(row.rev) : 0,
    updatedAt: toIso(row?.updatedAt),
    updatedBy: userDisplayName(
      users,
      row?.updatedById ? asStr(row.updatedById) : null,
    ),
  };
}

export async function saveProfile(
  deps: DingzeDeps,
  caller: DingzeCaller,
  pc: ProjectContext,
  input: { items?: unknown; baseRev?: unknown },
) {
  requireLibraryManager(pc);
  const userId = requireCallerUserId(caller);
  const projectId = pc.project.id;
  return deps.db.transaction(async (conn) => {
    const row = await conn.query
      .selectFrom('dz_profiles')
      .selectAll()
      .where('projectId', '=', projectId)
      .executeTakeFirst();
    const rev = row?.rev != null ? Number(row.rev) : 0;
    if (Number(input.baseRev ?? 0) !== rev) {
      throw new DingzeError(
        409,
        '画像刚被其他人更新过，请刷新后再改',
        'CONFLICT',
        { rev },
      );
    }
    const previous = {
      items: parseJson<EnterpriseProfile['items']>(row?.items, []),
    };
    const next = {
      items: Array.isArray(input.items)
        ? (input.items as EnterpriseProfile['items'])
        : [],
    };
    const effectiveRole =
      pc.projectRole ?? (pc.access.isEntAdmin ? 'ent_lead' : null);
    const { profile, error } = reconcileProfile(
      previous,
      next,
      effectiveRole,
      pc.access.isConsultAdmin,
    );
    if (error) throw new DingzeError(403, error, 'FORBIDDEN');
    const now = new Date();
    if (row) {
      await conn.query
        .updateTable('dz_profiles')
        .set({
          items: JSON.stringify(profile.items),
          rev: rev + 1,
          updatedById: userId,
          updatedAt: now,
        })
        .where('id', '=', Number(row.id))
        .execute();
    } else {
      await conn.query
        .insertInto('dz_profiles')
        .values({
          projectId,
          items: JSON.stringify(profile.items),
          rev: 1,
          spaceName: pc.spaceName,
          createdById: userId,
          updatedById: userId,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
    return { rev: rev + 1, items: profile.items };
  });
}
