import { Check, Copy } from 'lucide-react';
import type { ReactNode } from 'react';

import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { cn } from '#lib/utils';

/**
 * Smooth height+opacity disclosure container built on CSS Grid `0fr → 1fr`.
 * Keeps DOM layout fluid without JS height measurement, respects `prefers-reduced-motion`,
 * and avoids sudden 0ms mount/unmount jumps for inline panels and sections.
 */
export function SmoothCollapse({
  open,
  children,
  className,
  contentClassName,
  unmountWhenClosed = false,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  unmountWhenClosed?: boolean;
}) {
  return (
    <div
      data-slot='smooth-collapse'
      data-open={open ? '' : undefined}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-(--duration-normal) ease-(--ease-out) motion-reduce:transition-none',
        open
          ? 'grid-rows-[1fr] opacity-100'
          : 'pointer-events-none grid-rows-[0fr] opacity-0',
        className,
      )}
    >
      <div className={cn('min-h-0 overflow-hidden', contentClassName)}>
        {unmountWhenClosed && !open ? null : children}
      </div>
    </div>
  );
}

/**
 * Uniform error alert with an optional one-click retry action so users are never stranded
 * on a dead-end error message.
 */
export function ErrorAlert({
  title = '加载失败',
  description,
  onRetry,
  retrying = false,
  action,
  className,
}: {
  title?: string;
  description: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Alert variant='destructive' className={cn('dz-animate-enter', className)}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className='flex flex-wrap items-center gap-3'>
        <span className='min-w-0 flex-1'>{description}</span>
        {onRetry ? (
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={retrying}
            onClick={onRetry}
            className='shrink-0 bg-background/80 text-foreground hover:bg-background'
          >
            {retrying ? '重试中…' : '重试'}
          </Button>
        ) : null}
        {action}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Animated Copy <-> Check icon morph for copy buttons across the app.
 */
export function CopyIconSwap({
  copied,
  className,
}: {
  copied: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'relative inline-flex size-4 items-center justify-center',
        className,
      )}
      aria-hidden
    >
      <Copy
        className={cn(
          'size-full transition-[opacity,scale] duration-(--duration-fast) ease-(--ease-snappy)',
          copied ? 'scale-50 opacity-0' : 'scale-100 opacity-100',
        )}
      />
      <Check
        className={cn(
          'absolute inset-0 size-full text-[color:var(--dz-ok)] transition-[opacity,scale] duration-(--duration-fast) ease-(--ease-spring)',
          copied ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
        )}
      />
    </span>
  );
}
