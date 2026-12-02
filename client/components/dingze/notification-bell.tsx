import { Bell, CheckCheck, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '#components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#components/ui/popover';
import { Skeleton } from '#components/ui/skeleton';
import { errorMessage } from '#lib/dingze/errors';
import { formatTime } from '#lib/dingze/records';
import type { NotificationItem } from '#lib/dingze/records-api';
import {
  useMarkNotificationsRead,
  useMyNotifications,
} from '#lib/dingze/records-queries';
import { cn } from '#lib/utils';

/** 站内通知：待复核、待确认、退回、定版、上游已变更和项目分派，点击直达对应成果。 */
export function NotificationBell({ className }: { className?: string }) {
  const notifications = useMyNotifications();
  const markRead = useMarkNotificationsRead();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const unread = notifications.data?.unread ?? 0;
  const items = notifications.data?.items ?? [];

  const openItem = (item: NotificationItem) => {
    if (!item.readAt) markRead.mutate({ ids: [item.id] });
    setOpen(false);
    void navigate(item.link);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            aria-label={unread ? `通知（${unread} 条未读）` : '通知'}
            className={cn('relative', className)}
          >
            <Bell />
            {unread ? (
              <span className='dz-animate-pop absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-bold text-white tabular-nums'>
                {unread > 99 ? '99+' : unread}
              </span>
            ) : null}
          </Button>
        }
      />
      <PopoverContent
        align='end'
        className='w-96 max-w-[calc(100vw-1rem)] gap-0 p-0'
      >
        <div className='flex items-center justify-between border-b px-3 py-2'>
          <span className='font-semibold'>
            通知
            {unread > 0 ? (
              <span className='ml-1.5 text-xs font-normal text-muted-foreground tabular-nums'>
                {unread} 条未读
              </span>
            ) : null}
          </span>
          {unread > 0 ? (
            <Button
              variant='ghost'
              size='sm'
              disabled={markRead.isPending}
              onClick={() => markRead.mutate({ all: true })}
            >
              <CheckCheck /> {markRead.isPending ? '标记中…' : '全部已读'}
            </Button>
          ) : null}
        </div>
        {notifications.isLoading ? (
          <div className='flex flex-col gap-2 p-3'>
            <Skeleton className='h-14 rounded-lg' />
            <Skeleton className='h-14 rounded-lg' />
          </div>
        ) : notifications.error ? (
          <div className='flex flex-col items-center gap-2 px-4 py-6 text-center text-sm'>
            <p className='text-destructive'>
              {errorMessage(notifications.error)}
            </p>
            <Button
              size='sm'
              variant='outline'
              disabled={notifications.isFetching}
              onClick={() => void notifications.refetch()}
            >
              <RefreshCw
                className={cn(notifications.isFetching && 'animate-spin')}
              />{' '}
              重试
            </Button>
          </div>
        ) : (
          <ul className='max-h-[60vh] overflow-y-auto'>
            {items.map((item) => (
              <li key={item.id} className='border-b last:border-b-0'>
                <button
                  type='button'
                  onClick={() => openItem(item)}
                  className='flex w-full flex-col gap-0.5 px-3 py-2.5 text-left transition-colors duration-(--duration-instant) ease-(--ease-snappy) hover:bg-muted active:bg-muted/80'
                >
                  <span className='flex items-center gap-2'>
                    {!item.readAt ? (
                      <span
                        aria-label='未读'
                        className='size-2 shrink-0 rounded-full bg-destructive'
                      />
                    ) : null}
                    <span
                      className={cn('text-sm', !item.readAt && 'font-semibold')}
                    >
                      {item.title}
                    </span>
                  </span>
                  <span className='line-clamp-2 text-xs text-muted-foreground'>
                    {item.content}
                  </span>
                  <span className='text-[11px] text-muted-foreground'>
                    {item.projectName} · {formatTime(item.createdAt)}
                  </span>
                </button>
              </li>
            ))}
            {items.length === 0 ? (
              <li className='px-3 py-8 text-center text-sm text-muted-foreground'>
                暂无通知
              </li>
            ) : null}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
