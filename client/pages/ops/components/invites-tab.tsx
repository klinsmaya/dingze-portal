import {
  INVITE_DEFAULT_AUTO_APPROVE,
  INVITE_DEFAULT_DAYS,
  PROJECT_ROLE_LABELS,
} from '@dingze/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Plus, Ticket, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '#components/ui/badge';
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
import { Field, FieldGroup, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import { Skeleton } from '#components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { Textarea } from '#components/ui/textarea';
import { CopyIconSwap, ErrorAlert } from '#components/dingze/motion';
import { ConfirmAction } from './confirm-action';
import { errorMessage } from '#lib/dingze/errors';
import { useCopyFeedback, useRetainedValue } from '#lib/dingze/motion';
import {
  type Invite,
  type InviteInput,
  type Registration,
  inviteApi,
  inviteLink,
} from '#lib/dingze/invite-api';
import type { EnterpriseDetail } from '#lib/dingze/ops-api';
import { opsKeys } from '#lib/dingze/ops-queries';
import { formatTime } from '#lib/dingze/records';

// 邀请注册：发邀请码 → 对方凭码注册。默认免审核、14 天有效，注册完直接开通（企业成员），按码上的项目和部门
// 加入；凭码进项目一律是项目成员。关掉免审核的码要在这里审核通过才开通。

const invitesKey = (enterpriseId: number) =>
  ['dingze', 'ops', 'invites', enterpriseId] as const;

export function usePendingRegistrations(enterpriseId: number) {
  const q = useQuery({
    queryKey: invitesKey(enterpriseId),
    queryFn: () => inviteApi.listInvites(enterpriseId),
  });
  return (
    q.data?.registrations.filter((r) => r.status === 'pending').length ?? 0
  );
}

function useInviteMutation<TVars, TResult>(
  enterpriseId: number,
  fn: (vars: TVars) => Promise<TResult>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: invitesKey(enterpriseId) }),
        client.invalidateQueries({
          queryKey: opsKeys.enterprise(enterpriseId),
        }),
      ]),
  });
}

function scopeText(i: Invite) {
  // 老码里运营发的“企业项目负责人”还照旧生效，标出来；其余进项目都是项目成员，不用写。
  const lead =
    i.projectRole === 'ent_lead' ? PROJECT_ROLE_LABELS.ent_lead : null;
  const scope =
    [i.projectName && `项目「${i.projectName}」`, lead, i.orgUnitName]
      .filter(Boolean)
      .join(' · ') || '只加入企业';
  return i.autoApprove ? `${scope} · 免审核` : `${scope} · 要审核`;
}

function inviteState(i: Invite): { label: string; muted: boolean } {
  if (i.status === 'disabled')
    return {
      label: i.projectArchived ? '已停用（项目已归档）' : '已停用',
      muted: true,
    };
  if (i.expiresAt && new Date(i.expiresAt).getTime() < Date.now())
    return { label: '已过期', muted: true };
  if (i.used >= i.maxUses) return { label: '名额已满', muted: true };
  return { label: '可用', muted: false };
}

export function InvitesTab({ detail }: { detail: EnterpriseDetail }) {
  const enterpriseId = detail.enterprise.id;
  const data = useQuery({
    queryKey: invitesKey(enterpriseId),
    queryFn: () => inviteApi.listInvites(enterpriseId),
  });
  const save = useInviteMutation(enterpriseId, inviteApi.saveInvite);
  const review = useInviteMutation(enterpriseId, inviteApi.reviewRegistration);
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<Registration | null>(null);
  const [showAll, setShowAll] = useState(false);
  const { isCopied, copy: copyClipboard } = useCopyFeedback();

  if (data.isLoading) return <Skeleton className='h-48 rounded-xl' />;
  if (data.error)
    return (
      <ErrorAlert
        description={errorMessage(data.error)}
        retrying={data.isFetching}
        onRetry={() => void data.refetch()}
      />
    );
  const invites = data.data?.invites ?? [];
  const registrations = data.data?.registrations ?? [];
  const pending = registrations.filter((r) => r.status === 'pending');
  const reviewed = registrations.filter((r) => r.status !== 'pending');
  const hasManualInvite = invites.some((i) => !i.autoApprove);
  const inviteOf = (r: Registration) =>
    invites.find((i) => i.id === r.inviteId);

  const copy = async (i: Invite) => {
    const ok = await copyClipboard(
      `邀请你加入「${detail.enterprise.shortName}」：${inviteLink(i.code)}\n邀请码：${i.code}`,
      String(i.id),
    );
    if (ok) toast.success('已复制邀请链接和邀请码');
    else toast.error('复制失败，请手动复制邀请码');
  };
  const approve = (r: Registration) =>
    review.mutate(
      { enterpriseId, id: r.id, approve: true },
      {
        onSuccess: () =>
          toast.success(`已通过：${r.nickname} 现在可以用自己设的密码登录`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <div className='flex flex-col gap-6'>
      {pending.length > 0 || hasManualInvite ? (
        <section className='flex flex-col gap-2'>
          <h2 className='font-heading text-base font-semibold'>
            待审核的申请{' '}
            {pending.length ? <Badge>{pending.length}</Badge> : null}
          </h2>
          {pending.length === 0 ? (
            <p className='rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground'>
              没有待审核的申请。
            </p>
          ) : (
            <div className='overflow-x-auto rounded-xl border bg-card'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>申请人</TableHead>
                    <TableHead>自述</TableHead>
                    <TableHead>邀请码 · 加入到</TableHead>
                    <TableHead>申请时间</TableHead>
                    <TableHead className='text-right'>审核</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pending.map((r) => {
                    const inv = inviteOf(r);
                    return (
                      <TableRow key={r.id}>
                        <TableCell>
                          <div className='font-medium'>{r.nickname}</div>
                          <div className='text-xs text-muted-foreground'>
                            {[r.username, r.phone, r.email]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </TableCell>
                        <TableCell className='text-sm'>
                          {r.remark || '—'}
                        </TableCell>
                        <TableCell className='text-xs'>
                          <span className='font-mono'>{inv?.code}</span>
                          <div className='text-muted-foreground'>
                            {inv ? scopeText(inv) : ''}
                          </div>
                        </TableCell>
                        <TableCell className='text-xs text-muted-foreground'>
                          {formatTime(r.createdAt)}
                        </TableCell>
                        <TableCell className='text-right whitespace-nowrap'>
                          <Button
                            size='sm'
                            disabled={review.isPending}
                            onClick={() => approve(r)}
                            aria-label={`通过 ${r.nickname}`}
                          >
                            <Check /> 通过
                          </Button>{' '}
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={review.isPending}
                            onClick={() => setRejecting(r)}
                            aria-label={`不通过 ${r.nickname}`}
                          >
                            <X /> 不通过
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      ) : null}

      <section className='flex flex-col gap-2'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='font-heading text-base font-semibold'>邀请码</h2>
          <Button size='sm' onClick={() => setCreating(true)}>
            <Plus /> 新建邀请码
          </Button>
        </div>
        {invites.length === 0 ? (
          <p className='rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground'>
            还没有邀请码。
          </p>
        ) : (
          <div className='overflow-x-auto rounded-xl border bg-card'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>邀请码</TableHead>
                  <TableHead>加入到</TableHead>
                  <TableHead>名额</TableHead>
                  <TableHead>有效期</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className='text-right'>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invites.map((i) => {
                  const state = inviteState(i);
                  return (
                    <TableRow key={i.id}>
                      <TableCell>
                        <div className='font-mono font-medium tracking-wider'>
                          {i.code}
                        </div>
                        <div className='text-xs text-muted-foreground'>
                          {[i.note, i.createdBy && `${i.createdBy} 发`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </TableCell>
                      <TableCell className='text-sm'>{scopeText(i)}</TableCell>
                      <TableCell className='tabular-nums'>
                        {i.used} / {i.maxUses}
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {i.expiresAt
                          ? formatTime(i.expiresAt).slice(0, 10)
                          : '不限'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={state.muted ? 'outline' : 'secondary'}>
                          {state.label}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-right whitespace-nowrap'>
                        {i.status === 'active' ? (
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => void copy(i)}
                            aria-label={`复制邀请链接 ${i.code}`}
                          >
                            <CopyIconSwap copied={isCopied(String(i.id))} />{' '}
                            {isCopied(String(i.id)) ? '已复制' : '复制链接'}
                          </Button>
                        ) : null}{' '}
                        {i.status === 'active' ? (
                          <ConfirmAction
                            trigger={
                              <Button
                                size='sm'
                                variant='ghost'
                                className='text-destructive hover:text-destructive'
                                disabled={save.isPending}
                              >
                                停用
                              </Button>
                            }
                            title={`停用邀请码 ${i.code}？`}
                            description='停用后其他人不能再用这个邀请码注册，随时可以重新启用。'
                            confirmLabel='停用'
                            destructive
                            onConfirm={() =>
                              save
                                .mutateAsync({
                                  enterpriseId,
                                  id: i.id,
                                  projectId: i.projectId,
                                  orgUnitId: i.orgUnitId,
                                  maxUses: i.maxUses,
                                  expiresAt: i.expiresAt,
                                  note: i.note ?? undefined,
                                  autoApprove: i.autoApprove,
                                  status: 'disabled',
                                })
                                .then(() =>
                                  toast.success('已停用，这个码不能再用来申请'),
                                )
                                .catch((e) => {
                                  toast.error(errorMessage(e));
                                  throw e;
                                })
                            }
                          />
                        ) : (
                          <Button
                            size='sm'
                            variant='ghost'
                            disabled={save.isPending}
                            onClick={() =>
                              save.mutate(
                                {
                                  enterpriseId,
                                  id: i.id,
                                  projectId: i.projectId,
                                  orgUnitId: i.orgUnitId,
                                  maxUses: i.maxUses,
                                  expiresAt: i.expiresAt,
                                  note: i.note ?? undefined,
                                  autoApprove: i.autoApprove,
                                  status: 'active',
                                },
                                {
                                  onSuccess: () => toast.success('已重新启用'),
                                  onError: (e) => toast.error(errorMessage(e)),
                                },
                              )
                            }
                          >
                            启用
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {reviewed.length ? (
        <section className='flex flex-col gap-2'>
          <h2 className='font-heading text-base font-semibold'>审核记录</h2>
          <ul className='divide-y rounded-xl border bg-card text-sm'>
            {(showAll ? reviewed : reviewed.slice(0, 5)).map((r) => (
              <li
                key={r.id}
                className='flex flex-wrap items-center gap-2 px-4 py-2'
              >
                <Badge
                  variant={r.status === 'approved' ? 'secondary' : 'outline'}
                >
                  {r.status === 'approved' ? '已通过' : '未通过'}
                </Badge>
                <span className='font-medium'>{r.nickname}</span>
                <span className='text-muted-foreground'>{r.username}</span>
                {r.reason ? (
                  <span className='text-muted-foreground'>
                    原因：{r.reason}
                  </span>
                ) : null}
                <span className='ml-auto text-xs text-muted-foreground'>
                  {r.reviewedBy} · {formatTime(r.reviewedAt)}
                </span>
              </li>
            ))}
          </ul>
          {reviewed.length > 5 ? (
            <Button
              size='sm'
              variant='ghost'
              className='self-start'
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? '收起审核记录' : `显示全部 ${reviewed.length} 条`}
            </Button>
          ) : null}
        </section>
      ) : null}

      {creating ? (
        <InviteDialog
          detail={detail}
          onClose={() => setCreating(false)}
          onCreated={(code) => void copy(code)}
          save={save.mutateAsync}
        />
      ) : null}
      <RejectDialog
        registration={rejecting}
        pending={review.isPending}
        onClose={() => setRejecting(null)}
        onReject={(reason) =>
          rejecting &&
          review.mutate(
            { enterpriseId, id: rejecting.id, approve: false, reason },
            {
              onSuccess: () => {
                toast.success('已标为不通过');
                setRejecting(null);
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          )
        }
      />
    </div>
  );
}

function InviteDialog({
  detail,
  onClose,
  onCreated,
  save,
}: {
  detail: EnterpriseDetail;
  onClose: () => void;
  onCreated: (invite: Invite) => void;
  save: (values: InviteInput) => Promise<Invite>;
}) {
  const projects = detail.projects.filter((p) => p.status !== 'archived');
  const [projectId, setProjectId] = useState(
    projects.length === 1 ? String(projects[0].id) : '',
  );
  const [orgUnitId, setOrgUnitId] = useState('');
  const [maxUses, setMaxUses] = useState('20');
  const [expiresAt, setExpiresAt] = useState(() =>
    new Date(Date.now() + INVITE_DEFAULT_DAYS * 86400_000)
      .toISOString()
      .slice(0, 10),
  );
  const [note, setNote] = useState('');
  // 默认免审核：训练营和内训都是几十人一起进来，审核一遍太重；需要把关时再关掉。
  const [autoApprove, setAutoApprove] = useState(INVITE_DEFAULT_AUTO_APPROVE);
  const [busy, setBusy] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const invite = await save({
        enterpriseId: detail.enterprise.id,
        projectId: projectId ? Number(projectId) : null,
        orgUnitId: orgUnitId ? Number(orgUnitId) : null,
        maxUses: Number(maxUses) || 20,
        // 到期日当天整天有效。
        expiresAt: expiresAt
          ? new Date(`${expiresAt}T23:59:59`).toISOString()
          : null,
        note: note.trim() || undefined,
        autoApprove,
      });
      onClose();
      onCreated({
        ...invite,
        used: 0,
        projectName: null,
        orgUnitName: null,
        createdBy: null,
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className='sm:max-w-lg'>
        <form onSubmit={(e) => void submit(e)} className='flex flex-col gap-5'>
          <DialogHeader>
            <DialogTitle className='flex items-center gap-2'>
              <Ticket className='size-4' /> 新建邀请码
            </DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor='inv-project'>加入项目</FieldLabel>
              <NativeSelect
                id='inv-project'
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <NativeSelectOption value=''>只加入企业</NativeSelectOption>
                {projects.map((p) => (
                  <NativeSelectOption key={p.id} value={String(p.id)}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor='inv-dept'>所属部门</FieldLabel>
              <NativeSelect
                id='inv-dept'
                value={orgUnitId}
                onChange={(e) => setOrgUnitId(e.target.value)}
              >
                <NativeSelectOption value=''>不指定</NativeSelectOption>
                {detail.orgUnits.map((u) => (
                  <NativeSelectOption key={u.id} value={String(u.id)}>
                    {u.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <div className='grid gap-4 sm:grid-cols-2'>
              <Field>
                <FieldLabel htmlFor='inv-max'>名额</FieldLabel>
                <Input
                  id='inv-max'
                  type='number'
                  min={1}
                  max={500}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor='inv-expires'>有效到</FieldLabel>
                <Input
                  id='inv-expires'
                  type='date'
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </Field>
            </div>
            <label className='flex items-start gap-2 text-sm'>
              <Checkbox
                checked={autoApprove}
                onCheckedChange={(v) => setAutoApprove(v === true)}
                className='mt-0.5'
              />
              <span>免审核</span>
            </label>
            <Field>
              <FieldLabel htmlFor='inv-note'>备注</FieldLabel>
              <Input
                id='inv-note'
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder='例如：储能事业部新同事'
                maxLength={100}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={onClose}
              disabled={busy}
            >
              取消
            </Button>
            <Button type='submit' disabled={busy}>
              {busy ? <Loader2 className='animate-spin' /> : null}
              {busy ? '生成中…' : '生成邀请码'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  registration,
  pending,
  onClose,
  onReject,
}: {
  registration: Registration | null;
  pending: boolean;
  onClose: () => void;
  onReject: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const shown = useRetainedValue(registration);
  const submit = () => {
    if (reason.trim() && !pending) onReject(reason.trim());
  };
  return (
    <Dialog
      open={!!registration}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setReason('');
          onClose();
        }
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>不通过：{shown?.nickname}</DialogTitle>
          <DialogDescription>
            原因会记入审核记录；申请人登录时会看到“没有通过审核”。
          </DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label='不通过的原因'
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          placeholder='例如：不是本企业员工'
          autoFocus
        />
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button
            variant='destructive'
            disabled={!reason.trim() || pending}
            onClick={submit}
          >
            {pending ? <Loader2 className='animate-spin' /> : null}
            {pending ? '提交中…' : '不通过'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
