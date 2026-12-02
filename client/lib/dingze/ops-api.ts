import type {
  AccountKind,
  ArtifactStatus,
  MemberTier,
  ProjectRole,
  StartupState,
} from '@dingze/shared';

import { dingzeGet, dingzePost } from './http.js';

export const SYSTEM_ROLE_LABELS = {
  dz_consult_admin: '咨询管理员',
  dz_consultant: '咨询师',
  dz_ent_admin: '企业管理员',
  dz_ent_member: '企业成员',
  dz_ops: '运营管理员',
} as const;
export type SystemRole = keyof typeof SYSTEM_ROLE_LABELS;

export type DzUser = {
  id: string;
  username: string;
  nickname: string;
  email: string | null;
  phone: string | null;
  roles: SystemRole[];
  disabled?: boolean;
};

export type EnterpriseMember = DzUser & {
  kind: AccountKind;
  orgUnitId: number | null;
  disabled: boolean;
  mustChangePassword: boolean;
  createdAt: string | null;
};

export type EnterpriseStatus = 'active' | 'suspended';

export type Enterprise = {
  id: number;
  name: string;
  shortName: string;
  size: 'large' | 'sme';
  status: EnterpriseStatus;
  spaceName: string;
  createdAt: string;
  selfProjectOff?: boolean;
  trial?: boolean;
  adminCount?: number;
  pendingRegistrations?: number;
};

export type OpsProject = {
  id: number;
  name: string;
  year: number;
  scene: 'camp' | 'inhouse';
  service?: 'guided' | 'self';
  primaryExpression: 'house' | 'sixfold';
  keyProjectLevel: 1 | 2;
  scheduleScale: 'month' | 'quarter';
  status: 'active' | 'archived';
};

export type ProjectMember = {
  userId: string;
  projectRole: ProjectRole;
  orgUnitId: number | null;
  user: { id: string; username: string; nickname: string } | null;
};

export type OrgUnit = {
  id: number;
  name: string;
  kind: 'company' | 'department' | 'team';
  kindName?: string | null;
  sort: number;
  parentId: number | null;
  headId: string | null;
  headName?: string | null;
  duty?: string | null;
};

export type EnterpriseDetail = {
  enterprise: Enterprise;
  projects: (OpsProject & { members: ProjectMember[] })[];
  orgUnits: OrgUnit[];
  members: EnterpriseMember[];
  consultAdmins: EnterpriseMember[];
};

export type ProjectMembers = {
  projectId: number;
  enterpriseId: number;
  projectName: string;
  service: 'guided' | 'self';
  tier: MemberTier | null;
  assignable: ProjectRole[];
  members: {
    userId: string;
    projectRole: ProjectRole;
    orgUnitId: number | null;
    nickname: string;
    username: string;
  }[];
  candidates: {
    id: string;
    nickname: string;
    username: string;
    kind: AccountKind;
    orgUnitId: number | null;
  }[];
  orgUnits: { id: number; name: string; parentId: number | null }[];
};

export type AccountRow = {
  nickname: string;
  username: string;
  phone?: string;
  email?: string;
  dept?: string;
};
export type AccountResult = {
  ok: boolean;
  nickname: string;
  username: string;
  initialPassword?: string | null;
  existed?: boolean;
  error?: string;
};

export type CreatedAccount = { user: DzUser; initialPassword: string };

export type OpsBoardProject = {
  id: number;
  name: string;
  year: number;
  enterpriseId: number;
  campId?: number | null;
  stages: { key: string; name: string; locked: number; total: number }[];
  backlog: {
    stepDone: number;
    inReview: number;
    pendingConfirm: number;
    stale: number;
    comments: number;
  };
  lastActivityAt: string | null;
  usage: {
    turns: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    turns30: number;
    tokens30: number;
    users: number;
    lastAt: string | null;
  } | null;
};

export type OpsBoard = {
  enterprises: Pick<Enterprise, 'id' | 'name' | 'shortName' | 'status'>[];
  projects: OpsBoardProject[];
};

export type CampStatus = 'planning' | 'running' | 'closed';

export type Camp = {
  id: number;
  name: string;
  startDate: string | null;
  endDate: string | null;
  location: string | null;
  status: CampStatus;
  focusCodes: string[];
  note: string | null;
  projectCount?: number;
};

export type CampProject = {
  id: number;
  name: string;
  year: number;
  scene: 'camp' | 'inhouse';
  service: 'guided' | 'self';
  enterprise: { id: number; name: string; shortName: string };
  members: { userId: string; nickname: string; projectRole: ProjectRole }[];
  enterpriseMembers: number;
  startup: {
    key: 'org' | 'materials' | 'team';
    title: string;
    state: StartupState;
    detail: string;
    problems: string[];
  }[];
  stages: OpsBoardProject['stages'];
  focus: { code: string; status: ArtifactStatus }[];
  stuck: {
    stepDone: number;
    inReview: number;
    pendingConfirm: number;
    stale: number;
    comments: number;
  };
  exports: number;
  lockedTotal: number;
  lastActivityAt: string | null;
  usage: OpsBoardProject['usage'];
};

export type CampDetail = { camp: Camp; projects: CampProject[] };

export type CampEnrollResult = {
  ok: boolean;
  enterprise: string;
  projectId?: number;
  username?: string;
  initialPassword?: string | null;
  error?: string;
};

export const opsApi = {
  opsBoard: () => dingzeGet<OpsBoard>('opsBoard'),
  listEnterprises: (
    query: { q?: string; page?: number; pageSize?: number } = {},
  ) =>
    dingzeGet<(Enterprise & { projects?: OpsProject[] })[]>(
      'listEnterprises',
      query,
    ),
  enterpriseDetail: (enterpriseId: number) =>
    dingzeGet<EnterpriseDetail>('enterpriseDetail', { enterpriseId }),
  provisionEnterprise: (values: {
    name: string;
    shortName: string;
    size: 'large' | 'sme';
    consultantIds: string[];
    admin: {
      username: string;
      nickname: string;
      email?: string;
      phone?: string;
    };
  }) =>
    dingzePost<{
      enterprise: Enterprise;
      spaceName: string;
      admin: CreatedAccount | null;
    }>('provisionEnterprise', values),
  updateEnterprise: (
    values: { enterpriseId: number } & Partial<
      Pick<Enterprise, 'name' | 'shortName' | 'size' | 'status'>
    > & { allowSelfProject?: boolean },
  ) => dingzePost<Enterprise>('updateEnterprise', values),
  addEnterpriseMembers: (values: { enterpriseId: number; userIds: string[] }) =>
    dingzePost('addEnterpriseMembers', values),
  removeEnterpriseMember: (values: { enterpriseId: number; userId: string }) =>
    dingzePost('removeEnterpriseMember', values),
  setEnterpriseAdmin: (values: {
    enterpriseId: number;
    userId: string;
    admin: boolean;
  }) => dingzePost('setEnterpriseAdmin', values),
  setAccountDisabled: (values: {
    enterpriseId?: number;
    userId: string;
    disabled: boolean;
  }) =>
    dingzePost<{ ok: boolean; disabled: boolean }>(
      'setAccountDisabled',
      values,
    ),
  saveOrgUnit: (values: {
    enterpriseId: number;
    projectId?: number;
    id?: number;
    name: string;
    kind?: OrgUnit['kind'];
    kindName?: string | null;
    parentId?: number | null;
    headId?: string | null;
    headName?: string | null;
    duty?: string | null;
    sort?: number;
  }) => dingzePost<OrgUnit>('saveOrgUnit', values),
  importOrgUnits: (values: {
    enterpriseId: number;
    projectId?: number;
    rows: {
      name: string;
      parent?: string;
      kind?: string;
      kindName?: string | null;
      head?: string;
      duty?: string;
    }[];
  }) =>
    dingzePost<{ created: number; updated: number; changes: number }>(
      'importOrgUnits',
      values,
    ),
  setMemberDepartment: (values: {
    enterpriseId: number;
    userId: string;
    orgUnitId: number | null;
  }) => dingzePost<{ updated: number }>('setMemberDepartment', values),
  deleteOrgUnit: (values: {
    enterpriseId: number;
    projectId?: number;
    id: number;
  }) => dingzePost('deleteOrgUnit', values),
  listUsers: (query: { q?: string; role?: SystemRole } = {}) =>
    dingzeGet<DzUser[]>('listUsers', query),
  createUser: (values: {
    username: string;
    nickname: string;
    email?: string;
    phone?: string;
    systemRole: SystemRole;
    enterpriseId?: number;
    projectIds?: number[];
    orgUnitId?: number | null;
  }) => dingzePost<CreatedAccount>('createUser', values),
  createUsers: (values: {
    enterpriseId: number;
    projectIds?: number[];
    rows: AccountRow[];
  }) => dingzePost<{ results: AccountResult[] }>('createUsers', values),
  resetPassword: (values: { userId: string; enterpriseId?: number }) =>
    dingzePost<{ initialPassword: string }>('resetPassword', values),
  createProject: (
    values: Partial<OpsProject> & {
      enterpriseId: number;
      name: string;
      members?: { userId: string; projectRole: ProjectRole }[];
    },
  ) => dingzePost<OpsProject>('createProject', values),
  updateProject: (values: Partial<OpsProject> & { projectId: number }) =>
    dingzePost<OpsProject>('updateProject', values),
  createOwnProject: (values: {
    enterpriseId: number;
    name: string;
    year: number;
    members: { userId: string; projectRole: ProjectRole }[];
  }) => dingzePost<OpsProject>('createOwnProject', values),
  projectMembers: (projectId: number) =>
    dingzeGet<ProjectMembers>('projectMembers', { projectId }),
  setProjectMembers: (values: {
    projectId: number;
    members: { userId: string; projectRole: ProjectRole }[];
  }) => dingzePost('setProjectMembers', values),
  removeProjectMember: (values: { projectId: number; userId: string }) =>
    dingzePost('removeProjectMember', values),
  setProjectArchived: (values: { projectId: number; archived: boolean }) =>
    dingzePost<OpsProject & { invitesDisabled?: number }>(
      'setProjectArchived',
      values,
    ),
  deleteProject: (values: { projectId: number; confirmName: string }) =>
    dingzePost<{
      ok: boolean;
      removed: Record<string, number>;
      files: number;
      filesFailed: number;
    }>('deleteProject', values),
  listCamps: () => dingzeGet<Camp[]>('listCamps'),
  campDetail: (campId: number) =>
    dingzeGet<CampDetail>('campDetail', { campId }),
  saveCamp: (values: Partial<Camp> & { name: string }) =>
    dingzePost<Camp>('saveCamp', values),
  campEnroll: (values: {
    campId: number;
    year?: number;
    projectName?: string;
    consultantIds?: string[];
    rows: {
      name: string;
      shortName: string;
      size: 'large' | 'sme';
      adminNickname: string;
      adminUsername: string;
      adminPhone?: string;
    }[];
  }) => dingzePost<{ results: CampEnrollResult[] }>('campEnroll', values),
  campAttach: (values: { campId: number | null; projectIds: number[] }) =>
    dingzePost<{ updated: number }>('campAttach', values),
  campRemind: (values: { campId: number; projectIds?: number[] }) =>
    dingzePost<{ sent: number }>('campRemind', values),
  campInvites: (values: { campId: number; projectIds?: number[] }) =>
    dingzePost<{
      results: {
        projectId: number;
        enterprise: string;
        code: string;
        maxUses: number;
        expiresAt: string | null;
        created: boolean;
      }[];
    }>('campInvites', values),
  campClose: (values: {
    campId: number;
    projects: { projectId: number; service: 'guided' | 'self' }[];
  }) => dingzePost<{ updated: number }>('campClose', values),
};
