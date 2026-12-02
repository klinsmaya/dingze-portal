import { useAccountStatus } from './account-api.js';

/**
 * The account's NocoBase 3 permission set keys (`root`, `dz_ops`, `dz_consult_admin`,
 * `dz_consultant`, `dz_ent_admin`, `dz_ent_member`).
 */
export function useSystemRoles(): { roles: string[]; isLoading: boolean } {
  const status = useAccountStatus();
  return {
    roles: status.data?.roles ?? [],
    isLoading: status.isLoading,
  };
}
