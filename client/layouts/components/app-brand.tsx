import { useTranslation } from '@nocobase/i18n/client';
import type { ReactElement } from 'react';
import { Link } from 'react-router';

export interface AppBrandProps {
  readonly compact?: boolean;
}

/**
 * Unified Dingze brand seal and wordmark shared across the application shell
 * and matching the project workspace topbar (金印「责」+「自驱战略 · 定三责」).
 */
export function AppBrand(inputProps: AppBrandProps): ReactElement {
  const { t } = useTranslation();
  const { compact = false } = inputProps;

  return (
    <Link
      aria-label={t('navigation.brandHome', {
        defaultValue: '自驱战略 · 定三责首页',
      })}
      className='flex min-w-0 items-center gap-2.5 text-foreground'
      to='/'
    >
      <span
        aria-hidden
        className='inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-gold/40 bg-brand font-heading text-lg font-bold text-gold shadow-xs dark:border-gold/30 dark:bg-gold dark:text-brand-foreground'
      >
        责
      </span>
      {compact ? null : (
        <span className='flex min-w-0 flex-col leading-tight'>
          <span className='truncate font-heading text-[15px] font-bold tracking-wide text-brand dark:text-foreground'>
            自驱战略 · 定三责
          </span>
          <span className='truncate text-[11px] text-muted-foreground'>
            企业战略咨询平台
          </span>
        </span>
      )}
    </Link>
  );
}
