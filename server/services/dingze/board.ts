import { systemAccess, userEnterpriseIds } from './access.js';
import {
  type DingzeCaller,
  type DingzeDeps,
  DingzeError,
  SYSTEM_ROLES,
  requireCallerUserId,
  toIso,
  asStr,
} from './types.js';

export async function consultantBoard(deps: DingzeDeps, caller: DingzeCaller) {
  const userId = requireCallerUserId(caller);
  const access = await systemAccess(deps, caller);
  const enterpriseIds = await userEnterpriseIds(deps, caller, access);
  if (!enterpriseIds.length) return { projects: [] };

  const conn = deps.db.connection();
  const memberships = await conn.query
    .selectFrom('dz_project_members')
    .select(['projectId', 'projectRole'])
    .where('userId', '=', userId)
    .where('projectRole', '=', 'consultant')
    .execute();
  const roleByProject = new Map(
    memberships.map((m) => [Number(m.projectId), String(m.projectRole)]),
  );

  if (!access.isConsultAdmin && roleByProject.size === 0) {
    if (
      !access.roles.some(
        (r) => r === SYSTEM_ROLES.consultant || r === SYSTEM_ROLES.ops,
      )
    ) {
      throw new DingzeError(403, '咨询师工作台只对咨询团队开放', 'FORBIDDEN');
    }
    return { projects: [] };
  }

  let projectQuery = conn.query
    .selectFrom('dz_projects')
    .selectAll()
    .where('enterpriseId', 'in', enterpriseIds)
    .where('status', '!=', 'archived');
  if (!access.isConsultAdmin) {
    projectQuery = projectQuery.where('id', 'in', [...roleByProject.keys()]);
  }
  const projects = await projectQuery
    .orderBy('year', 'desc')
    .orderBy('createdAt', 'desc')
    .execute();
  const projectIds = projects.map((p) => Number(p.id));

  const [artifacts, enterprises] = await Promise.all([
    projectIds.length
      ? conn.query
          .selectFrom('dz_artifacts')
          .select([
            'projectId',
            'code',
            'status',
            'stale',
            'staleReason',
            'currentRev',
            'updatedAt',
          ])
          .where('projectId', 'in', projectIds)
          .execute()
      : Promise.resolve([]),
    conn.query
      .selectFrom('dz_enterprises')
      .select(['id', 'name', 'shortName', 'status'])
      .where('id', 'in', enterpriseIds)
      .execute(),
  ]);

  const entById = new Map(enterprises.map((e) => [Number(e.id), e]));
  const artByProject = new Map<number, unknown[]>();
  for (const a of artifacts) {
    const pid = Number(a.projectId);
    const list = artByProject.get(pid) ?? [];
    list.push({
      code: String(a.code),
      status: String(a.status),
      stale: Boolean(a.stale),
      staleReason: a.staleReason ? asStr(a.staleReason) : null,
      currentRev: Number(a.currentRev ?? 0),
      updatedAt: toIso(a.updatedAt),
    });
    artByProject.set(pid, list);
  }

  return {
    projects: projects.map((p) => {
      const pid = Number(p.id);
      const ent = entById.get(Number(p.enterpriseId));
      return {
        id: pid,
        name: String(p.name),
        year: Number(p.year),
        spaceName: asStr(p.spaceName, `dz-${Number(p.enterpriseId)}`),
        primaryExpression:
          p.primaryExpression === 'house' ? 'house' : 'sixfold',
        projectRole: roleByProject.get(pid) ?? null,
        enterprise: ent
          ? {
              id: Number(ent.id),
              name: String(ent.name),
              shortName: String(ent.shortName),
              status: ent.status === 'suspended' ? 'suspended' : 'active',
            }
          : null,
        artifacts: artByProject.get(pid) ?? [],
      };
    }),
  };
}
