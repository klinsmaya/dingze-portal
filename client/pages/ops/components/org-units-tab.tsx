import { ClipboardPaste, Network, Pencil, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  ORG_KIND_LABELS,
  ORG_KIND_NAME_LIMIT,
  ORG_KIND_SUGGESTIONS,
  orgKindFromName,
  orgKindLabel,
} from '@dingze/shared';

import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '#components/ui/empty';
import { Field, FieldGroup, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import { Textarea } from '#components/ui/textarea';
import { ImportSource } from '#components/dingze/import-source';
import { ORG_TEMPLATE } from '#lib/dingze/import-templates';
import { errorMessage } from '#lib/dingze/errors';
import { type OrgUnit, opsApi } from '#lib/dingze/ops-api';
import {
  type OrgNode,
  flattenOrgUnits,
  orgSubtreeIds,
  parseOrgTable,
} from '#lib/dingze/org-units';
import { useOpsMutation } from '#lib/dingze/ops-queries';

import { ConfirmAction } from './confirm-action';

// kind 是层级名称，企业自己定（事业部、中心、科室…）；保存时由 orgKindFromName 得出用途和要记的叫法。
// customKind：名称不在备选里，或用户选了“自定义…”，这时显示输入框。
type Draft = {
  id?: number;
  name: string;
  kind: string;
  customKind: boolean;
  parentId: number | null;
  headId: string | null;
  headName: string;
  duty: string;
};

const CUSTOM_KIND = '__custom';
const draftKind = (label: string) => ({
  kind: label,
  customKind: !ORG_KIND_SUGGESTIONS.includes(label),
});

export type OrgPerson = { id: string; name: string; username?: string };
/** Where the org is edited: a project's 资料 page (the org itself is enterprise-wide). */
export type OrgScope = {
  enterpriseId: number;
  enterpriseName: string;
  projectId?: number;
};

/** 组织部门的列表与增删改、从 Excel 粘贴；在项目「资料 › 组织与职责」里用（成员的所属部门在「成员管理 › 企业成员」里设）。 */
export function OrgUnitsEditor({
  scope,
  orgUnits,
  people,
  intro,
  actions,
  footer,
  rowExtra,
}: {
  scope: OrgScope;
  orgUnits: OrgUnit[];
  people: OrgPerson[];
  intro?: ReactNode;
  /** Extra buttons next to 新增部门 (e.g. 让数字咨询师整理). */
  actions?: ReactNode;
  footer?: ReactNode;
  /** Extra content under a unit (e.g. project members in it). */
  rowExtra?: (unitId: number) => ReactNode;
}) {
  const nodes = useMemo(() => flattenOrgUnits(orgUnits), [orgUnits]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [importing, setImporting] = useState(false);
  const remove = useOpsMutation(opsApi.deleteOrgUnit);
  const memberName = (id: string | null) =>
    people.find((m) => m.id === id)?.name ?? null;
  const ids = {
    enterpriseId: scope.enterpriseId,
    ...(scope.projectId ? { projectId: scope.projectId } : {}),
  };

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        {intro ?? (
          <p className='text-sm text-muted-foreground'>
            部门用于成员归属、责任分工、部门承接与计分卡；层级名称按贵公司的叫法填，上下级不限层数。
          </p>
        )}
        <span className='flex flex-wrap gap-2'>
          {actions}
          <Button variant='outline' onClick={() => setImporting(true)}>
            <ClipboardPaste /> 从 Excel 粘贴
          </Button>
          <Button
            onClick={() =>
              setDraft({
                name: '',
                ...draftKind(ORG_KIND_LABELS.department),
                parentId: null,
                headId: null,
                headName: '',
                duty: '',
              })
            }
          >
            <Plus /> 新增部门
          </Button>
        </span>
      </div>

      {nodes.length === 0 ? (
        <Empty className='border bg-card'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <Network />
            </EmptyMedia>
            <EmptyTitle>还没有组织部门</EmptyTitle>
            <EmptyDescription>
              定目标责阶段的责任分工、部门承接需要先建好部门。可以逐个新增、从
              Excel 粘贴，或上传组织架构资料后让数字咨询师整理。
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className='overflow-hidden rounded-xl border bg-card'>
          {nodes.map((node) => {
            const hasChildren = orgUnits.some((u) => u.parentId === node.id);
            return (
              <li
                key={node.id}
                className='flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0'
              >
                <span
                  style={{ paddingLeft: `${node.depth * 1.5}rem` }}
                  className='flex min-w-0 flex-1 flex-col'
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    {node.depth > 0 ? (
                      <span className='text-muted-foreground'>└</span>
                    ) : null}
                    <span className='truncate font-medium'>{node.name}</span>
                    <Badge variant='outline' className='shrink-0'>
                      {orgKindLabel(node)}
                    </Badge>
                    {node.headId || node.headName ? (
                      <span className='truncate text-xs text-muted-foreground'>
                        负责人：
                        {memberName(node.headId) ??
                          (node.headId
                            ? '（有账号）'
                            : `${node.headName}（无账号）`)}
                      </span>
                    ) : null}
                  </span>
                  {node.duty ? (
                    <span className='line-clamp-2 text-xs text-muted-foreground'>
                      职责：{node.duty}
                    </span>
                  ) : null}
                  {rowExtra?.(node.id)}
                </span>
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() =>
                    setDraft({
                      name: '',
                      ...draftKind(
                        node.kind === 'company'
                          ? ORG_KIND_LABELS.department
                          : ORG_KIND_LABELS.team,
                      ),
                      parentId: node.id,
                      headId: null,
                      headName: '',
                      duty: '',
                    })
                  }
                >
                  <Plus /> 下级
                </Button>
                <Button
                  variant='ghost'
                  size='icon-sm'
                  aria-label={`编辑 ${node.name}`}
                  onClick={() =>
                    setDraft({
                      id: node.id,
                      name: node.name,
                      ...draftKind(orgKindLabel(node)),
                      parentId: node.parentId,
                      headId: node.headId,
                      headName: node.headName ?? '',
                      duty: node.duty ?? '',
                    })
                  }
                >
                  <Pencil />
                </Button>
                {hasChildren ? (
                  <span title='请先移除或移出下级部门后再删除'>
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      disabled
                      aria-label={`删除 ${node.name}（有下级部门）`}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                ) : (
                  <ConfirmAction
                    trigger={
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        aria-label={`删除 ${node.name}`}
                        className='text-destructive'
                      >
                        <Trash2 />
                      </Button>
                    }
                    title={`删除“${node.name}”？`}
                    description='仍有项目成员归属的部门不能删除。'
                    confirmLabel='删除'
                    destructive
                    onConfirm={() =>
                      remove.mutateAsync(
                        { ...ids, id: node.id },
                        {
                          onSuccess: () => toast.success('已删除'),
                          onError: (error) => toast.error(errorMessage(error)),
                        },
                      )
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {footer}

      <OrgUnitDialog
        draft={draft}
        onClose={() => setDraft(null)}
        scope={scope}
        people={people}
        nodes={nodes}
      />
      <OrgImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        scope={scope}
        orgUnits={orgUnits}
        people={people}
      />
    </div>
  );
}

function OrgUnitDialog({
  draft,
  onClose,
  scope,
  people,
  nodes,
}: {
  draft: Draft | null;
  onClose: () => void;
  scope: OrgScope;
  people: OrgPerson[];
  nodes: OrgNode[];
}) {
  const [value, setValue] = useState<Draft | null>(draft);
  const [shown, setShown] = useState<Draft | null>(draft);
  if (draft !== shown) {
    setShown(draft);
    setValue(draft);
  }
  const save = useOpsMutation(opsApi.saveOrgUnit);
  const blocked = value?.id
    ? orgSubtreeIds(nodes, value.id)
    : new Set<number>();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!value) return;
    const unit = {
      id: value.id,
      name: value.name,
      parentId: value.parentId,
      headId: value.headId,
    };
    save.mutate(
      {
        enterpriseId: scope.enterpriseId,
        ...(scope.projectId ? { projectId: scope.projectId } : {}),
        ...unit,
        ...orgKindFromName(value.kind),
        name: value.name.trim(),
        headName: value.headId ? null : value.headName.trim() || null,
        duty: value.duty.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(value.id ? '已保存' : '已新增');
          onClose();
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <Dialog
      open={!!draft}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
    >
      <DialogContent className='sm:max-w-md'>
        <form onSubmit={submit} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>{value?.id ? '编辑部门' : '新增部门'}</DialogTitle>
            <DialogDescription>
              {scope.enterpriseName}
              {scope.projectId
                ? ' · 组织是企业级的，改了对本企业所有项目生效'
                : ''}
            </DialogDescription>
          </DialogHeader>
          {value ? (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor='org-name'>名称</FieldLabel>
                <Input
                  id='org-name'
                  value={value.name}
                  onChange={(e) => setValue({ ...value, name: e.target.value })}
                  required
                />
              </Field>
              <div className='grid gap-4 sm:grid-cols-2'>
                <Field>
                  <FieldLabel htmlFor='org-kind'>类型</FieldLabel>
                  {/* 备选之外选“自定义…”，按贵公司自己的叫法填；上下级由右边的“上级”定，不限层数。 */}
                  <NativeSelect
                    id='org-kind'
                    className='w-full'
                    value={value.customKind ? CUSTOM_KIND : value.kind}
                    onChange={(e) =>
                      setValue(
                        e.target.value === CUSTOM_KIND
                          ? { ...value, kind: '', customKind: true }
                          : {
                              ...value,
                              kind: e.target.value,
                              customKind: false,
                            },
                      )
                    }
                  >
                    {ORG_KIND_SUGGESTIONS.map((label) => (
                      <NativeSelectOption key={label} value={label}>
                        {label}
                      </NativeSelectOption>
                    ))}
                    <NativeSelectOption value={CUSTOM_KIND}>
                      自定义…
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor='org-parent'>上级</FieldLabel>
                  <NativeSelect
                    id='org-parent'
                    className='w-full'
                    value={value.parentId ?? ''}
                    onChange={(e) =>
                      setValue({
                        ...value,
                        parentId: e.target.value
                          ? Number(e.target.value)
                          : null,
                      })
                    }
                  >
                    <NativeSelectOption value=''>（无）</NativeSelectOption>
                    {/* 自己和自己的下级不能当上级，否则组织树绕成圈。 */}
                    {nodes
                      .filter((n) => !blocked.has(n.id))
                      .map((n) => (
                        <NativeSelectOption key={n.id} value={n.id}>
                          {'　'.repeat(n.depth)}
                          {n.name}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </Field>
              </div>
              {value.customKind ? (
                <Field>
                  <FieldLabel htmlFor='org-kind-name'>自定义类型</FieldLabel>
                  <Input
                    id='org-kind-name'
                    value={value.kind}
                    maxLength={ORG_KIND_NAME_LIMIT}
                    placeholder='按贵公司的叫法填，如 大区、分公司、工段'
                    autoFocus
                    required
                    onChange={(e) =>
                      setValue({ ...value, kind: e.target.value })
                    }
                  />
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor='org-head'>负责人</FieldLabel>
                <NativeSelect
                  id='org-head'
                  className='w-full'
                  value={value.headId ?? ''}
                  onChange={(e) =>
                    setValue({ ...value, headId: e.target.value || null })
                  }
                >
                  <NativeSelectOption value=''>
                    （没有账号 / 暂不指定）
                  </NativeSelectOption>
                  {/* 负责人有账号但不在可选名单里（如不在本项目）时保留原值，避免一保存就被清掉。 */}
                  {value.headId &&
                  !people.some((m) => m.id === value.headId) ? (
                    <NativeSelectOption value={value.headId}>
                      （保持现在的负责人）
                    </NativeSelectOption>
                  ) : null}
                  {people.map((m) => (
                    <NativeSelectOption key={m.id} value={m.id}>
                      {m.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {!value.headId ? (
                <Field>
                  <FieldLabel htmlFor='org-head-name'>
                    负责人姓名（没有账号时填写）
                  </FieldLabel>
                  <Input
                    id='org-head-name'
                    value={value.headName}
                    placeholder='如“赵部长”'
                    onChange={(e) =>
                      setValue({ ...value, headName: e.target.value })
                    }
                  />
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor='org-duty'>职责</FieldLabel>
                <Textarea
                  id='org-duty'
                  value={value.duty}
                  placeholder='这个部门主要负责什么，如“工商业与居民用户开发、客户服务、价格管理”'
                  className='min-h-20'
                  onChange={(e) => setValue({ ...value, duty: e.target.value })}
                />
              </Field>
            </FieldGroup>
          ) : null}
          <DialogFooter>
            <Button type='button' variant='outline' onClick={onClose}>
              取消
            </Button>
            <Button type='submit' disabled={save.isPending}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 从 Excel 粘贴组织表：先预览，再按名称新增或更新（同名部门更新职责和负责人）。 */
function OrgImportDialog({
  open,
  onClose,
  scope,
  orgUnits,
  people,
}: {
  open: boolean;
  onClose: () => void;
  scope: OrgScope;
  orgUnits: OrgUnit[];
  people: OrgPerson[];
}) {
  const [text, setText] = useState('');
  const importRows = useOpsMutation(opsApi.importOrgUnits);
  const { rows, problems } = parseOrgTable(text);
  const existing = new Map(orgUnits.map((u) => [u.name, u]));
  const personId = (name: string) =>
    people.find((p) => p.name === name || p.username === name)?.id ?? null;
  const run = () =>
    importRows.mutate(
      {
        enterpriseId: scope.enterpriseId,
        ...(scope.projectId ? { projectId: scope.projectId } : {}),
        rows,
      },
      {
        onSuccess: (r) => {
          toast.success(
            `已导入：新增 ${r.created} 个、更新 ${r.updated} 个${r.changes ? '；已定版的部门表会提示咨询师' : ''}`,
          );
          setText('');
          onClose();
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>从 Excel 粘贴组织表</DialogTitle>
          <DialogDescription>
            列依次是：名称、上级、类型、负责人、职责。
          </DialogDescription>
        </DialogHeader>
        <ImportSource template={ORG_TEMPLATE} onText={setText} />
        <Textarea
          autoFocus
          aria-label='组织表内容'
          className='min-h-40 font-mono text-xs'
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            '市场营销部\t\t部门\t赵部长\t工商业与居民用户开发、客户服务\n大客户组\t市场营销部\t班组\t\t重点工业用户维护'
          }
        />
        {rows.length ? (
          <ul className='max-h-48 overflow-y-auto rounded-lg border text-xs'>
            {rows.map((r) => (
              <li
                key={r.name}
                className='flex gap-2 border-b px-3 py-1.5 last:border-b-0'
              >
                <Badge variant={existing.has(r.name) ? 'secondary' : 'default'}>
                  {existing.has(r.name) ? '更新' : '新增'}
                </Badge>
                <span className='font-medium'>{r.name}</span>
                <span className='text-muted-foreground'>
                  {[
                    r.parent && `上级 ${r.parent}`,
                    orgKindLabel(r),
                    r.head &&
                      `负责人 ${r.head}${personId(r.head) ? '' : '（无账号）'}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {problems.length ? (
          <p className='text-xs text-[color:var(--dz-warn)]'>
            {problems.join('；')}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant='outline' onClick={onClose}>
            取消
          </Button>
          <Button disabled={!rows.length || importRows.isPending} onClick={run}>
            导入 {rows.length || ''} 个部门
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
