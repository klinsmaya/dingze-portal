import {
  Map as MapIcon,
  BookOpen,
  Waypoints,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Combine,
  CornerDownRight,
  Download,
  Ellipsis,
  Eye,
  FolderInput,
  GitCompareArrows,
  History,
  IndentDecrease,
  IndentIncrease,
  Keyboard,
  LassoSelect,
  Loader2,
  Maximize,
  MessageSquarePlus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Split,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router';

import { Button } from '#components/ui/button';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#components/ui/popover';
import { formatTime } from '#lib/dingze/records';
import { type RouteSub, routePath } from '#lib/dingze/route';
import { cn } from '#lib/utils';

import type { EditorChrome } from './edit-session';

// The workspace header: two rows over the canvas (where you are · title with its few controls); a third row of
// structure tools appears only for 思维导图 / 树形表.

/** 本表小节：左栏收起（窄屏）时，在位置行给一个下拉，代替左栏里的小节列表。 */
export function SubsMenu({
  projectId,
  items,
}: {
  projectId: number;
  items: RouteSub[];
}) {
  const navigate = useNavigate();
  const at = items.findIndex((i) => i.current);
  const done = items.filter((i) => i.done).length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className='group/subs flex h-6 min-w-0 shrink-0 items-center gap-1 rounded-full border px-2 text-xs text-muted-foreground transition-colors duration-(--duration-fast) ease-(--ease-snappy) hover:bg-muted hover:text-foreground'>
        <span className='truncate'>
          本表小节{at >= 0 ? `：${items[at].short}` : ''}
        </span>
        <span className='tabular-nums'>
          {done}/{items.length}
        </span>
        <ChevronDown className='size-3 transition-transform duration-(--duration-normal) ease-(--ease-out) group-data-popup-open/subs:rotate-180' />
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='w-56'>
        {items.map((item, i) => (
          <DropdownMenuItem
            key={item.key}
            disabled={!item.to}
            onClick={() => {
              if (item.to) void navigate(routePath(projectId, item.to));
            }}
            className={cn('gap-2', item.current && 'font-semibold')}
          >
            <span className='w-4 text-center text-xs text-muted-foreground'>
              {item.done ? <Check className='size-3.5' /> : i + 1}
            </span>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The 收起 / 展开 button for the right panel, rendered into the top bar. */
export function PanelToggle({
  slot,
  open,
  onToggle,
  count,
}: {
  slot: HTMLElement | null;
  open: boolean;
  onToggle: () => void;
  count: number;
}) {
  if (!slot) return null;
  return createPortal(
    <button
      type='button'
      onClick={onToggle}
      aria-label={open ? '收起右栏' : '展开右栏（对话、批注、修改）'}
      aria-expanded={open}
      title={open ? '收起右栏' : '展开右栏'}
      className='relative flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-[background-color,scale,color] duration-(--duration-fast) ease-(--ease-snappy) hover:bg-muted hover:text-foreground active:scale-95'
    >
      {open ? (
        <PanelRightClose className='size-5' />
      ) : (
        <PanelRightOpen className='size-5' />
      )}
      {!open && count ? (
        <span
          className='dz-animate-pop absolute -top-0.5 -right-0.5 rounded-full px-1 text-[10px] font-bold text-white tabular-nums'
          style={{ background: 'var(--dz-comment)' }}
        >
          {count}
        </span>
      ) : null}
    </button>,
    slot,
  );
}

/** 标题行的“书中方法”：唯一入口，点开右栏（这张表怎么填、本步目的、完成检查都在那里）。 */
export function MethodButton({
  text,
  active,
  onClick,
}: {
  text: string | null;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant={active ? 'secondary' : 'ghost'}
      size='sm'
      onClick={onClick}
      aria-pressed={active}
      title={text ?? '这张表怎么填'}
    >
      <BookOpen /> 书中方法
    </Button>
  );
}

export type MoreMenuProps = {
  revision: { on: boolean; can: boolean; toggle: () => void };
  comments: { open: number; onOpen: () => void };
  selecting: boolean;
  onLasso: () => void;
  onHistory: () => void;
  onExport: () => void;
  canExport?: boolean;
  /** 示例企业同一张表的地址（新窗口打开）。 */
  sample: string | null;
  onShortcuts: () => void;
};

/** 标题行右侧的“更多”：修订、批注、圈选、历史、导出、看示例、快捷键，各只在这里有一个入口。 */
export function MoreMenu({
  revision,
  comments,
  selecting,
  onLasso,
  onHistory,
  onExport,
  canExport = true,
  sample,
  onShortcuts,
}: MoreMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant='outline'
            size='sm'
            aria-label='更多'
            title='修订、批注、历史、导出、快捷键'
          />
        }
      >
        <Ellipsis />
        {comments.open ? (
          <span
            className='rounded-full px-1.5 text-[11px] font-bold text-white'
            style={{ background: 'var(--dz-comment)' }}
          >
            {comments.open}
          </span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-64'>
        <DropdownMenuCheckboxItem
          checked={revision.on}
          disabled={!revision.can}
          onCheckedChange={() => revision.toggle()}
        >
          <GitCompareArrows /> 修订：和某一版对比
          <DropdownMenuShortcut>⌘⇧E</DropdownMenuShortcut>
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem onClick={comments.onOpen}>
          <MessageSquarePlus /> 批注
          {comments.open ? (
            <span className='text-xs text-muted-foreground'>
              {comments.open} 条未解决
            </span>
          ) : null}
          <DropdownMenuShortcut>⌘⌥M</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onLasso}>
          <LassoSelect /> {selecting ? '结束圈选' : '圈选多处一起批注'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onHistory}>
          <History /> 历史版本
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canExport}
          onClick={onExport}
          title={!canExport ? '保存过一次后才能导出' : undefined}
        >
          <Download /> 导出…
          {!canExport ? (
            <span className='ml-auto text-xs text-muted-foreground'>
              保存后可用
            </span>
          ) : null}
        </DropdownMenuItem>
        {sample ? (
          <DropdownMenuItem
            render={<Link to={sample} target='_blank' rel='noopener' />}
          >
            <Eye /> 看示例企业的这张表
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onShortcuts}>
          <Keyboard /> 快捷键
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type HeaderState = {
  tone: 'act' | 'wait' | 'done' | 'warn' | 'neutral';
  text: string;
  /** Longer text in a popover (退回原因、上游变化). */
  detail?: string | null;
  /** Link text for the popover, e.g. 查看原因 / 说明. */
  detailLabel?: string;
  /** Buttons under the detail (e.g. 组织已变更 → 不需要重开). */
  actions?: ReactNode;
};

const TONE: Record<HeaderState['tone'], string> = {
  act: 'text-[color:var(--dz-cus)]',
  wait: 'text-muted-foreground',
  done: 'text-[color:var(--dz-ok)]',
  warn: 'text-destructive',
  neutral: 'text-muted-foreground',
};

/** Row 1: where you are, and the table's state and save state (自动保存：只有状态字，没有按钮；Ctrl+S 仍可用). */
export function WhereRow({
  crumbs,
  subs,
  links,
  next,
  states,
  savedAt,
  rev,
  unsaved,
  saving,
  saveFailed,
  onRetrySave,
}: {
  crumbs: string[];
  /** 左栏收起时的“本表小节”下拉。 */
  subs?: ReactNode;
  /** 上下游按钮（上游输入、上游已变更、下游影响），放在状态旁。 */
  links?: ReactNode;
  /** 本表交出去后的下一张（一个小链接，不再占整行）。 */
  next?: ReactNode;
  states: HeaderState[];
  savedAt: string | null;
  rev: number;
  unsaved: number;
  saving: boolean;
  saveFailed?: boolean;
  onRetrySave?: () => void;
}) {
  return (
    <div className='flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
      <nav
        aria-label='位置'
        className='flex min-w-[16rem] flex-1 items-center gap-1 text-muted-foreground'
      >
        {crumbs.map((c, i) => (
          <span key={`${c}-${i}`} className='flex min-w-0 items-center gap-1'>
            {i > 0 ? <ChevronRight className='size-3 shrink-0' /> : null}
            <span
              className={cn(
                'truncate',
                i === crumbs.length - 1 && 'text-foreground',
              )}
            >
              {c}
            </span>
          </span>
        ))}
        {subs}
      </nav>
      <div className='flex shrink-0 items-center gap-2' role='status'>
        {states.map((s) => (
          <span key={s.text} className='flex items-center gap-1.5'>
            {s.detail ? (
              <Popover>
                <PopoverTrigger
                  className={cn(
                    'flex items-center gap-1 font-semibold underline-offset-2 hover:underline',
                    TONE[s.tone],
                  )}
                >
                  <span className='size-1.5 rounded-full bg-current' /> {s.text}{' '}
                  · {s.detailLabel ?? '查看原因'}
                </PopoverTrigger>
                <PopoverContent
                  align='end'
                  className='max-w-sm text-sm whitespace-pre-line'
                >
                  {s.detail}
                </PopoverContent>
              </Popover>
            ) : (
              <span
                className={cn(
                  'flex items-center gap-1 font-semibold',
                  TONE[s.tone],
                )}
              >
                <span className='size-1.5 rounded-full bg-current' /> {s.text}
              </span>
            )}
            {/* 处理按钮（看上游改了什么、影响清单、不需要重开）直接放在提示旁边，不藏进弹层。 */}
            {s.actions ? (
              <span className='flex items-center gap-1 [&_button]:h-6 [&_button]:px-2 [&_button]:text-xs'>
                {s.actions}
              </span>
            ) : null}
          </span>
        ))}
        {links}
        {next}
        {saveFailed && onRetrySave ? (
          <span className='flex items-center gap-1.5 text-destructive'>
            自动保存失败
            <button
              type='button'
              onClick={onRetrySave}
              className='rounded border border-destructive/40 px-1.5 py-px text-[11px] font-semibold transition-colors duration-(--duration-fast) hover:bg-destructive/10'
            >
              重试
            </button>
          </span>
        ) : (
          <span
            className='inline-flex items-center gap-1 text-muted-foreground tabular-nums transition-colors duration-(--duration-fast)'
            title={
              unsaved ? '停笔后自动保存；Ctrl / ⌘ + S 立刻保存' : undefined
            }
          >
            {saving ? <Loader2 className='size-3 animate-spin' /> : null}
            {saving
              ? '保存中…'
              : unsaved
                ? `${unsaved} 处未保存 · 稍后自动保存`
                : savedAt
                  ? `已保存 ${formatTime(savedAt).slice(-5)}`
                  : '还没保存过'}
            {rev && !unsaved && !saving ? ` · v${rev}` : ''}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Row 2: book title of the current view, then on the right the view switch, 撤销 / 重做, 书中方法, the 更多 menu
 * and the one next action. A locked table keeps only the title.
 */
export function TitleRow({
  title,
  chip,
  chrome,
  edit,
  method,
  more,
  actions,
  links,
  locked = false,
}: {
  title: string;
  chip: string;
  /** 还没解锁的表：只留标题和流程位。 */
  locked?: boolean;
  /** 上下游按钮，紧跟表号。 */
  links?: ReactNode;
  chrome: EditorChrome | null;
  /** 撤销 / 重做；不能改的表不显示。 */
  edit?: {
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
  } | null;
  method?: ReactNode;
  more?: MoreMenuProps | null;
  actions: ReactNode;
}) {
  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
      {/* 标题先缩（省略号），控件不够放才换行。 */}
      <h1
        className='min-w-0 flex-1 basis-[9rem] truncate font-heading text-xl font-bold text-brand'
        title={title}
      >
        《{title}》
      </h1>
      <span className='hidden shrink-0 rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground 2xl:inline'>
        {chip}
      </span>
      {links}
      {locked ? null : (
        <div className='ml-auto flex flex-wrap items-center gap-2'>
          {chrome?.views && chrome.views.length > 1 ? (
            <div
              role='radiogroup'
              aria-label='展示方式'
              className='flex rounded-lg border p-0.5'
            >
              {chrome.views.map((v) => (
                <button
                  key={v.key}
                  type='button'
                  role='radio'
                  aria-checked={chrome.view === v.key}
                  onClick={() => chrome.setView?.(v.key)}
                  className={cn(
                    'flex h-7 items-center gap-1 rounded-md px-2.5 text-sm transition-[color,background-color,scale] duration-(--duration-fast) ease-(--ease-snappy) active:scale-[0.98]',
                    chrome.view === v.key
                      ? 'bg-brand font-semibold text-brand-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {v.icon}
                  {v.label}
                </button>
              ))}
            </div>
          ) : null}
          {chrome?.variants && chrome.variants.length > 1 ? (
            <NativeSelect
              size='sm'
              aria-label='版式'
              value={chrome.variant}
              onChange={(e) => chrome.setVariant?.(e.target.value)}
              className='w-auto'
            >
              {chrome.variants.map((v) => (
                <NativeSelectOption key={v.key} value={v.key}>
                  {v.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : null}
          {edit ? (
            <div
              role='group'
              aria-label='撤销与重做'
              className='flex items-center'
            >
              <ToolButton
                label='撤销'
                shortcut='Ctrl+Z'
                icon={<Undo2 />}
                onClick={edit.onUndo}
                disabled={!edit.canUndo}
                disabledReason='暂无可撤销的操作'
              />
              <ToolButton
                label='重做'
                shortcut='Ctrl+Shift+Z'
                icon={<Redo2 />}
                onClick={edit.onRedo}
                disabled={!edit.canRedo}
                disabledReason='暂无可重做的操作'
              />
            </div>
          ) : null}
          {method}
          {more ? <MoreMenu {...more} /> : null}
          {actions}
        </div>
      )}
    </div>
  );
}

export type InputItem = {
  code: string;
  name: string;
  state: string;
  tone: 'done' | 'doing' | 'todo' | 'warn';
  to: string;
};

const INPUT_TONE: Record<InputItem['tone'], string> = {
  done: 'text-[color:var(--dz-ok)]',
  doing: 'text-[color:var(--dz-cus)]',
  todo: 'text-muted-foreground',
  warn: 'text-[color:var(--dz-warn)]',
};

/**
 * 上下游（2026-10-16 页头规整）：上游输入、上游已变更、下游影响合成一个按钮，按钮上只放一个状态，
 * 点开再看每张上游表的状态、变化原因和处理入口。
 */
export function LinksButton({
  inputs,
  stale,
  downstream,
}: {
  inputs: InputItem[];
  /** 本表的上游已变更：原因、已定版与否、看上游改了什么。 */
  stale: { reason: string; advice: string; onView: () => void } | null;
  /** 引用本表的下游：总数、其中待核对的张数、打开影响清单。 */
  downstream: { total: number; waiting: number; onOpen: () => void } | null;
}) {
  if (!inputs.length && !downstream?.total) return null;
  const pending = inputs.filter(
    (i) => i.tone === 'todo' || i.tone === 'doing',
  ).length;
  const [tone, text] = stale
    ? ['warn', '上游已变更']
    : pending
      ? ['todo', `上游 ${pending} 张未定版`]
      : inputs.length
        ? ['done', `上游 ${inputs.length} 张已定版`]
        : ['todo', '无上游'];
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          'group/links flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors duration-(--duration-fast) ease-(--ease-snappy) hover:bg-muted',
          stale || downstream?.waiting
            ? 'border-[color:var(--dz-warn)]/50'
            : '',
        )}
        title='上游输入与下游影响'
      >
        <Waypoints className='size-3.5 text-muted-foreground' />
        <span
          className={cn(
            'size-1.5 rounded-full bg-current',
            INPUT_TONE[tone as InputItem['tone']],
          )}
        />
        <span className={INPUT_TONE[tone as InputItem['tone']]}>{text}</span>
        {downstream?.waiting ? (
          <span className='text-[color:var(--dz-warn)]'>
            · 下游 {downstream.waiting} 张待核对
          </span>
        ) : null}
        <ChevronDown className='size-3 text-muted-foreground transition-transform duration-(--duration-normal) ease-(--ease-out) group-data-popup-open/links:rotate-180' />
      </PopoverTrigger>
      <PopoverContent
        align='start'
        className='w-[26rem] max-w-[92vw] p-0 text-sm'
      >
        {stale ? (
          <div className='border-b bg-[color:var(--dz-warn)]/8 px-4 py-3'>
            <div className='font-semibold text-[color:var(--dz-warn)]'>
              上游已变更
            </div>
            <p className='mt-1 text-xs text-muted-foreground'>{stale.reason}</p>
            <p className='mt-1 text-xs text-muted-foreground'>{stale.advice}</p>
            <Button size='sm' className='mt-2' onClick={stale.onView}>
              看上游改了什么
            </Button>
          </div>
        ) : null}
        <div className='px-4 py-3'>
          <div className='mb-1.5 text-xs font-semibold text-muted-foreground'>
            上游输入 · 这张表承接的表
          </div>
          {inputs.length ? (
            <ul className='flex flex-col gap-1'>
              {inputs.map((i) => (
                <li key={i.code} className='flex items-baseline gap-2'>
                  <Link
                    to={i.to}
                    className='min-w-0 flex-1 truncate hover:underline'
                    title={`${i.code} ${i.name}`}
                  >
                    《{i.name}》
                    <span className='text-xs text-muted-foreground'>
                      {i.code}
                    </span>
                  </Link>
                  <span className={cn('shrink-0 text-xs', INPUT_TONE[i.tone])}>
                    {i.state}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-xs text-muted-foreground'>
              这是第一张表，没有上游。
            </p>
          )}
        </div>
        {downstream?.total ? (
          <div className='flex items-center gap-2 border-t px-4 py-3'>
            <span className='min-w-0 flex-1 text-xs'>
              <span className='font-semibold text-muted-foreground'>下游</span>{' '}
              · {downstream.total} 张表引用本表
              {downstream.waiting ? (
                <span className='text-[color:var(--dz-warn)]'>
                  ，{downstream.waiting} 张待核对
                </span>
              ) : null}
            </span>
            <Button size='sm' variant='outline' onClick={downstream.onOpen}>
              影响清单
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** 导出：整表、Word、图片、计划书各一个按钮；从“更多”里打开。 */
export function ExportDialog({
  open,
  onClose,
  hasSaved = true,
  children,
}: {
  open: boolean;
  onClose: () => void;
  hasSaved?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className='sm:max-w-sm'>
        <DialogHeader>
          <DialogTitle>导出</DialogTitle>
        </DialogHeader>
        {hasSaved ? (
          <div className='flex flex-col items-stretch gap-1.5 [&_button]:w-full [&_button]:justify-start'>
            {children}
          </div>
        ) : (
          <p className='text-sm text-muted-foreground'>
            这张表还没有保存过，填写并保存后即可导出。
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ToolButton({
  label,
  shortcut,
  icon,
  onClick,
  disabled,
  disabledReason,
  active,
  text,
}: {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  disabledReason?: string;
  active?: boolean;
  text?: boolean;
}) {
  const isDisabled = disabled || !onClick;
  return (
    <Button
      type='button'
      variant={active ? 'secondary' : 'ghost'}
      size={text ? 'sm' : 'icon-sm'}
      aria-label={label}
      aria-pressed={active}
      title={`${label}${shortcut ? `（${shortcut}）` : ''}${isDisabled && disabledReason ? ` · ${disabledReason}` : ''}`}
      disabled={isDisabled}
      onClick={onClick}
    >
      {icon}
      {text ? label : null}
    </Button>
  );
}

const Sep = () => <span aria-hidden className='mx-1 h-5 w-px bg-border' />;

/** 是否需要第三行：只有带结构工具、缩放或自带按钮的编辑器（导图、树形表）才有。 */
export function hasToolbar(chrome: EditorChrome | null): boolean {
  return !!(chrome?.tools || chrome?.zoom || chrome?.extra);
}

/** Row 3 (only for 思维导图 / 树形表): structure tools on the selected node, zoom and the editor's own buttons. */
export function StructureToolbar({
  chrome,
  readOnly,
}: {
  chrome: EditorChrome | null;
  readOnly: boolean;
}) {
  const t = chrome?.tools;
  const off = readOnly || !t?.selected;
  const reason = readOnly ? '当前只读，无法调整结构' : '先在图或表里选中一项';
  const z = chrome?.zoom;
  if (!hasToolbar(chrome)) return null;
  return (
    <div
      role='toolbar'
      aria-label='调整工具条'
      className='flex min-h-10 flex-wrap items-center gap-0.5'
    >
      {t ? (
        <>
          <ToolButton
            text
            label='下级'
            shortcut='Tab'
            icon={<CornerDownRight />}
            onClick={t.child}
            disabled={off}
            disabledReason={reason}
          />
          <ToolButton
            text
            label='同级'
            shortcut='Enter'
            icon={<Plus />}
            onClick={t.sibling}
            disabled={off}
            disabledReason={reason}
          />
          <Sep />
          <ToolButton
            label='升一级'
            shortcut='Alt+Shift+←'
            icon={<IndentDecrease />}
            onClick={t.outdent}
            disabled={off}
            disabledReason={reason}
          />
          <ToolButton
            label='降一级'
            shortcut='Alt+Shift+→'
            icon={<IndentIncrease />}
            onClick={t.indent}
            disabled={off}
            disabledReason={reason}
          />
          <ToolButton
            label='上移'
            shortcut='Alt+Shift+↑'
            icon={<ArrowUp />}
            onClick={t.up}
            disabled={off}
            disabledReason={reason}
          />
          <ToolButton
            label='下移'
            shortcut='Alt+Shift+↓'
            icon={<ArrowDown />}
            onClick={t.down}
            disabled={off}
            disabledReason={reason}
          />
          <Sep />
          <ToolButton
            text
            label='移动到…'
            shortcut='Shift+F10'
            icon={<FolderInput />}
            onClick={t.moveTo}
            disabled={off}
            disabledReason={reason}
          />
          {t.split || t.merge ? (
            <>
              <ToolButton
                label='拆分'
                icon={<Split />}
                onClick={t.split}
                disabled={off}
                disabledReason={reason}
              />
              <ToolButton
                label='合并'
                icon={<Combine />}
                onClick={t.merge}
                disabled={off}
                disabledReason={reason}
              />
            </>
          ) : null}
          <Sep />
          <ToolButton
            label='删除'
            shortcut='Delete'
            icon={<Trash2 className='text-destructive' />}
            onClick={t.remove}
            disabled={off}
            disabledReason={reason}
          />
        </>
      ) : null}
      <span className='flex-1' />
      {chrome?.extra}
      {z ? (
        <div className='flex items-center rounded-lg border'>
          <ToolButton
            label='缩小'
            icon={<ZoomOut />}
            onClick={() =>
              z.set(Math.max(0.5, Math.round((z.value - 0.1) * 10) / 10))
            }
          />
          <span className='w-11 text-center text-xs tabular-nums'>
            {Math.round(z.value * 100)}%
          </span>
          <ToolButton
            label='放大'
            icon={<ZoomIn />}
            onClick={() =>
              z.set(Math.min(1.6, Math.round((z.value + 0.1) * 10) / 10))
            }
          />
          <ToolButton label='适应画布' icon={<Maximize />} onClick={z.fit} />
          {z.setMinimap ? (
            <ToolButton
              label='小地图'
              icon={<MapIcon />}
              onClick={() => z.setMinimap?.(!z.minimap)}
              active={z.minimap}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Narrow screens: the right panel becomes a drawer below 1100px, the rail an icon bar below 1280px. */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return match;
}
