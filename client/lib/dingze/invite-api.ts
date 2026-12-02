import { resolveAppUrl } from '@nocobase/app-client';

import type { ProjectRole } from '@dingze/shared';

import { dingzeGet, dingzePost } from './http.js';

export type InviteScope = {
  enterprise: string;
  project: string | null;
  role: string | null;
  dept: string | null;
  autoApprove: boolean;
};

export type Invite = {
  id: number;
  code: string;
  projectId: number | null;
  projectName: string | null;
  projectRole: ProjectRole | null;
  projectArchived?: boolean;
  orgUnitId: number | null;
  orgUnitName: string | null;
  maxUses: number;
  used: number;
  expiresAt: string | null;
  status: 'active' | 'disabled';
  note: string | null;
  autoApprove: boolean;
  createdBy: string | null;
  createdAt: string;
};

export type RegistrationStatus = 'pending' | 'approved' | 'rejected';

export type Registration = {
  id: number;
  inviteId: number;
  nickname: string;
  username: string;
  phone: string | null;
  email: string | null;
  remark: string | null;
  status: RegistrationStatus;
  reason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

export type InviteInput = {
  enterpriseId: number;
  id?: number;
  projectId?: number | null;
  orgUnitId?: number | null;
  maxUses?: number;
  expiresAt?: string | null;
  status?: 'active' | 'disabled';
  note?: string;
  autoApprove?: boolean;
};

export const inviteApi = {
  checkInvite: (code: string) =>
    dingzeGet<InviteScope>('checkInvite', { code }),
  register: (values: {
    code: string;
    nickname: string;
    username: string;
    password: string;
    phone?: string;
    email?: string;
    remark?: string;
  }) =>
    dingzePost<{
      status: 'pending' | 'approved';
      enterprise: string;
      projectId: number | null;
    }>('registerWithInvite', values),
  registrationStatus: (account: string) =>
    dingzeGet<{ status: 'pending' | 'rejected' | 'none' }>(
      'registrationStatus',
      { account },
    ),
  listInvites: (enterpriseId: number) =>
    dingzeGet<{ invites: Invite[]; registrations: Registration[] }>(
      'listInvites',
      { enterpriseId },
    ),
  saveInvite: (values: InviteInput) => dingzePost<Invite>('saveInvite', values),
  reviewRegistration: (values: {
    enterpriseId: number;
    id: number;
    approve: boolean;
    reason?: string;
  }) =>
    dingzePost<{ status: RegistrationStatus }>('reviewRegistration', values),
};

export function inviteLink(code: string): string {
  const path = resolveAppUrl(`/register?code=${encodeURIComponent(code)}`);
  return path.startsWith('http') ? path : `${window.location.origin}${path}`;
}

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return '至少 8 位';
  if (password.length > 64) return '不能超过 64 位';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return '要同时包含字母和数字';
  }
  return null;
}

export const trialApi = {
  signUp: (values: {
    enterpriseName: string;
    nickname: string;
    phone: string;
    password: string;
    agree: boolean;
    website?: string;
  }) =>
    dingzePost<{ username: string; projectId: number }>('trialSignUp', values),
};
