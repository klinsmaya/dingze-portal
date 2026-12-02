import type { ReactNode } from 'react';

import { AuthPage } from '../../pages/auth/shared.js';

export const CUSTOMER_FLOW = [
  '准备资料',
  '战略解码',
  '目标分解',
  '计划制定',
  '交付成果',
] as const;

export function BrandWordmark() {
  return (
    <span className='inline-flex items-baseline gap-2 font-heading text-lg font-bold tracking-tight text-brand'>
      <span>自驱战略</span>
      <span className='text-xs font-medium text-muted-foreground'>
        定三责 · v3
      </span>
    </span>
  );
}

export function AuthLayout({
  title,
  description,
  footer,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AuthPage title={title} description={description ?? ''}>
      <div className='flex flex-col gap-4'>
        {children}
        {footer ? (
          <div className='pt-2 text-center text-sm'>{footer}</div>
        ) : null}
      </div>
    </AuthPage>
  );
}
