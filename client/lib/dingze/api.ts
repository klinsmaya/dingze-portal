import type {
  ArtifactStatus,
  LifecycleAction,
  MemberTier,
  NextAction,
  ProjectRole,
  UnlockInfo,
} from '@dingze/shared';

import { dingzeGet, dingzePost } from './http.js';

export type ProjectSummary = {
  id: number;
  name: string;
  year: number;
  scene: 'camp' | 'inhouse';
  service?: 'guided' | 'self';
  primaryExpression: 'house' | 'sixfold';
  keyProjectLevel: 1 | 2;
  scheduleScale: 'month' | 'quarter';
  status: string;
  spaceName: string;
  enterprise?: { id: number; name: string; shortName: string };
  projectRole: ProjectRole | null;
  joined?: boolean;
  manageable?: boolean;
  progress?: Record<string, { locked: number; total: number }>;
  next?: NextAction;
};

export async function listMyProjects(query?: {
  q?: string;
  year?: number;
  service?: 'guided' | 'self';
  status?: 'active' | 'archived' | 'all';
  page?: number;
  pageSize?: number;
}): Promise<ProjectSummary[]> {
  return dingzeGet<ProjectSummary[]>('myProjects', query);
}

export type ArtifactOverview = {
  openComments?: number;
  code: string;
  status: ArtifactStatus;
  stale: boolean;
  staleReason: string | null;
  orgNotice?: string | null;
  exception: boolean;
  currentRev: number;
  updatedAt: string | null;
  unlock: UnlockInfo;
  lastEvent?: {
    action: string;
    reason: string | null;
    at: string | null;
    by: string | null;
  } | null;
};

export type ProjectOrgUnit = {
  id: number;
  name: string;
  kind: 'company' | 'department' | 'team';
  kindName?: string | null;
  parentId: number | null;
  headId: string | null;
  headName?: string | null;
  duty?: string | null;
  sort: number;
};

export type ProjectTeamMember = {
  userId: string;
  nickname: string;
  projectRole: ProjectRole;
  orgUnitId: number | null;
};

export type ProjectOverview = {
  project: Omit<ProjectSummary, 'projectRole' | 'enterprise'>;
  orgUnits: ProjectOrgUnit[];
  team: ProjectTeamMember[];
  projectRole: ProjectRole | null;
  isConsultAdmin: boolean;
  isEntAdmin?: boolean;
  memberTier?: MemberTier | null;
  artifacts: ArtifactOverview[];
};

export async function getProjectOverview(
  projectId: number,
  _spaceName?: string,
) {
  return dingzeGet<ProjectOverview>('projectOverview', { projectId });
}

export type ArtifactVersion = {
  id: number;
  rev: number;
  kind: 'ai_draft' | 'enterprise_edit' | 'consultant_revision' | 'imported';
  payload: unknown;
  note?: string | null;
  createdAt: string;
  createdById?: string;
};

export type ArtifactDetail = {
  code: string;
  unlock: UnlockInfo;
  projectRole: ProjectRole | null;
  artifact: null | {
    id: number;
    status: ArtifactStatus;
    stale: boolean;
    staleReason: string | null;
    exception: boolean;
    currentRev: number;
    currentVersion?: ArtifactVersion | null;
    stepDoneVersion?: ArtifactVersion | null;
    lockedVersion?: ArtifactVersion | null;
  };
  dissents: {
    id: number;
    content: string;
    createdAt: string;
    createdBy?: { nickname?: string };
  }[];
};

export async function getArtifactDetail(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
) {
  return dingzeGet<ArtifactDetail>('artifactDetail', { projectId, code });
}

export async function saveArtifact(
  _spaceName: string | undefined,
  values: {
    projectId: number;
    code: string;
    payload: unknown;
    baseRev: number;
    note?: string;
    fromProposalId?: number;
    aiSuggested?: boolean;
    changes?: unknown[];
  },
) {
  return dingzePost<{ status: ArtifactStatus; rev: number; versionId: number }>(
    'saveArtifact',
    values,
  );
}

export async function transitionArtifact(
  _spaceName: string | undefined,
  values: {
    projectId: number;
    code: string;
    action: Exclude<LifecycleAction, 'save'>;
    reason?: string;
    answers?: { key: string; ok: boolean; note?: string }[];
  },
) {
  return dingzePost<{ status: ArtifactStatus; stale: string[] }>(
    'transition',
    values,
  );
}

export type UpstreamChange = {
  code: string;
  specId: string;
  name: string;
  reopened: boolean;
  from: { rev: number; payload: unknown; at: string } | null;
  to: { rev: number; payload: unknown; at: string } | null;
};

export async function getUpstreamChanges(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
) {
  return dingzeGet<{
    stale: boolean;
    staleReason: string | null;
    changes: UpstreamChange[];
  }>('upstreamChanges', { projectId, code });
}

export async function acknowledgeUpstream(
  _spaceName: string | undefined,
  values: { projectId: number; code: string; note?: string },
) {
  return dingzePost('acknowledgeUpstream', values);
}

export async function dismissOrgNotice(
  _spaceName: string | undefined,
  values: { projectId: number; code: string; note?: string },
) {
  return dingzePost('dismissOrgNotice', values);
}

export async function recordDissent(
  _spaceName: string | undefined,
  values: { projectId: number; code: string; content: string },
) {
  return dingzePost('recordDissent', values);
}

export type BoardArtifact = {
  code: string;
  status: ArtifactStatus;
  stale: boolean;
  staleReason: string | null;
  currentRev: number;
  updatedAt: string | null;
};

export type BoardProject = {
  id: number;
  name: string;
  year: number;
  spaceName: string;
  primaryExpression: 'house' | 'sixfold';
  projectRole: ProjectRole | null;
  enterprise: {
    id: number;
    name: string;
    shortName: string;
    status: 'active' | 'suspended';
  } | null;
  artifacts: BoardArtifact[];
};

export async function getConsultantBoard() {
  return dingzeGet<{ projects: BoardProject[] }>('consultantBoard');
}

export type ImportSource = {
  projectId: number;
  name: string;
  year: number;
  artifacts: {
    code: string;
    basis: { rev: number; locked: boolean; label: string };
    blocker: string | null;
    targetStatus: ArtifactStatus;
  }[];
};

export async function getImportSources(projectId: number, _spaceName?: string) {
  return dingzeGet<ImportSource[]>('importSources', { projectId });
}

export async function importArtifacts(
  _spaceName: string | undefined,
  values: { projectId: number; sourceProjectId: number; codes: string[] },
) {
  return dingzePost<{
    imported: string[];
    skipped: { code: string; reason: string }[];
  }>('importArtifacts', values);
}
