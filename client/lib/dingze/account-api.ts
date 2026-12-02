import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useQuery } from '@tanstack/react-query';

import { dingzeGet, dingzePost } from './http.js';

export type AccountStatus = {
  disabled: boolean;
  mustChangePassword: boolean;
  roles?: string[];
  user?: {
    id: string;
    name: string;
    username: string | null;
    email: string | null;
  } | null;
};

export const accountApi = {
  status: () => dingzeGet<AccountStatus>('accountStatus'),
  changePassword: (values: { oldPassword: string; newPassword: string }) =>
    dingzePost<{ ok: boolean }>('changePassword', values),
};

export const ACCOUNT_STATUS_KEY = ['dingze', 'account-status'] as const;

export function useAccountStatus() {
  const { session, isPending } = useAuthentication();
  const userId = session?.user?.id;
  const status = useQuery({
    queryKey: [...ACCOUNT_STATUS_KEY, userId],
    queryFn: accountApi.status,
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return {
    data: status.data,
    isLoading: isPending || (Boolean(userId) && status.isLoading),
  };
}

export function useCurrentUser() {
  const { session, isPending } = useAuthentication();
  const user = session?.user;
  return {
    id: user?.id ?? null,
    name: user?.name ?? user?.email ?? '',
    username:
      (user as { username?: string | null } | undefined)?.username ?? null,
    email: user?.email ?? null,
    isLoading: isPending,
  };
}
