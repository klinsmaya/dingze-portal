import { resolveAppUrl } from '@nocobase/app-client';
import {
  Check,
  ChevronDown,
  CircleCheck,
  Ellipsis,
  Eye,
  FolderOpen,
  History,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  Paperclip,
  PencilLine,
  Send,
  Settings,
  Sparkles,
  Square,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { Link } from 'react-router';
import remarkGfm from 'remark-gfm';
import { toast } from 'sonner';

import {
  INCOMPLETE_ROW_MESSAGE,
  STATUS_LABELS,
  type StageKey,
  canManageLibrary,
  canRequestExpert,
  diffPayloads,
  getArtifactDef,
  isArtifactCode,
} from '@dingze/shared';

import { SmoothCollapse } from '#components/dingze/motion';
import { RegionErrorBoundary } from '#components/dingze/region-error-boundary';
import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { Textarea } from '#components/ui/textarea';
import { ATTACHMENT_ACCEPT } from '#lib/dingze/attachments';
import {
  type ChangeOp,
  OP_LABELS,
  type ProposedChange,
  applyChanges,
  describeValue,
} from '#lib/dingze/changes';
import { COACH_BY_STAGE, PROPOSE_TOOL } from '#lib/dingze/coach';
import { takeLaterSay } from '#lib/dingze/coach-later';
import {
  useCoachCatalog,
  useCoachPageContext,
} from '#lib/dingze/coach-runtime';
import { getAt, preview } from '#lib/dingze/edit-log';
import { errorMessage } from '#lib/dingze/errors';
import { MATERIAL_ACCEPT } from '#lib/dingze/extract-text';
import { ROLE_GUIDES } from '#lib/dingze/guide';
import { locateAnchor } from '#lib/dingze/locate';
import { useMaterials } from '#lib/dingze/materials-api';
import {
  PORTAL_ROLE_LABELS,
  type PortalRole,
  portalRoleIn,
} from '#lib/dingze/portal-role';
import { isRepeatedResult, proposalNote } from '#lib/dingze/proposal-save';
import { useSystemRoles } from '#lib/dingze/system-roles';
import { usePersistentFlag } from '#lib/dingze/view-prefs';
import { cn } from '#lib/utils';

import { useProjectContext } from '../project-context.js';
import { useAttachmentFill } from './attachments.js';
import { type EditSession, useEditSession } from './edit-session.js';
import { useMaterialUpload } from './material-shared.js';

const SAY = 'dz:coach-say';
let lastSendAt = 0;

/** Put a first sentence into the digital consultant's composer and optionally send it. */
export function askCoach(text: string, send = true, files: File[] = []) {
  if (send) lastSendAt = Date.now();
  window.dispatchEvent(new CustomEvent(SAY, { detail: { text, send, files } }));
}

type ProposalArgs = { summary?: string; changes?: ProposedChange[] };

export interface ProposalToolPart {
  toolCallId?: string;
  state?: string;
  input?: { toolId?: string; args?: ProposalArgs } | ProposalArgs;
  output?: unknown;
  errorText?: string;
  callProviderMetadata?: { nocobase?: Record<string, unknown> };
}

export interface ProposalRendererProps {
  part: ProposalToolPart;
  disabled?: boolean;
  onApprove: () => void | Promise<void>;
  onReject: (reason?: string) => void | Promise<void>;
  onRevise: () => void;
}

function readProposal(part: ProposalToolPart): {
  toolId?: string;
  args: ProposalArgs;
} {
  const input = (part.input ?? {}) as Record<string, unknown>;
  if ('args' in input && input.args && typeof input.args === 'object') {
    return {
      toolId: typeof input.toolId === 'string' ? input.toolId : undefined,
      args: input.args,
    };
  }
  return {
    toolId: `dingze:${PROPOSE_TOOL}`,
    args: input,
  };
}

function readOutcome(part: ProposalToolPart) {
  const { state, output, errorText } = part;
  const meta = part.callProviderMetadata?.nocobase;
  const result =
    output && typeof output === 'object'
      ? (output as { status?: string; content?: string })
      : undefined;
  const message =
    typeof output === 'string' ? output : (result?.content ?? errorText);
  const status = (
    typeof result?.status === 'string'
      ? result.status
      : typeof meta?.status === 'string'
        ? meta.status
        : ''
  ).toLowerCase();
  const invoke = (
    typeof meta?.invokeStatus === 'string' ? meta.invokeStatus : ''
  ).toLowerCase();
  const ignored =
    typeof message === 'string' &&
    /ignored the application for tools usage/i.test(message);
  const stopped =
    typeof message === 'string' &&
    /interrupted because the conversation was aborted/i.test(message);
  const ok =
    state === 'output-available' &&
    status !== 'error' &&
    !invoke.startsWith('reject') &&
    !ignored &&
    !stopped;
  return {
    ok,
    message: stopped
      ? '这一轮已停止，表里没有任何改动。'
      : ignored
        ? '这张卡没有确认，表里没有任何改动。'
        : message,
  };
}

function RepeatedNote() {
  return (
    <p
      className='rounded-xl border bg-card px-3 py-2 text-xs text-muted-foreground'
      role='status'
    >
      数字咨询师又出了一张同样的修改卡。这组修改已经在草稿里，已替你跳过，没有重复写入。
    </p>
  );
}

type CardRow = {
  no: number | null;
  op: ChangeOp;
  name: string;
  before?: string;
  after?: string;
  parts?: { no: number; title: string; amount: string; note?: string }[];
};

function cardRows(session: EditSession, changes: ProposedChange[]) {
  const rows: CardRow[] = [];
  const items: { anchor: string; no: number }[] = [];
  let no = 0;
  let prev: unknown = session.draft;
  for (const change of changes) {
    const op = change.op ?? 'set';
    const cur = applyChanges(prev, [change]);
    const name = change.label ?? session.nameOf(change.path) ?? change.path;
    const before = getAt(prev, change.path);
    if (op === 'split') {
      const added = diffPayloads(prev, cur)
        .filter((d) => d.kind === 'added')
        .map((d) => d.path);
      const anchors = [change.path, ...added];
      const parts = (
        Array.isArray(change.value)
          ? (change.value as Record<string, unknown>[])
          : []
      ).map(
        (
          p,
          i,
        ): { no: number; title: string; amount: string; note?: string } => {
          const n = ++no;
          if (anchors[i]) items.push({ anchor: anchors[i], no: n });
          const fields = Object.entries(p).filter(
            ([k, v]) => k !== 'id' && typeof v === 'string' && v,
          ) as [string, string][];
          const rawAmt = p.value ?? p.amount;
          const amount =
            typeof rawAmt === 'string' || typeof rawAmt === 'number'
              ? String(rawAmt)
              : '';
          return {
            no: n,
            title:
              fields
                .filter(([k]) => k !== 'value' && k !== 'metric')
                .map(([, v]) => v)[0] ?? describeValue(p),
            amount,
          };
        },
      );
      const kids = Array.isArray(
        (cur as { nodes?: { parentId?: string }[] }).nodes,
      )
        ? (cur as { nodes: { parentId?: string }[] }).nodes.filter(
            (n) => n.parentId === change.path.split('.').pop(),
          ).length
        : 0;
      if (parts[0] && kids) parts[0].note = `原来的 ${kids} 条下级跟到这条`;
      const item = (before ?? {}) as { value?: unknown; unit?: unknown };
      const itemVal =
        typeof item.value === 'string' || typeof item.value === 'number'
          ? String(item.value)
          : '';
      const itemUnit =
        typeof item.unit === 'string' || typeof item.unit === 'number'
          ? String(item.unit)
          : '';
      rows.push({
        no: null,
        op,
        name,
        before: [
          name,
          itemVal,
          itemUnit && !itemVal.includes(itemUnit) ? itemUnit : '',
        ]
          .filter(Boolean)
          .join(' '),
        parts,
      });
    } else if (op === 'remove') {
      rows.push({ no: null, op, name, before: name || preview(before, 60) });
    } else if (op === 'move') {
      const target = (change.value ?? {}) as { parentId?: string | null };
      const n = ++no;
      items.push({ anchor: change.path, no: n });
      rows.push({
        no: n,
        op,
        name,
        after: target.parentId
          ? `移到「${session.nameOf(`${change.path.split('.').slice(0, -1).join('.')}.${target.parentId}`)}」下`
          : '移到第一级',
      });
    } else {
      const n = ++no;
      items.push({ anchor: change.path.replace(/\.\+$/, ''), no: n });
      const append = change.path.endsWith('.+');
      const had =
        before !== undefined &&
        before !== null &&
        before !== '' &&
        !(Array.isArray(before) && before.length === 0);
      rows.push({
        no: n,
        op,
        name: `${append ? '新增 · ' : ''}${name}`,
        before: !append && had ? preview(before, 80) : undefined,
        after: describeValue(change.value) || preview(change.value, 120),
      });
    }
    prev = cur;
  }
  return { rows, items, next: prev };
}

function PendingCard({
  args,
  callId,
  live,
  disabled,
  onApprove,
  onReject,
  onRevise,
}: {
  args: ProposalArgs;
  callId: string;
  live: boolean;
  disabled?: boolean;
  onApprove: ProposalRendererProps['onApprove'];
  onReject: ProposalRendererProps['onReject'];
  onRevise: ProposalRendererProps['onRevise'];
}) {
  const session = useEditSession();
  const changes = useMemo(() => args.changes ?? [], [args.changes]);
  const built = useMemo(() => {
    if (!session) return null;
    try {
      const rows = cardRows(session, changes);
      if (
        session
          .validate(rows.next)
          .some((i) => i.message === INCOMPLETE_ROW_MESSAGE)
      ) {
        throw new Error('建议里有一条内容不完整');
      }
      return { ...rows, invalid: null as string | null };
    } catch (error) {
      return {
        rows: [] as CardRow[],
        items: [],
        next: session.draft,
        invalid: error instanceof Error ? error.message : '路径无效',
      };
    }
  }, [session, changes]);
  const [previewing, setPreviewing] = useState(live);
  const [decided, setDecided] = useState(false);
  const draftAtDecision = useRef<unknown>(undefined);
  const decide = (fn: () => void) => () => {
    if (decided) return;
    draftAtDecision.current = session?.draft;
    setDecided(true);
    fn();
  };
  const written = decided && session?.draft !== draftAtDecision.current;
  const alreadyWritten = Boolean(session?.proposalWritten(changes));
  const answered = Boolean(session?.repeats.repeatAnswered(callId));
  const answering =
    alreadyWritten &&
    !decided &&
    Boolean(session?.repeats.canAnswerRepeat(changes, callId));
  const repeated = answered || (!decided && alreadyWritten);

  useEffect(() => {
    if (!session || !answering || disabled) return;
    if (!session.repeats.answerRepeat(changes, callId)) return;
    decide(() => {
      Promise.resolve(onApprove()).catch(() => {
        session.repeats.repeatFailed(callId);
        setDecided(false);
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answering, disabled]);

  const [revising, setRevising] = useState(false);
  const key = JSON.stringify(built?.items ?? []);
  useEffect(() => {
    if (!session || !built || built.invalid || written || repeated) return;
    if (previewing) {
      session.setPreviewDraft({ payload: built.next, items: built.items });
    } else {
      session.setPreview(built.items.map((i) => i.anchor));
    }
    return () => {
      session.setPreviewDraft(null);
      session.setPreview([]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, previewing, written, repeated]);

  const impact = useMemo(() => {
    if (!session || !built || built.invalid) return null;
    const errors = (payload: unknown) =>
      session.validate(payload).filter((i) => i.level === 'error');
    const before = errors(session.draft);
    const after = errors(built.next);
    return {
      before: before.length,
      after: after.length,
      fixed: before.filter((b) => !after.some((a) => a.message === b.message)),
      added: after.filter((a) => !before.some((b) => b.message === a.message)),
    };
  }, [session, built]);

  const checks = useMemo(() => {
    const fn = session?.chrome.current?.checks;
    if (!fn || !built || built.invalid) return [];
    try {
      const was = new Map(fn(session.draft).map((c) => [c.id, c]));
      const touched = new Set(
        built.items.map((i) => i.anchor.split('.').pop()),
      );
      return fn(built.next)
        .filter((c) => touched.has(c.id) || was.get(c.id)?.text !== c.text)
        .map((c) => ({ ...c, same: was.get(c.id)?.text === c.text }));
    } catch {
      return [];
    }
  }, [session, built]);

  const comment = session?.activeComment
    ? session.commentInfo(session.activeComment)
    : null;
  const focus = session?.focusAnchor ?? null;
  const anchorOf = (no: number | null) =>
    no ? (built?.items.find((i) => i.no === no)?.anchor ?? null) : null;
  const touches = (anchor: string | null) =>
    Boolean(focus) &&
    Boolean(anchor) &&
    (anchor === focus ||
      anchor!.startsWith(`${focus}.`) ||
      focus!.startsWith(`${anchor}.`));
  const related =
    Boolean(built) &&
    !built?.invalid &&
    built!.items.some((i) => touches(i.anchor));
  const goTo = (no: number | null) => {
    const anchor = anchorOf(no);
    if (anchor) locateAnchor(anchor);
  };

  if (answered || answering) return <RepeatedNote />;
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border-2 border-dashed p-3 text-sm',
        related && 'ring-2 ring-offset-1 ring-[color:var(--dz-ai)]',
      )}
      style={{ borderColor: 'var(--dz-ai)', background: 'var(--dz-ai-soft)' }}
    >
      <div
        className='flex items-center justify-between gap-2 text-xs font-bold'
        style={{ color: 'var(--dz-ai)' }}
      >
        <span className='flex items-center gap-1'>
          <Sparkles className='size-3.5' /> 修改建议
          {args.summary ? ` · ${args.summary}` : ''}
        </span>
        <span className='shrink-0'>{written ? '已写入草稿' : '待你确认'}</span>
      </div>
      {repeated ? (
        <p
          className='rounded-lg border bg-card px-2.5 py-2 text-xs'
          role='status'
        >
          这组修改刚才已经写入草稿，这是重复出的一张卡。点“确认修改”不会重复写入，也可以直接“不采纳”。
        </p>
      ) : null}
      {built?.invalid ? (
        <p className='text-xs text-destructive'>
          这条建议对不上表里的位置（{built.invalid}），请让数字咨询师重出。
        </p>
      ) : null}
      <ul className='flex flex-col divide-y rounded-lg border bg-card'>
        {built?.rows.map((row, i) => (
          <li
            key={i}
            className={cn(
              'flex flex-col gap-1 px-2.5 py-2',
              anchorOf(row.no) && 'cursor-pointer hover:bg-muted/40',
              touches(anchorOf(row.no)) && 'bg-muted/60',
            )}
            onClick={anchorOf(row.no) ? () => goTo(row.no) : undefined}
            title={anchorOf(row.no) ? '点一下，滚到表里这一行' : undefined}
          >
            <div className='flex items-start gap-1.5'>
              {row.op !== 'set' ? (
                <span
                  className='shrink-0 rounded border px-1 text-[10px] font-semibold'
                  style={{
                    color: 'var(--dz-ai)',
                    borderColor: 'var(--dz-ai)',
                  }}
                >
                  {OP_LABELS[row.op]}
                </span>
              ) : null}
              {row.no ? <NoBadge no={row.no} /> : null}
              <span
                className={cn(
                  'min-w-0 flex-1 text-xs',
                  row.op === 'split' || row.op === 'remove'
                    ? 'text-destructive line-through'
                    : 'text-muted-foreground',
                )}
              >
                {row.op === 'split' || row.op === 'remove'
                  ? row.before || row.name
                  : row.name}
              </span>
              {touches(anchorOf(row.no)) ? (
                <span
                  className='shrink-0 rounded px-1 text-[10px] font-semibold text-white'
                  style={{ background: 'var(--dz-ai)' }}
                >
                  当前行
                </span>
              ) : null}
            </div>
            {row.op === 'set' || row.op === 'move' ? (
              <div className='ml-6'>
                {row.before ? (
                  <div className='text-xs text-muted-foreground line-through'>
                    {row.before}
                  </div>
                ) : null}
                <div className='font-semibold'>{row.after}</div>
              </div>
            ) : null}
            {row.parts?.map((p) => (
              <div
                key={p.no}
                className={cn(
                  'flex items-start gap-1.5 rounded',
                  anchorOf(p.no) && 'cursor-pointer hover:bg-muted/40',
                  touches(anchorOf(p.no)) && 'bg-muted/60',
                )}
                onClick={
                  anchorOf(p.no)
                    ? (e) => {
                        e.stopPropagation();
                        goTo(p.no);
                      }
                    : undefined
                }
              >
                <NoBadge no={p.no} />
                <div className='min-w-0 flex-1'>
                  <div className='flex items-baseline gap-2'>
                    <span className='min-w-0 flex-1 font-medium'>
                      {p.title}
                    </span>
                    <b
                      className='shrink-0 tabular-nums'
                      style={{ color: 'var(--dz-ai)' }}
                    >
                      {p.amount}
                    </b>
                  </div>
                  {p.note ? (
                    <div className='text-[11px] text-muted-foreground'>
                      {p.note}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
      {checks.length || impact ? (
        <div className='flex flex-col gap-1 text-xs'>
          {checks.map((c) => (
            <span
              key={c.id}
              className='flex items-center gap-1 font-medium'
              style={{
                color: c.ok === false ? 'var(--dz-warn)' : 'var(--dz-ok)',
              }}
            >
              {c.ok === false ? (
                <TriangleAlert className='size-3.5' />
              ) : (
                <CircleCheck className='size-3.5' />
              )}
              {c.label ? `${c.label}：` : ''}
              {c.text}
              {c.same ? ' 不变' : ''}
            </span>
          ))}
          {impact && (impact.before || impact.after) ? (
            <span className='text-muted-foreground'>
              {impact.before === impact.after &&
              !impact.fixed.length &&
              !impact.added.length
                ? `必须改的问题仍有 ${impact.after} 处（这张卡不涉及）`
                : `必须改的问题 ${impact.before} → ${impact.after}`}
              {impact.fixed.length ? (
                <span className='text-status-done-foreground'>
                  ，解决：
                  {impact.fixed
                    .slice(0, 2)
                    .map((x) => x.message)
                    .join('；')}
                </span>
              ) : null}
              {impact.added.length ? (
                <span className='text-destructive'>
                  ，新增：
                  {impact.added
                    .slice(0, 2)
                    .map((x) => x.message)
                    .join('；')}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {comment ? (
        <p className='flex items-start gap-1 text-[11px] text-muted-foreground'>
          <MessageSquareText
            className='mt-px size-3 shrink-0'
            style={{ color: 'var(--dz-comment)' }}
          />
          确认后，这次修改会附在批注 {circledNo(comment.no)} 下，由
          {comment.author}决定是否解决
        </p>
      ) : null}
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          size='sm'
          disabled={disabled || decided || Boolean(built?.invalid)}
          onClick={decide(() => void onApprove())}
        >
          <Check /> 确认修改
        </Button>
        <Button
          size='sm'
          variant={revising ? 'secondary' : 'outline'}
          disabled={disabled || decided}
          aria-pressed={revising}
          onClick={() => {
            if (revising) return setRevising(false);
            setRevising(true);
            onRevise();
          }}
        >
          <PencilLine /> {revising ? '取消改一下' : '改一下'}
        </Button>
        <Button
          size='sm'
          variant='ghost'
          disabled={disabled || decided}
          onClick={decide(() => void onReject('用户不采纳这条建议'))}
        >
          不采纳
        </Button>
        {built &&
        !built.invalid &&
        built.items.length &&
        !written &&
        !repeated ? (
          <Button
            size='xs'
            variant='ghost'
            className='ml-auto'
            aria-pressed={previewing}
            onClick={() => setPreviewing((v) => !v)}
          >
            <Eye /> {previewing ? '收起预览' : '在图里预览'}
          </Button>
        ) : null}
      </div>
      {revising ? (
        <p
          className='text-[11px]'
          style={{ color: 'var(--dz-ai)' }}
          role='status'
        >
          正在改这条建议：请在下面的对话框说明怎么改，数字咨询师会重出修改卡。不改了就点“取消改一下”，仍可直接“确认修改”。
        </p>
      ) : null}
      <p className='text-[11px] text-muted-foreground'>
        确认后写入草稿，手动或自动保存后生成版本，记入“修改”，可撤销。
      </p>
    </div>
  );
}

const circledNo = (n: number) =>
  n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n);

function NoBadge({ no }: { no: number }) {
  return (
    <span
      className='flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold text-white'
      style={{ background: 'var(--dz-ai)' }}
    >
      {no}
    </span>
  );
}

const isLiveStreamingProposal = (state: string | undefined) =>
  state === 'input-streaming' || Date.now() - lastSendAt < 5 * 60_000;

function SuggestionCard({
  part,
  disabled,
  onApprove,
  onReject,
  onRevise,
}: ProposalRendererProps) {
  const { args } = readProposal(part);
  const state = part.state;
  const [live] = useState(() => isLiveStreamingProposal(state));
  const [rejected, setRejected] = useState(false);
  const decided =
    rejected ||
    state === 'output-available' ||
    state === 'output-error' ||
    state === 'output-denied';
  const changes = args.changes ?? [];
  const reject: ProposalRendererProps['onReject'] = (reason) => {
    setRejected(true);
    return onReject(reason);
  };

  if (decided) {
    const outcome = readOutcome(part);
    const ok = !rejected && outcome.ok;
    if (ok && isRepeatedResult(outcome.message)) return <RepeatedNote />;
    const message =
      rejected && !outcome.message
        ? '表里没有任何改动。'
        : ok && outcome.message
          ? proposalNote(outcome.message)
          : outcome.message;
    return (
      <div className='rounded-xl border bg-card p-3 text-sm'>
        <div
          className={
            ok
              ? 'text-xs font-bold text-status-done-foreground'
              : 'text-xs font-bold text-muted-foreground'
          }
        >
          {ok ? '已写入草稿' : '未采纳'}
        </div>
        <div className={ok ? '' : 'text-muted-foreground line-through'}>
          {args.summary ?? changes.map((c) => c.label ?? c.path).join('、')}
        </div>
        {message ? (
          <div className='mt-1 text-xs text-muted-foreground'>{message}</div>
        ) : null}
      </div>
    );
  }

  return (
    <RegionErrorBoundary
      title='这条修改建议显示不了'
      description='建议的内容不完整，表里没有任何改动。可以不采纳，再让数字咨询师重出。'
      action={
        disabled
          ? undefined
          : {
              label: '不采纳',
              onClick: () => void reject('建议内容不完整，用户不采纳'),
            }
      }
      resetKeys={[JSON.stringify(args)]}
    >
      <PendingCard
        args={args}
        callId={part.toolCallId ?? ''}
        live={live}
        disabled={disabled}
        onApprove={onApprove}
        onReject={reject}
        onRevise={onRevise}
      />
    </RegionErrorBoundary>
  );
}

/** Exported for unit tests and card rendering. */
export function ProposalRenderer(props: ProposalRendererProps) {
  const { toolId } = readProposal(props.part);
  if (toolId?.endsWith(`:${PROPOSE_TOOL}`)) {
    return <SuggestionCard {...props} />;
  }
  return (
    <div className='rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground'>
      页面工具 {toolId ?? ''}
    </div>
  );
}

const citeMaterials = (list: { id: number; title: string }[]) =>
  list.length &&
  askCoach(
    `请参考资料${list.map((m) => `《${m.title}》（资料编号 ${m.id}）`).join('、')}，结合当前这张表，告诉我哪些内容能用上。`,
    false,
  );

function useAttachMaterials() {
  const upload = useMaterialUpload();
  const file = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={file}
      type='file'
      multiple
      accept={MATERIAL_ACCEPT}
      className='hidden'
      aria-label='上传到资料库'
      onChange={(e) => {
        const files = e.target.files;
        void upload(files).then((added) => {
          citeMaterials(added);
          if (file.current) file.current.value = '';
        });
      }}
    />
  );
  return { input, open: () => file.current?.click() };
}

const PICK_ATTACHMENT = 'dingze:pick-attachment';

function AttachmentFillInput() {
  const { project } = useProjectContext();
  const session = useEditSession()!;
  const run = useAttachmentFill(project, session.code);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const open = () => file.current?.click();
    window.addEventListener(PICK_ATTACHMENT, open);
    return () => window.removeEventListener(PICK_ATTACHMENT, open);
  }, []);
  return (
    <input
      ref={file}
      type='file'
      multiple
      accept={ATTACHMENT_ACCEPT}
      className='hidden'
      aria-label='上传附件填这张表'
      onChange={(e) => {
        const files = e.target.files;
        void run(files).finally(() => {
          if (file.current) file.current.value = '';
        });
      }}
    />
  );
}

function RoleGuide({ role, code }: { role: PortalRole; code: string | null }) {
  const { overview } = useProjectContext();
  const [collapsed, setCollapsed] = usePersistentFlag(
    `dingze:coach-guide:${role}`,
  );
  const open = collapsed !== true;
  const table =
    code && isArtifactCode(code) ? getArtifactDef(code).plain : null;
  const status = code
    ? overview.artifacts.find((a) => a.code === code)?.status
    : undefined;
  const ask = () =>
    askCoach(
      `我是${PORTAL_ROLE_LABELS[role]}${table ? `，正在看《${table}》，它现在是「${STATUS_LABELS[status ?? 'not_started']}」` : ''}。按我的角色和现在的状态，下一步该做什么？只说要做的事。`,
    );
  return (
    <section
      aria-label='怎么用'
      className='min-h-8 shrink overflow-y-auto border-b bg-muted/30 px-3 py-1.5 text-xs'
    >
      <div className='flex items-center gap-2'>
        <button
          type='button'
          onClick={() => setCollapsed(open)}
          aria-expanded={open}
          className='flex min-w-0 flex-1 items-center gap-1 py-0.5 font-semibold transition-colors duration-(--duration-fast) hover:text-foreground'
        >
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-(--duration-normal) ease-(--ease-out)',
              !open && '-rotate-90',
            )}
          />
          怎么用 · {PORTAL_ROLE_LABELS[role]}
        </button>
        <Button size='xs' variant='ghost' onClick={ask}>
          下一步该怎么做？
        </Button>
      </div>
      <SmoothCollapse open={open}>
        <ol className='mt-1 flex list-decimal flex-col gap-0.5 pl-5 leading-5 text-muted-foreground'>
          {ROLE_GUIDES[role].map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </SmoothCollapse>
    </section>
  );
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposals?: {
    toolCallId: string;
    args: ProposalArgs;
    state: 'pending' | 'output-available' | 'output-denied';
    output?: { status: string; content: string };
  }[];
}

/**
 * Right column of the workspace: NocoBase 3 `@nocobase/app-plugin-agents` OnlineAgent
 * Digital Consultant panel scoped to the current project stage.
 */
export function CoachPanel({
  stage,
  chatId,
  starters,
}: {
  stage: StageKey;
  chatId: string;
  starters?: [string, string][];
}) {
  const catalog = useCoachCatalog();
  const pageCtx = useCoachPageContext();
  const attach = useAttachMaterials();
  const { project, overview } = useProjectContext();
  const session = useEditSession();
  const materials = useMaterials(project);
  const library =
    canManageLibrary(overview.projectRole, overview.isConsultAdmin) ||
    Boolean(overview.isEntAdmin);
  const fill = Boolean(session) && !session?.readOnly;
  const systemRoles = useSystemRoles().roles;
  const role = portalRoleIn(
    overview.projectRole,
    overview.isConsultAdmin,
    systemRoles,
  );
  const isAdmin =
    systemRoles.includes('root') || systemRoles.includes('dz_consult_admin');
  const scope = COACH_BY_STAGE[stage];
  const coachInfo = catalog.data?.coaches.find((c) => c.scope === scope);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyList, setHistoryList] = useState<
    { id: string; title: string; updatedAt: string }[]
  >([]);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Reset conversation when switching projects/stages
  useEffect(() => {
    setConversationId(null);
    setMessages([]);
  }, [chatId, scope]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || sending) return;
    if (!catalog.data?.available) {
      toast.error('请先在「系统设置 › AI › 模型服务」中配置并启用对话模型');
      return;
    }
    lastSendAt = Date.now();
    setSending(true);
    setDraftText('');
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: trimmed },
      { id: assistantMsgId, role: 'assistant', text: '', proposals: [] },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let convId = conversationId;
      if (!convId) {
        const ctxData = pageCtx?.getContext() ?? {};
        const createRes = await fetch(
          resolveAppUrl('/api/agents/conversations'),
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: `${project.name} · ${session?.code ?? stage}`,
              scope: [scope],
              context: {
                variable: {
                  projectId: project.id,
                  code: session?.code,
                  artifactName:
                    session?.code && isArtifactCode(session.code)
                      ? getArtifactDef(session.code).plain
                      : undefined,
                  focusAnchor: session?.focusAnchor ?? undefined,
                },
              },
              metadata: { projectId: project.id, dingzeContext: ctxData },
            }),
            signal: controller.signal,
          },
        );
        if (!createRes.ok) {
          throw new Error(`创建对话失败 (${createRes.status})`);
        }
        const created = (await createRes.json()) as {
          data?: { id?: string };
          id?: string;
        };
        convId = created.data?.id ?? created.id ?? null;
        if (!convId) throw new Error('未返回对话 ID');
        setConversationId(convId);
      }

      const msgRes = await fetch(
        resolveAppUrl(`/api/agents/conversations/${convId}/messages`),
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              id: userMsgId,
              role: 'user',
              parts: [{ type: 'text', text: trimmed }],
            },
            context: {
              ui: {
                version: 1,
                items: [
                  {
                    kind: 'dingze.workspace',
                    id: pageCtx?.id ?? chatId,
                    ...(pageCtx?.getContext() ?? { projectId: project.id }),
                  },
                ],
              },
            },
          }),
          signal: controller.signal,
        },
      );
      if (!msgRes.ok) {
        const errPayload = (await msgRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          errPayload?.error?.message ?? `发送失败 (${msgRes.status})`,
        );
      }

      const reader = msgRes.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const clean = line.trim();
            if (!clean.startsWith('data:')) continue;
            const raw = clean.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const ev = JSON.parse(raw) as Record<string, unknown>;
              if (ev.type === 'text-delta' && typeof ev.delta === 'string') {
                const delta = ev.delta;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, text: m.text + delta }
                      : m,
                  ),
                );
              } else if (
                ev.type === 'tool-output-available' &&
                ev.output &&
                typeof ev.output === 'object' &&
                (ev.output as { status?: string }).status === 'proposed'
              ) {
                const out = ev.output as {
                  summary?: string;
                  changes?: ProposedChange[];
                };
                const toolCallId =
                  typeof ev.toolCallId === 'string' && ev.toolCallId
                    ? ev.toolCallId
                    : `tc-${Date.now()}`;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          proposals: [
                            ...(m.proposals ?? []),
                            {
                              toolCallId,
                              args: {
                                summary: out.summary,
                                changes: out.changes ?? [],
                              },
                              state: 'pending',
                            },
                          ],
                        }
                      : m,
                  ),
                );
              }
            } catch {
              // Ignore non-JSON SSE heartbeat frames
            }
          }
        }
      }
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') {
        const msg = errorMessage(error);
        toast.error(msg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && !m.text
              ? { ...m, text: `未能完成回复：${msg}` }
              : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  };

  const sendRef = useRef(sendMessage);
  sendRef.current = sendMessage;

  useEffect(() => {
    const onSay = (event: Event) => {
      const { text, send: now } = (
        event as CustomEvent<{ text: string; send: boolean; files?: File[] }>
      ).detail;
      if (now) {
        void sendRef.current(text);
      } else {
        setDraftText(text);
        inputRef.current?.focus();
      }
    };
    window.addEventListener(SAY, onSay);
    const later = takeLaterSay();
    if (later) {
      setDraftText(later);
      inputRef.current?.focus();
    }
    return () => window.removeEventListener(SAY, onSay);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages.length, sending]);

  const loadHistory = async () => {
    setHistoryOpen(true);
    try {
      const res = await fetch(
        resolveAppUrl('/api/agents/conversations?pageSize=20'),
        { credentials: 'include' },
      );
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: { id: string; title?: string; updatedAt?: string }[];
      };
      setHistoryList(
        (json.data ?? []).map((c) => ({
          id: c.id,
          title: c.title || '未命名对话',
          updatedAt: c.updatedAt ?? '',
        })),
      );
    } catch {
      // ignore
    }
  };

  const handleProposalApprove = async (
    msgId: string,
    toolCallId: string,
    args: ProposalArgs,
  ) => {
    const tool = pageCtx?.tools.find((t) => t.name === PROPOSE_TOOL);
    if (!tool) {
      toast.error('当前页面不支持自动写入建议');
      return;
    }
    const result = await tool.execute(args);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              proposals: (m.proposals ?? []).map((p) =>
                p.toolCallId === toolCallId
                  ? { ...p, state: 'output-available', output: result }
                  : p,
              ),
            }
          : m,
      ),
    );
  };

  const handleProposalReject = (
    msgId: string,
    toolCallId: string,
    reason?: string,
  ) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              proposals: (m.proposals ?? []).map((p) =>
                p.toolCallId === toolCallId
                  ? {
                      ...p,
                      state: 'output-denied',
                      output: {
                        status: 'rejected',
                        content: reason ?? '用户不采纳这条建议',
                      },
                    }
                  : p,
              ),
            }
          : m,
      ),
    );
  };

  const def =
    session && isArtifactCode(session.code)
      ? getArtifactDef(session.code)
      : null;
  const cell = session?.focusAnchor
    ? session.nameOf(session.focusAnchor)
    : null;
  const prompts: [string, string][] = starters ?? [
    [
      '这张表还缺什么',
      '帮我看看这张表现在缺什么、哪里不符合书里的要求，按先后告诉我先补哪几格。',
    ],
    [
      cell
        ? `「${cell.length > 10 ? `${cell.slice(0, 10)}…` : cell}」该怎么填`
        : '每一栏该填什么',
      cell
        ? `「${cell}」这一格应该填什么？请用大白话解释，再举一个同类企业的例子。`
        : '我不太懂这张表，请用大白话解释每一栏该填什么，各举一个例子。',
    ],
    [
      '结合企业资料起草',
      '结合我们企业的资料，建议这张表怎么填；先给思路，我同意后再出修改卡。',
    ],
  ];

  if (catalog.data && !catalog.data.available) {
    return (
      <div className='flex flex-1 flex-col'>
        <RoleGuide role={role} code={session?.code ?? null} />
        <div className='flex flex-1 flex-col gap-3 p-3'>
          <Alert>
            <AlertTitle>
              {coachInfo?.nickname ?? '数字咨询师'}暂不可用
            </AlertTitle>
            <AlertDescription className='flex flex-col gap-2'>
              <span>
                大模型服务尚未配置或未启用对话模型。表格、批注、修订与导出均可正常使用。
              </span>
              {isAdmin ? (
                <Button
                  size='sm'
                  variant='outline'
                  className='self-start'
                  nativeButton={false}
                  render={<Link to='/settings/agents/services' />}
                >
                  <Settings className='size-3.5' /> 前往系统设置配置模型服务
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        </div>
        {canRequestExpert(overview.projectRole, overview.isConsultAdmin) ? (
          <Link
            to={`/projects/${project.id}/expert`}
            className='flex shrink-0 items-center gap-1.5 border-t px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground'
          >
            <UserRound className='size-3.5' /> 找真人咨询师
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col' data-dingze-coach>
      <RoleGuide role={role} code={session?.code ?? null} />
      <div className='relative flex min-h-0 flex-1 flex-col'>
        {library ? attach.input : null}
        {fill ? <AttachmentFillInput /> : null}
        <div className='flex items-center justify-between border-b px-3 py-1.5 text-xs'>
          <span className='font-medium text-foreground'>
            {coachInfo?.nickname ?? '数字咨询师'}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant='ghost' size='icon-xs' aria-label='对话菜单' />
              }
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='min-w-36'>
              <DropdownMenuItem
                onClick={() => {
                  setConversationId(null);
                  setMessages([]);
                  setHistoryOpen(false);
                }}
              >
                <MessageSquarePlus /> 新对话
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void loadHistory()}>
                <History /> 历史对话
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {library ? (
                <DropdownMenuItem onClick={attach.open}>
                  <Paperclip /> 上传到资料库…
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderOpen /> 引用资料库里的资料
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className='max-h-72 min-w-56 overflow-y-auto'>
                  {(materials.data ?? []).length ? (
                    (materials.data ?? []).map((m) => (
                      <DropdownMenuItem
                        key={m.id}
                        onClick={() => citeMaterials([m])}
                      >
                        <span className='truncate'>{m.title}</span>
                      </DropdownMenuItem>
                    ))
                  ) : (
                    <DropdownMenuItem disabled>还没有资料</DropdownMenuItem>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {historyOpen ? (
          <div className='flex-1 overflow-y-auto p-3'>
            <div className='mb-2 flex items-center justify-between text-xs'>
              <span className='font-semibold'>最近对话</span>
              <Button
                size='xs'
                variant='ghost'
                onClick={() => setHistoryOpen(false)}
              >
                返回当前对话
              </Button>
            </div>
            {historyList.length === 0 ? (
              <p className='text-xs text-muted-foreground'>暂无历史对话</p>
            ) : (
              <ul className='flex flex-col gap-1'>
                {historyList.map((item) => (
                  <li key={item.id}>
                    <button
                      type='button'
                      className='w-full rounded-lg border bg-card px-2.5 py-2 text-left text-xs hover:bg-muted'
                      onClick={() => {
                        setConversationId(item.id);
                        setHistoryOpen(false);
                      }}
                    >
                      <div className='truncate font-medium'>{item.title}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div
            ref={scrollRef}
            className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3'
          >
            {messages.length === 0 ? (
              <div className='mt-auto flex flex-col gap-2 rounded-xl border bg-card/95 p-3 shadow-xs'>
                <span className='text-xs text-muted-foreground'>
                  {def ? (
                    <>
                      正在填
                      <span className='font-semibold text-brand'>
                        《{def.plain}》
                      </span>
                      。
                    </>
                  ) : null}
                  {coachInfo?.greeting ?? '点一句开始，或直接在下面输入：'}
                </span>
                {prompts.map(([label, text]) => (
                  <Button
                    key={label}
                    variant='outline'
                    size='sm'
                    className='justify-start whitespace-normal text-left'
                    onClick={() => void sendMessage(text)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    'flex flex-col gap-2 text-sm',
                    m.role === 'user' ? 'items-end' : 'items-start',
                  )}
                >
                  {m.text ? (
                    <div
                      className={cn(
                        'max-w-[92%] rounded-xl px-3 py-2',
                        m.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'border bg-card text-foreground',
                      )}
                    >
                      {m.role === 'assistant' ? (
                        <div className='prose prose-sm max-w-none dark:prose-invert'>
                          <Markdown remarkPlugins={[remarkGfm]}>
                            {m.text}
                          </Markdown>
                        </div>
                      ) : (
                        <p className='whitespace-pre-wrap'>{m.text}</p>
                      )}
                    </div>
                  ) : m.role === 'assistant' && sending ? (
                    <div className='flex items-center gap-1.5 rounded-xl border bg-card px-3 py-2 text-xs text-muted-foreground'>
                      <Loader2 className='size-3.5 animate-spin' /> 思考中…
                    </div>
                  ) : null}
                  {m.proposals?.map((p) => (
                    <div key={p.toolCallId} className='w-full'>
                      <SuggestionCard
                        part={{
                          toolCallId: p.toolCallId,
                          state:
                            p.state === 'pending' ? 'input-available' : p.state,
                          input: {
                            toolId: `dingze:${PROPOSE_TOOL}`,
                            args: p.args,
                          },
                          output: p.output,
                        }}
                        disabled={sending}
                        onApprove={() =>
                          handleProposalApprove(m.id, p.toolCallId, p.args)
                        }
                        onReject={(reason) =>
                          handleProposalReject(m.id, p.toolCallId, reason)
                        }
                        onRevise={() => inputRef.current?.focus()}
                      />
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        <div className='border-t bg-background p-2'>
          <div className='flex items-end gap-1.5'>
            {fill ? (
              <Button
                type='button'
                size='icon-sm'
                variant='ghost'
                title='上传附件填这张表'
                onClick={() =>
                  window.dispatchEvent(new CustomEvent(PICK_ATTACHMENT))
                }
              >
                <Paperclip className='size-4' />
              </Button>
            ) : library ? (
              <Button
                type='button'
                size='icon-sm'
                variant='ghost'
                title='上传到资料库'
                onClick={attach.open}
              >
                <Paperclip className='size-4' />
              </Button>
            ) : null}
            <Textarea
              ref={inputRef}
              rows={2}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void sendMessage(draftText);
                }
              }}
              placeholder='问数字咨询师，或说说你的想法…'
              className='min-h-10 resize-none text-sm'
            />
            {sending ? (
              <Button
                type='button'
                size='icon-sm'
                variant='outline'
                aria-label='停止回复'
                onClick={() => abortRef.current?.abort()}
              >
                <Square className='size-3.5' />
              </Button>
            ) : (
              <Button
                type='button'
                size='icon-sm'
                aria-label='发送'
                disabled={!draftText.trim()}
                onClick={() => void sendMessage(draftText)}
              >
                <Send className='size-3.5' />
              </Button>
            )}
          </div>
          <p className='mt-1 px-1 text-[11px] text-muted-foreground'>
            {fill
              ? 'Enter 发送 · Shift+Enter 换行 · 📎 上传附件填表'
              : 'Enter 发送 · Shift+Enter 换行'}
          </p>
        </div>
      </div>

      {canRequestExpert(overview.projectRole, overview.isConsultAdmin) ? (
        <Link
          to={`/projects/${project.id}/expert`}
          className='flex shrink-0 items-center gap-1.5 border-t px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground'
        >
          <UserRound className='size-3.5' /> 找真人咨询师
        </Link>
      ) : null}
    </div>
  );
}
