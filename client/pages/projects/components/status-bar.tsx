import {
  CircleAlert,
  CircleCheck,
  GitCompareArrows,
  MessageSquareText,
  TriangleAlert,
} from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Kbd } from '#components/ui/kbd';
import { cn } from '#lib/utils';

/** Bottom status line of the workspace: checks, comments, 修订 state and the two or three shortcuts that matter here. */
export function StatusBar({
  errors,
  warnings,
  openComments,
  revisionOn,
  revisionLabel,
  selected,
  hints,
  onIssues,
  summary,
  optional = false,
}: {
  /** A P1 table that can be skipped: open gaps are not 必须改. */
  optional?: boolean;
  summary?: { tone: 'ok' | 'warn' | 'muted'; text: string }[];
  errors: number;
  warnings: number;
  openComments: number;
  revisionOn: boolean;
  revisionLabel?: string;
  /** The two or three shortcuts that matter here. */
  hints: [string, string][];
  selected: string | null;
  onIssues: () => void;
}) {
  return (
    <div
      role='status'
      aria-live='polite'
      className='flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t bg-card px-4 py-1.5 text-xs'
    >
      {summary?.map((s) => (
        <span
          key={s.text}
          className='flex items-center gap-1 font-medium'
          style={{
            color:
              s.tone === 'ok'
                ? 'var(--dz-ok)'
                : s.tone === 'warn'
                  ? 'var(--dz-warn)'
                  : undefined,
          }}
        >
          {s.tone === 'ok' ? (
            <CircleCheck className='size-3.5' />
          ) : s.tone === 'warn' ? (
            <TriangleAlert className='size-3.5' />
          ) : null}
          {s.text}
        </span>
      ))}
      <button
        type='button'
        onClick={onIssues}
        className={cn(
          'flex items-center gap-1',
          errors
            ? optional
              ? 'text-[color:var(--dz-warn)]'
              : 'text-destructive'
            : 'text-status-done-foreground',
        )}
      >
        {errors ? (
          <CircleAlert className='size-3.5' />
        ) : (
          <CircleCheck className='size-3.5' />
        )}
        {errors
          ? optional
            ? `可选表 · 做完还差 ${errors} 处`
            : `${errors} 处必须改`
          : '校验通过'}
        {warnings ? (
          <span className='text-muted-foreground'>· {warnings} 条建议</span>
        ) : null}
      </button>
      {/* 只显示状态，开关在表头（开营前 UX 改版 F6）。 */}
      <span className='flex items-center gap-1 text-muted-foreground'>
        <MessageSquareText
          className='size-3.5'
          style={{ color: openComments ? 'var(--dz-comment)' : undefined }}
        />
        批注 {openComments} 未解决
      </span>
      <span
        className={cn(
          'flex items-center gap-1',
          revisionOn ? 'font-semibold' : 'text-muted-foreground',
        )}
        style={revisionOn ? { color: 'var(--dz-changed)' } : undefined}
      >
        <GitCompareArrows className='size-3.5' /> 修订{' '}
        {revisionOn
          ? `开${revisionLabel ? ` · 对比 ${revisionLabel}` : ''}`
          : '关'}
      </span>
      {selected ? (
        <span className='hidden max-w-64 truncate text-muted-foreground sm:inline'>
          选中：{selected}
        </span>
      ) : null}
      <span className='ml-auto hidden items-center gap-2 text-muted-foreground lg:flex'>
        {hints.map(([keys, what]) => (
          <span key={keys} className='flex items-center gap-1'>
            <Kbd>{keys}</Kbd> {what}
          </span>
        ))}
        <span className='flex items-center gap-1'>
          <Kbd>?</Kbd> 全部快捷键
        </span>
      </span>
    </div>
  );
}

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: '通用',
    items: [
      ['Ctrl / ⌘ + S', '保存'],
      ['Ctrl / ⌘ + Z', '撤销'],
      ['Ctrl / ⌘ + Shift + Z 或 Ctrl + Y', '重做'],
      ['Ctrl / ⌘ + Shift + E', '修订开关（对比任意一版）'],
      ['Ctrl / ⌘ + Alt + M', '给选中的格子 / 行写批注'],
      ['?', '打开这个面板'],
      ['Esc', '关闭浮层，焦点回到原处'],
    ],
  },
  {
    group: '表格',
    items: [
      ['Tab / Shift + Tab', '下一格 / 上一格'],
      ['Alt + Shift + ↑ / ↓', '当前行上移 / 下移'],
      ['Alt + Shift + Backspace', '删除当前行（可撤销）'],
    ],
  },
  {
    group: '思维导图 / 树形表（路径、WBS）',
    items: [
      ['F2 或双击', '编辑节点'],
      ['Tab', '新增下级'],
      ['Enter', '新增同级'],
      ['Alt + Shift + ← / →', '升一级 / 降一级'],
      ['Alt + Shift + ↑ / ↓', '上移 / 下移'],
      ['Shift + F10', '移动到…（拖动的替代）'],
      ['Delete', '删除（可撤销）'],
    ],
  },
];

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>快捷键</DialogTitle>
          <DialogDescription>
            Mac 上 Ctrl 换成 ⌘、Alt 换成 ⌥。光标在输入框里时，只响应
            Enter、Tab、Esc 和撤销。
          </DialogDescription>
        </DialogHeader>
        <div className='flex max-h-[60vh] flex-col gap-4 overflow-y-auto'>
          {SHORTCUTS.map((g) => (
            <section key={g.group}>
              <h3 className='mb-1 text-xs font-semibold text-muted-foreground'>
                {g.group}
              </h3>
              <ul className='flex flex-col gap-1 text-sm'>
                {g.items.map(([keys, what]) => (
                  <li
                    key={keys}
                    className='flex items-center justify-between gap-3'
                  >
                    <span>{what}</span>
                    <Kbd>{keys}</Kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
