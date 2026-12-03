import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { QueryClientContext } from '@tanstack/react-query';
import {
  Component,
  type PropsWithChildren,
  type ReactNode,
  useContext,
} from 'react';
import { useNavigate } from 'react-router';

import { ChangePasswordForm } from '#components/dingze/change-password-form';
import { Button } from '#components/ui/button';
import { useAccountStatus } from '#lib/dingze/account-api';

class MissingAuthBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { missing: boolean }
> {
  state = { missing: false };
  static getDerivedStateFromError(error: unknown) {
    if (
      error instanceof Error &&
      error.message.includes('AuthenticationProvider is not mounted')
    ) {
      return { missing: true };
    }
    throw error;
  }
  override render() {
    if (this.state.missing) return this.props.fallback;
    return this.props.children;
  }
}

function ActiveAccountGate({ children }: PropsWithChildren) {
  const { client, session, refresh } = useAuthentication();
  const status = useAccountStatus();
  const navigate = useNavigate();

  if (!session?.user) return children;
  const account = status.data;
  if (!account?.disabled && !account?.mustChangePassword) return children;

  const handleSignOut = () => {
    void client
      .signOut()
      .then(() => refresh())
      .finally(() => {
        void navigate('/login', { replace: true });
      });
  };

  return (
    <main className='flex min-h-svh items-center justify-center bg-background p-6'>
      <div className='flex w-full max-w-md flex-col gap-5 rounded-2xl border bg-card p-6 shadow-sm'>
        <div className='font-heading text-lg font-bold text-brand'>
          自驱战略 · 定三责
        </div>
        {account.disabled ? (
          <>
            <div>
              <h1 className='font-heading text-xl font-bold text-brand'>
                账号已停用
              </h1>
              <p className='mt-2 text-sm leading-relaxed text-muted-foreground'>
                这个账号现在不能使用，已填的内容都还在。企业成员请联系本企业管理员恢复，企业管理员和咨询团队请联系平台运营。
              </p>
            </div>
            <Button
              variant='outline'
              className='self-start'
              onClick={handleSignOut}
            >
              退出登录
            </Button>
          </>
        ) : (
          <>
            <div>
              <h1 className='font-heading text-xl font-bold text-brand'>
                先改一下初始密码
              </h1>
              <p className='mt-2 text-sm leading-relaxed text-muted-foreground'>
                你现在用的是开通或重置时发给你的密码，改成只有自己知道的密码再继续。
              </p>
            </div>
            <ChangePasswordForm oldLabel='现在的密码（发给你的初始密码）' />
            <Button
              variant='link'
              className='self-start px-0 text-muted-foreground'
              onClick={handleSignOut}
            >
              换一个账号登录
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

/**
 * Post-login account status gate: blocks disabled accounts and forces initial-password
 * change before accessing business routes. Server independently enforces both rules.
 * Safely passes through in isolated shell unit tests mounted without QueryClientProvider
 * or AuthenticationProvider.
 */
export function AccountGate({ children }: PropsWithChildren) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) return children;
  return (
    <MissingAuthBoundary fallback={children}>
      <ActiveAccountGate>{children}</ActiveAccountGate>
    </MissingAuthBoundary>
  );
}
