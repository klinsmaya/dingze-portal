import { Loader2, Lock, LockOpen, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';

import {
  type Actor,
  type ArtifactStatus,
  type LifecycleAction,
  type SelfReviewAnswer,
  missingSelfReview,
  selfReviewChecklist,
  validationApplies,
} from '@dingze/shared';

import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Label } from '#components/ui/label';
import { Textarea } from '#components/ui/textarea';
import type { ArtifactDetail, ProjectSummary } from '#lib/dingze/api';
import { errorMessage } from '#lib/dingze/errors';
import { useRetainedValue } from '#lib/dingze/motion';
import { importantToast } from '#lib/dingze/toasts';
import { useRecordDissent, useTransitionArtifact } from '#lib/dingze/queries';

import { confirmSummary } from '#lib/dingze/confirm-summary';
import {
  type FlowAction,
  flowLabel,
  flowPlan,
  mainAction,
  whoCan,
} from '#lib/dingze/flow-plan';
import { type ImpactRow, impactList } from '#lib/dingze/impact';
import { useProjectContext } from '#pages/projects/project-context';

import { ImpactTable } from './impact-list';

import { askCoach } from './coach-panel';
import { pathNamer } from './edit-session';

type Transition = Exclude<LifecycleAction, 'save'>;

type ActionSpec = {
  action: Transition;
  label: string;
  from: ArtifactStatus[];
  variant?: 'default' | 'outline' | 'destructive';
  reason?: { title: string; description: string };
};

const ACTIONS: ActionSpec[] = [
  { action: 'stepDone', label: '本步完成', from: ['in_progress'] },
  { action: 'submitReview', label: '提交复核', from: ['step_done'] },
  { action: 'selfReview', label: '自查复核', from: ['step_done'] },
  { action: 'approve', label: '复核通过，提交企业确认', from: ['in_review'] },
  {
    action: 'returnToEdit',
    label: '退回修改',
    from: ['in_review', 'pending_confirm'],
    variant: 'outline',
    reason: {
      title: '退回修改',
      description: '写清楚需要改什么，退回后成果回到“进行中”。',
    },
  },
  { action: 'confirm', label: '确认定版', from: ['pending_confirm'] },
  {
    action: 'reopen',
    label: '解锁重开',
    from: ['locked'],
    variant: 'outline',
    reason: {
      title: '解锁重开',
      description:
        '保留原定版版本；重开后引用它的下游成果会标“上游已变更”。原因会记入审计，并通知项目成员和咨询师。重开后要重新复核、确认才能定版。',
    },
  },
];

type Props = {
  project: ProjectSummary;
  code: string;
  title: string;
  detail: ArtifactDetail;
  actor: Actor;
  dirty: boolean;
  saving?: boolean;
  /** Auto-saves the live draft before executing a workflow transition that requires a clean draft. */
  onEnsureSaved?: () => Promise<boolean>;
  blocking: number;
  /** Called when the user clicks a transition blocked by validation errors so we jump straight to the first error. */
  onLocateBlocking?: () => void;
  /** Validation suggestions still open (自查复核 asks about each). */
  warnings?: string[];
  /** Unresolved comment threads, shown before 确认定版. */
  openComments?: number;
};

export function ArtifactActions({
  project,
  code,
  title,
  detail,
  actor,
  dirty,
  saving = false,
  onEnsureSaved,
  blocking,
  onLocateBlocking,
  warnings = [],
  openComments = 0,
}: Props) {
  const { overview } = useProjectContext();
  const navigate = useNavigate();
  const [selfReviewing, setSelfReviewing] = useState(false);
  const status = detail.artifact?.status ?? 'not_started';
  const transition = useTransitionArtifact(project, code);
  const [savingBeforeRun, setSavingBeforeRun] = useState(false);
  const [reasonFor, setReasonFor] = useState<ActionSpec | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [introFor, setIntroFor] = useState<ActionSpec | null>(null);
  const busy = transition.isPending || savingBeforeRun || saving;

  const plan = flowPlan(status, actor);
  const specOf = (action: FlowAction): ActionSpec => {
    const spec = ACTIONS.find((a) => a.action === action)!;
    const label = flowLabel(action, status, actor);
    return label === '撤回修改'
      ? {
          ...spec,
          label,
          reason: {
            title: '撤回修改',
            description:
              '把已提交复核的表拉回来继续改，咨询师的复核会中止。写一句为什么撤回。',
          },
        }
      : { ...spec, label };
  };
  const primary = plan.primary ? specOf(plan.primary) : null;
  const rest = plan.others
    .filter((a) => ACTIONS.some((x) => x.action === a))
    .map(specOf);
  if (!primary && !rest.length && !plan.blocked && !plan.waiting) return null;

  const run = (
    spec: ActionSpec,
    reason?: string,
    answers?: SelfReviewAnswer[],
  ) =>
    transition.mutate(
      { action: spec.action, reason, answers },
      {
        onSuccess: (result) => {
          // 定版、退回、解锁重开是要紧的动作：带图标和动作的长提示；其余一句话。
          if (spec.action === 'confirm') {
            importantToast(`《${title}》已定版`, {
              icon: <Lock className='size-4' />,
              description:
                '已锁定，作为后面各表的依据；要改需企业项目负责人解锁重开。',
              action: {
                label: '查看成果',
                onClick: () =>
                  void navigate(`/projects/${project.id}/results?tab=list`),
              },
            });
          } else if (spec.action === 'returnToEdit') {
            importantToast(`《${title}》${spec.label}`, {
              icon: <Undo2 className='size-4' />,
              description: reason
                ? `原因：${reason}`
                : '这张表回到“进行中”，填表的人会收到通知。',
            });
          } else if (spec.action === 'reopen') {
            importantToast(`《${title}》已解锁重开`, {
              icon: <LockOpen className='size-4' />,
              description: result.stale.length
                ? `引用它的下游成果已标“上游已变更”：${result.stale.join('、')}`
                : '原定版版本保留；改完要重新复核、确认才能定版。',
            });
          } else {
            toast.success(`${spec.label}：已完成`);
            if (result.stale.length)
              toast.info(`已提示下游成果：${result.stale.join('、')}`);
          }
          setReasonFor(null);
          setConfirming(false);
          setSelfReviewing(false);
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );

  const needsCleanDraft = (spec: ActionSpec) =>
    spec.action === 'stepDone' ||
    spec.action === 'approve' ||
    spec.action === 'selfReview' ||
    spec.action === 'confirm' ||
    spec.action === 'forceLock';
  const blockingReasonOf = (spec: ActionSpec) =>
    blocking > 0 &&
    needsCleanDraft(spec) &&
    validationApplies(spec.action, !!detail.artifact?.exception)
      ? `还差 ${blocking} 处必须改`
      : undefined;
  const disabledReasonOf = (spec: ActionSpec) => {
    if (dirty && needsCleanDraft(spec) && !onEnsureSaved) return '请先保存修改';
    return blockingReasonOf(spec);
  };
  const trigger = async (spec: ActionSpec) => {
    const blockReason = blockingReasonOf(spec);
    if (blockReason && onLocateBlocking) {
      toast.info(`${blockReason}，已为你定位到校验问题`);
      onLocateBlocking();
      return;
    }
    if (dirty && needsCleanDraft(spec) && onEnsureSaved) {
      setSavingBeforeRun(true);
      const ok = await onEnsureSaved();
      setSavingBeforeRun(false);
      if (!ok) return;
    }
    if (spec.action === 'selfReview') setSelfReviewing(true);
    else if (spec.reason) setReasonFor(spec);
    else if (spec.action === 'confirm') setConfirming(true);
    else if (spec.action === 'stepDone' && !flowIntroSeen()) setIntroFor(spec);
    else run(spec);
  };
  const primaryReason = primary ? disabledReasonOf(primary) : undefined;
  const main = mainAction(status, actor);
  const who = main ? whoCan(main, actor) : undefined;

  return (
    <div className='flex items-center gap-1.5'>
      {rest.map((spec) => {
        const reason = disabledReasonOf(spec);
        const clickableBlocked =
          !!blockingReasonOf(spec) &&
          !!onLocateBlocking &&
          !(dirty && needsCleanDraft(spec) && !onEnsureSaved);
        return (
          <span
            key={spec.action}
            title={
              reason
                ? `${reason}${clickableBlocked ? '（点击定位）' : ''}`
                : whoCan(spec.action, actor)
            }
          >
            <Button
              variant='ghost'
              size='sm'
              disabled={busy || (!!reason && !clickableBlocked)}
              onClick={() => void trigger(spec)}
            >
              {spec.label}
            </Button>
          </span>
        );
      })}
      {primary ? (
        <span
          title={
            primaryReason
              ? `${primaryReason}${blockingReasonOf(primary) && onLocateBlocking ? '（点击定位）' : ''}`
              : who
          }
          className='flex items-center gap-1.5'
        >
          <Button
            disabled={
              busy ||
              (!!primaryReason &&
                !(blockingReasonOf(primary) && onLocateBlocking))
            }
            onClick={() => void trigger(primary)}
            size='sm'
          >
            {busy ? <Loader2 className='animate-spin' /> : null}
            {savingBeforeRun || saving
              ? '保存中…'
              : transition.isPending
                ? '处理中…'
                : primary.label}
          </Button>
        </span>
      ) : plan.waiting ? (
        <span
          className='rounded-full border px-2.5 py-1 text-xs text-muted-foreground'
          title={who}
        >
          {plan.waiting}
        </span>
      ) : plan.blocked ? (
        <span title={`${who ?? ''}${who ? ' · ' : ''}你当前的角色不能点`}>
          <Button size='sm' disabled>
            {flowLabel(plan.blocked, status, actor)}
          </Button>
        </span>
      ) : null}

      <FlowIntroDialog
        open={!!introFor}
        service={actor.service}
        pending={busy}
        onClose={() => setIntroFor(null)}
        onContinue={() => {
          markFlowIntroSeen();
          if (introFor) run(introFor);
          setIntroFor(null);
        }}
      />
      <SelfReviewDialog
        open={selfReviewing}
        code={code}
        title={title}
        warnings={warnings}
        pending={transition.isPending}
        onClose={() => setSelfReviewing(false)}
        onSubmit={(answers) =>
          run(
            ACTIONS.find((a) => a.action === 'selfReview')!,
            undefined,
            answers,
          )
        }
      />
      <ReasonDialog
        spec={reasonFor}
        pending={transition.isPending}
        onClose={() => setReasonFor(null)}
        onSubmit={run}
        project={project}
        impact={
          reasonFor?.action === 'reopen'
            ? impactList(code, overview.artifacts)
            : []
        }
      />
      <ConfirmDialog
        open={confirming}
        title={title}
        warnings={warnings}
        openComments={openComments}
        reopener={
          actor.service === 'self' ? '企业项目负责人' : '企业项目负责人或咨询师'
        }
        detail={detail}
        project={project}
        code={code}
        pending={transition.isPending}
        onClose={() => setConfirming(false)}
        onConfirm={() => run(ACTIONS.find((a) => a.action === 'confirm')!)}
      />
    </div>
  );
}

const INTRO_KEY = 'dingze:flow-intro-seen';

function flowIntroSeen(): boolean {
  try {
    return window.localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

function markFlowIntroSeen() {
  try {
    window.localStorage.setItem(INTRO_KEY, '1');
  } catch {
    // Private mode: the explanation simply shows again next time.
  }
}

const GUIDED_FLOW = [
  ['本步完成', '你这边填完了。表格仍可修改，下一步把它提交给顾问。'],
  ['顾问复核', '顾问看过后，要么通过，要么写明原因退回给你改。'],
  ['企业定版', '顾问通过后，由企业项目负责人确认定版。'],
  [
    '锁定',
    '定版后只读，作为后面各表的依据；要改由企业项目负责人或咨询师解锁重开（写原因，咨询师会收到通知）。',
  ],
] as const;

const SELF_FLOW = [
  [
    '本步完成',
    '你这边填完了。表格仍可修改，下一步由企业项目负责人对照门禁自查。',
  ],
  ['自查复核', '逐条核对书中定版门禁与常见误区，全部确认后进入待定版。'],
  ['企业定版', '企业项目负责人确认定版，正式作为下游各表的依据。'],
  ['锁定', '定版后只读；后续需要调整时，由企业项目负责人解锁重开并说明原因。'],
] as const;

/** First “本步完成”: explain what happens after it, once per browser (usability #7). */
function FlowIntroDialog({
  open,
  service,
  pending,
  onClose,
  onContinue,
}: {
  open: boolean;
  service: Actor['service'];
  pending: boolean;
  onClose: () => void;
  onContinue: () => void;
}) {
  const steps = service === 'self' ? SELF_FLOW : GUIDED_FLOW;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next ? onClose() : undefined)}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>点了“本步完成”之后会怎样？</DialogTitle>
          <DialogDescription>
            每张表都走这四步，你随时能在表头看到它走到哪了。
          </DialogDescription>
        </DialogHeader>
        <ol className='flex flex-col gap-2.5'>
          {steps.map(([name, text], i) => (
            <li key={name} className='flex gap-3 text-sm'>
              <span className='flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-foreground'>
                {i + 1}
              </span>
              <span>
                <span className='font-semibold'>{name}</span>
                <span className='text-muted-foreground'> — {text}</span>
              </span>
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={pending}>
            再改改
          </Button>
          <Button disabled={pending} onClick={onContinue}>
            {pending ? <Loader2 className='animate-spin' /> : null}
            {pending ? '提交中…' : '知道了，本步完成'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ReasonDialog({
  spec,
  pending,
  onClose,
  onSubmit,
  project,
  impact,
}: {
  spec: ActionSpec | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (spec: ActionSpec, reason: string) => void;
  project: ProjectSummary;
  /** 解锁重开前列出会受影响的下游表（影响清单）。 */
  impact: ImpactRow[];
}) {
  const [reason, setReason] = useState('');
  const shown = useRetainedValue(spec);
  const handleClose = () => {
    setReason('');
    onClose();
  };
  const submit = () => {
    if (spec && reason.trim() && !pending) {
      const text = reason.trim();
      setReason('');
      onSubmit(spec, text);
    }
  };
  return (
    <Dialog
      open={!!spec}
      onOpenChange={(open) => (!open && !pending ? handleClose() : undefined)}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{shown?.reason?.title}</DialogTitle>
          <DialogDescription>{shown?.reason?.description}</DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-1.5'>
          <Label htmlFor='transition-reason'>
            原因（必填，随审计记录保存）
          </Label>
          <Textarea
            id='transition-reason'
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </div>
        {shown?.action === 'reopen' ? (
          <div className='flex flex-col gap-1.5'>
            <div className='text-xs font-semibold'>
              影响清单：重开并重新定版后，这些表要核对
            </div>
            <div className='max-h-48 overflow-y-auto'>
              <ImpactTable project={project} rows={impact} />
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button disabled={!reason.trim() || pending} onClick={submit}>
            {pending ? <Loader2 className='animate-spin' /> : null}
            {pending ? '处理中…' : shown?.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmDialog({
  open,
  title,
  warnings,
  openComments,
  reopener,
  detail,
  project,
  code,
  pending,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  warnings: string[];
  openComments: number;
  /** Who may reopen it later: 咨询师, or the enterprise lead on a self-service project. */
  reopener: string;
  detail: ArtifactDetail;
  project: ProjectSummary;
  code: string;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const handleClose = () => {
    setAcknowledged(false);
    onClose();
  };
  const rev = detail.artifact?.currentRev;
  const current = detail.artifact?.currentVersion?.payload;
  const locked = detail.artifact?.lockedVersion;
  const summary = open
    ? confirmSummary(
        code,
        current,
        locked ? { rev: locked.rev, payload: locked.payload } : null,
        pathNamer(current),
      )
    : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? handleClose() : undefined)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle className='text-lg font-bold text-brand'>
            确认并定版《{title}》
          </DialogTitle>
          <DialogDescription>
            定版后这份成果成为正式输入，供后续成果引用。版本：v{rev}
            。之后如需修改，要由{reopener}解锁重开。
          </DialogDescription>
        </DialogHeader>
        {summary ? (
          <div className='flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-sm'>
            <div className='font-semibold'>
              {summary.firstLock
                ? '首次定版'
                : `与上一定版 v${summary.lockedRev} 相比：${summary.total ? `改了 ${summary.total} 处` : '没有改动'}`}
            </div>
            {summary.changes.length ? (
              <ul className='flex max-h-40 flex-col gap-1 overflow-y-auto text-xs'>
                {summary.changes.map((c, i) => (
                  <li key={i}>
                    <span className='text-muted-foreground'>{c.where}：</span>
                    {c.kind === 'added'
                      ? `新增 ${c.after}`
                      : c.kind === 'removed'
                        ? `删除 ${c.before}`
                        : `${c.before} → ${c.after}`}
                  </li>
                ))}
                {summary.total > summary.changes.length ? (
                  <li className='text-muted-foreground'>
                    ……另有 {summary.total - summary.changes.length}{' '}
                    处，在“修改”里看全部
                  </li>
                ) : null}
              </ul>
            ) : null}
            {warnings.length || openComments ? (
              <div className='text-xs text-[color:var(--dz-warn)]'>
                {[
                  warnings.length && `还有 ${warnings.length} 条校验建议没处理`,
                  openComments && `${openComments} 条批注未解决`,
                ]
                  .filter(Boolean)
                  .join('；')}
                ——不挡定版，但请确认可以接受。
              </div>
            ) : null}
            {summary.downstream.length ? (
              <div className='text-xs text-muted-foreground'>
                定版后，这些表以它为依据：{summary.downstream.join('、')}
              </div>
            ) : null}
          </div>
        ) : null}
        <DissentList detail={detail} project={project} code={code} />
        <label className='flex items-start gap-2 text-sm'>
          <Checkbox
            checked={acknowledged}
            onCheckedChange={(v) => setAcknowledged(v === true)}
            className='mt-0.5'
          />
          <span>我代表企业确认此版本，并知晓定版后修改需要解锁重开</span>
        </label>
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button
            disabled={!acknowledged || pending}
            onClick={onConfirm}
            className='bg-brand text-brand-foreground hover:bg-brand/90'
          >
            {pending ? <Loader2 className='animate-spin' /> : null}
            {pending ? '定版中…' : '确认定版'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** “反对但承诺执行”: dissent is recorded with the version, never as a vote. */
export function DissentList({
  detail,
  project,
  code,
}: {
  detail: ArtifactDetail;
  project: ProjectSummary;
  code: string;
}) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const record = useRecordDissent(project, code);
  const canRecord =
    detail.projectRole === 'ent_lead' || detail.projectRole === 'member';

  return (
    <div className='flex flex-col gap-2 rounded-xl border border-book-border bg-book p-3 text-sm text-book-foreground'>
      <div className='font-semibold'>
        团队异议（反对但承诺执行）· {detail.dissents.length} 条
      </div>
      {detail.dissents.map((d) => (
        <p key={d.id}>
          <span className='font-semibold'>
            {d.createdBy?.nickname ?? '成员'}：
          </span>
          {d.content}
        </p>
      ))}
      {canRecord && detail.artifact?.currentRev ? (
        open ? (
          <div className='flex flex-col gap-2'>
            <Label htmlFor='dissent' className='text-book-foreground'>
              我的异议
            </Label>
            <Textarea
              id='dissent'
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className='bg-card'
            />
            <div className='flex gap-2'>
              <Button
                size='sm'
                disabled={!draft.trim() || record.isPending}
                onClick={() =>
                  record.mutate(draft.trim(), {
                    onSuccess: () => {
                      setDraft('');
                      setOpen(false);
                      toast.success('异议已记录');
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  })
                }
              >
                记录
              </Button>
              <Button size='sm' variant='ghost' onClick={() => setOpen(false)}>
                取消
              </Button>
            </div>
          </div>
        ) : (
          <Button
            size='sm'
            variant='link'
            className='self-start px-0 text-book-foreground'
            onClick={() => setOpen(true)}
          >
            我也要记录一条异议
          </Button>
        )
      ) : null}
    </div>
  );
}

const KIND_TITLE = {
  gate: '书中定版门禁',
  pitfall: '常见的坑',
  warning: '还没处理的校验建议',
} as const;

/**
 * 自查复核（自助项目）：企业项目负责人逐条对照；每条要么确认“没问题”，要么写下为什么保持现状。
 * 服务端会按同一份清单重新核对，漏一条都过不去。
 */
function SelfReviewDialog({
  open,
  code,
  title,
  warnings,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  code: string;
  title: string;
  warnings: string[];
  pending: boolean;
  onClose: () => void;
  onSubmit: (answers: SelfReviewAnswer[]) => void;
}) {
  const items = selfReviewChecklist(code, warnings);
  const [answers, setAnswers] = useState<Record<string, SelfReviewAnswer>>({});
  const list = items.map(
    (i) => answers[i.key] ?? { key: i.key, ok: false, note: '' },
  );
  const missing = missingSelfReview(items, list);
  const set = (key: string, patch: Partial<SelfReviewAnswer>) =>
    setAnswers((a) => ({
      ...a,
      [key]: { ...(a[key] ?? { key, ok: false, note: '' }), ...patch },
    }));
  const askAi = () => {
    onClose();
    askCoach(
      `请按书中定版门禁逐条帮我自查《${title}》，每条说“通过”或“待改”并给理由：\n${items.map((i, n) => `${n + 1}. ${i.text}`).join('\n')}`,
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next ? onClose() : undefined)}
    >
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>自查复核：《{title}》</DialogTitle>
          <DialogDescription>
            这个项目是自助方式，没有人工咨询师复核。请逐条对照：没问题就勾上；不打算改的写一句理由。全部处理完才能进入待定版，记录会留在审计里。
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-4'>
          {(['gate', 'pitfall', 'warning'] as const).map((kind) => {
            const group = items.filter((i) => i.kind === kind);
            if (!group.length) return null;
            return (
              <section key={kind} className='flex flex-col gap-2'>
                <h3 className='text-sm font-semibold'>{KIND_TITLE[kind]}</h3>
                {group.map((item) => {
                  const a = answers[item.key];
                  return (
                    <div
                      key={item.key}
                      className='flex flex-col gap-1.5 rounded-lg border p-2.5'
                    >
                      <Label className='flex items-start gap-2 font-normal'>
                        <Checkbox
                          checked={!!a?.ok}
                          onCheckedChange={(v) => set(item.key, { ok: !!v })}
                          aria-label={`已对照：${item.text}`}
                        />
                        <span className='text-sm leading-snug'>
                          {item.text}
                        </span>
                      </Label>
                      {!a?.ok ? (
                        <Textarea
                          aria-label={`保持现状的理由：${item.text}`}
                          placeholder='没问题就勾上；不打算改的，写一句为什么'
                          className='min-h-12 text-sm'
                          value={a?.note ?? ''}
                          onChange={(e) =>
                            set(item.key, { note: e.target.value })
                          }
                        />
                      ) : null}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
        <DialogFooter className='items-center sm:justify-between'>
          <Button type='button' variant='ghost' onClick={askAi}>
            请数字咨询师逐条看
          </Button>
          <span className='flex items-center gap-2'>
            <span className='text-xs text-muted-foreground'>
              {missing.length
                ? `还有 ${missing.length} 条未处理`
                : '都处理完了'}
            </span>
            <Button variant='outline' onClick={onClose} disabled={pending}>
              取消
            </Button>
            <Button
              disabled={pending || missing.length > 0}
              onClick={() => onSubmit(list)}
            >
              {pending ? <Loader2 className='animate-spin' /> : null}
              {pending ? '提交中…' : '完成自查，进入待定版'}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
