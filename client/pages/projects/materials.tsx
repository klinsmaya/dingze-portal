import { samePayload } from '#lib/dingze/stable-json';
import {
  ArrowRight,
  Building2,
  CheckCheck,
  ClipboardPaste,
  Download,
  Eye,
  FileCheck2,
  FileUp,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useCurrentUser } from '#lib/dingze/account-api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import {
  PROFILE_CATEGORIES,
  PROFILE_STATUS_LABELS,
  type ProfileItem,
  canManageLibrary,
  canSetProfileStatus,
  getArtifactDef,
  isArtifactCode,
  orgKindFromName,
  orgKindLabel,
  profileItem,
} from '@dingze/shared';

import {
  CoachContextScope as AIPageContextScope,
  defineCoachTool as defineAIFrontendTool,
  useCoachPageHandle as useAIPageElementHandle,
} from '#lib/dingze/coach-runtime';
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
import { Input } from '#components/ui/input';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import { Skeleton } from '#components/ui/skeleton';
import { Textarea } from '#components/ui/textarea';
import { type ProposedChange, applyChanges } from '#lib/dingze/changes';
import { PROPOSE_TOOL } from '#lib/dingze/coach';
import { errorMessage } from '#lib/dingze/errors';
import { MATERIAL_ACCEPT } from '#lib/dingze/extract-text';
import { SEARCH_MATERIALS_TOOL } from '#lib/dingze/material-tools';
import {
  type MaterialSummary,
  downloadOriginal,
  useAddMaterial,
  useAttachments,
  useDeleteMaterial,
  useMaterials,
  useProfile,
  useSaveProfile,
  useSetMaterialLibrary,
  useSetMaterialShared,
} from '#lib/dingze/materials-api';
import { opsApi } from '#lib/dingze/ops-api';
import { formatTime } from '#lib/dingze/records';
import { stageEntryCode, workspacePath } from '#lib/dingze/progress';
import { cn } from '#lib/utils';
import { ErrorAlert } from '#components/dingze/motion';
import { useConfirm } from '#components/dingze/confirm';
import { scrollIntoViewSmooth } from '#lib/dingze/motion';
import { ConfirmAction } from '#pages/ops/components/confirm-action';

import { OrgUnitsEditor } from '../ops/components/org-units-tab';
import { CoachPanel, askCoach } from './components/coach-panel';
import { TextCell } from './editors/kit';
import { EmptyState } from '#components/dingze/empty-state';
import {
  MaterialViewer,
  useMaterialUpload,
} from './components/material-shared';
import { OrgView } from './components/org-view';
import { useProjectContext } from './project-context';

const STATUS_TONE: Record<ProfileItem['status'], string> = {
  draft: 'border-input text-muted-foreground',
  reviewed: 'bg-status-review text-status-review-foreground',
  confirmed: 'bg-status-locked text-status-locked-foreground',
};

function PasteDialog({
  open,
  onClose,
  onSubmit,
  pending,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (title: string, text: string) => Promise<boolean>;
  pending: boolean;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const submit = async () => {
    if (!text.trim() || pending) return;
    const ok = await onSubmit(title.trim() || '文字资料', text);
    if (ok) {
      setTitle('');
      setText('');
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onClose() : undefined)}
    >
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>粘贴文字资料</DialogTitle>
          <DialogDescription>
            会议纪要、访谈记录、网页摘录等，粘贴后作为一份资料保存。
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label='资料标题'
          autoFocus
          placeholder='标题，如“2025 年年终经营分析会纪要”'
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Textarea
          aria-label='资料内容'
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void submit();
            }
          }}
          className='min-h-64'
        />
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button
            disabled={!text.trim() || pending}
            onClick={() => void submit()}
          >
            {pending ? '保存中…' : '保存资料'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 已确认成果：只放一张链接卡，成果的唯一入口在「成果」（开营前 UX 改版 M1、M2）。规格把它列为资料分类，数字咨询师仍按定版内容引用。 */
function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function MaterialLibrary({
  materials,
  canEdit,
  canShare,
  canDeleteAny,
  currentUserId,
}: {
  materials: MaterialSummary[];
  canEdit: boolean;
  canShare: boolean;
  canDeleteAny: boolean;
  currentUserId: string | null;
}) {
  const { project } = useProjectContext();
  const add = useAddMaterial(project);
  const remove = useDeleteMaterial(project);
  const share = useSetMaterialShared(project);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);
  // 上传时就标成企业共用；传完自动取消勾选，免得后面的项目专属资料被顺手共用出去。
  const [shareNew, setShareNew] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);

  const uploadFiles = useMaterialUpload({ offerFill: true });
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    await uploadFiles(files, { shared: canShare && shareNew });
    setBusy(false);
    setShareNew(false);
    if (fileRef.current) fileRef.current.value = '';
  };
  // 拖拽上传：拖到上传区松手即传（测试反馈 12）。
  const [dragging, setDragging] = useState(false);
  const empty = materials.length === 0;

  return (
    <section aria-labelledby='library' className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <h2 id='library' className='font-heading text-lg font-bold text-brand'>
          ① 上传资料
        </h2>
        <span className='text-xs text-muted-foreground'>
          保存原件，并提取文字供数字咨询师检索、注明出处；只有本项目成员能查看和下载，设为「企业共用」的本企业其他项目也能用
        </span>
      </div>
      {canEdit ? (
        <div
          data-dragging={dragging || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void upload(e.dataTransfer.files);
          }}
          className={cn(
            'flex items-center gap-x-4 gap-y-2 rounded-xl border-2 border-dashed px-4 transition-[background-color,border-color,scale] duration-(--duration-fast) ease-(--ease-out)',
            empty ? 'flex-col py-10 text-center' : 'flex-wrap py-3',
            dragging
              ? 'scale-[1.005] border-primary bg-primary/10'
              : 'border-primary/40 bg-primary/5',
          )}
        >
          <input
            ref={fileRef}
            type='file'
            multiple
            accept={MATERIAL_ACCEPT}
            className='hidden'
            onChange={(e) => void upload(e.target.files)}
          />
          <FileUp
            className={cn('shrink-0 text-primary', empty ? 'size-8' : 'size-5')}
            aria-hidden
          />
          <div className={cn('min-w-0', !empty && 'flex-1')}>
            <div className='text-sm font-semibold'>
              {dragging ? '松手即可上传' : '把文件拖到这里上传'}
            </div>
            <div className='text-xs text-muted-foreground'>
              {empty ? '企业简介、组织架构、上年经营复盘等；' : ''}
              Word、PDF、Excel、txt，单个不超过 20 MB
            </div>
          </div>
          <div className='flex flex-wrap items-center justify-center gap-2'>
            {canShare ? (
              <label
                className='flex items-center gap-1.5 pr-1 text-sm'
                title='企业简介、组织架构这类每个项目都要用的资料：勾上再上传，本企业其他项目不用重传'
              >
                <Checkbox
                  checked={shareNew}
                  onCheckedChange={(next) => setShareNew(next === true)}
                />
                企业共用
              </label>
            ) : null}
            <Button
              size={empty ? 'lg' : 'default'}
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <FileUp /> {busy ? '上传中…' : '选择文件上传'}
            </Button>
            <Button
              size={empty ? 'lg' : 'default'}
              variant='ghost'
              onClick={() => setPasting(true)}
            >
              <ClipboardPaste /> 粘贴文字
            </Button>
          </div>
        </div>
      ) : null}
      {empty ? (
        canEdit ? null : (
          <EmptyState className='py-10' text='还没有资料。' />
        )
      ) : (
        <ul className='overflow-hidden rounded-xl border bg-card'>
          {materials.map((m) => (
            <li
              key={m.id}
              className='flex flex-wrap items-center gap-3 border-b px-4 py-2.5 text-sm last:border-b-0'
            >
              <span className='w-10 text-xs text-muted-foreground tabular-nums'>
                #{m.id}
              </span>
              <span className='min-w-0 flex-1'>
                <span className='font-medium'>{m.title}</span>
                {m.shared ? (
                  <Badge variant='secondary' className='ml-2'>
                    企业共用{m.fromProject ? ` · 来自《${m.fromProject}》` : ''}
                  </Badge>
                ) : null}
                <span className='block text-xs text-muted-foreground'>
                  {m.kind === 'note' ? '粘贴的文字' : m.fileName}
                  {[
                    m.hasFile ? `原件 ${formatSize(m.size)}` : '',
                    m.chars ? `可检索 ${m.chars} 字` : '无可检索文字',
                    m.by,
                    formatTime(m.at),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              {m.hasFile ? (
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() =>
                    void downloadOriginal(project, m).catch((e) =>
                      toast.error(errorMessage(e)),
                    )
                  }
                >
                  <Download /> 原件
                </Button>
              ) : null}
              <Button
                variant='ghost'
                size='sm'
                disabled={!m.chars}
                title={!m.chars ? '这份资料没有提取出文字' : undefined}
                onClick={() => setViewing(m.id)}
              >
                <Eye /> 文字
              </Button>
              {canShare && !m.fromProject ? (
                <Button
                  variant='ghost'
                  size='sm'
                  disabled={share.isPending}
                  title={
                    m.shared
                      ? '取消后，本企业其他项目不再能用这份资料'
                      : '企业简介、组织架构这类每个项目都要用的资料：设为共用后，本企业其他项目不用重传'
                  }
                  onClick={() =>
                    share.mutate(
                      { id: m.id, shared: !m.shared },
                      {
                        onSuccess: () =>
                          toast.success(
                            m.shared ? '已取消企业共用' : '已设为企业共用',
                          ),
                        onError: (e) => toast.error(errorMessage(e)),
                      },
                    )
                  }
                >
                  <Building2 /> {m.shared ? '取消共用' : '设为企业共用'}
                </Button>
              ) : null}
              {canEdit &&
              !m.fromProject &&
              (canDeleteAny || m.byId === currentUserId) ? (
                <ConfirmAction
                  trigger={
                    <Button
                      variant='ghost'
                      size='sm'
                      className='text-destructive hover:text-destructive'
                      aria-label={`删除资料《${m.title}》`}
                    >
                      <Trash2 />
                    </Button>
                  }
                  title={`删除资料《${m.title}》？`}
                  description={`原件和提取的文字一起删除，数字咨询师不再能检索到它。${m.shared ? '这是企业共用资料，本企业其他项目也不再能用。' : ''}`}
                  confirmLabel='删除'
                  destructive
                  onConfirm={() =>
                    remove
                      .mutateAsync(m.id)
                      .then(() => toast.success('资料已删除'))
                      .catch((e) => {
                        toast.error(errorMessage(e));
                        throw e;
                      })
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <PasteDialog
        open={pasting}
        pending={add.isPending}
        onClose={() => setPasting(false)}
        onSubmit={async (title, text) => {
          try {
            await add.mutateAsync({
              title,
              kind: 'note',
              text,
              ...(canShare && shareNew ? { shared: true } : {}),
            });
            setPasting(false);
            setShareNew(false);
            toast.success('资料已保存');
            return true;
          } catch (e) {
            toast.error(errorMessage(e));
            return false;
          }
        }}
      />
      <MaterialViewer id={viewing} onClose={() => setViewing(null)} />
    </section>
  );
}

/**
 * 成员上传的材料（定稿方案三-2）：成员在填表时传的附件，默认不在资料库里；企业管理员 / 咨询师在这里
 * 挑有用的「加入资料库」，加入后数字咨询师才检索得到。已加入的在上面的资料库列表里。
 */
function MemberUploads() {
  const { project } = useProjectContext();
  const list = useAttachments(project);
  const setLibrary = useSetMaterialLibrary(project);
  const [viewing, setViewing] = useState<number | null>(null);
  const items = (list.data ?? []).filter((m) => !m.inLibrary);
  if (!items.length) return null;
  return (
    <section aria-labelledby='member-uploads' className='flex flex-col gap-2'>
      <h3 id='member-uploads' className='font-heading font-bold text-brand'>
        成员上传的材料 · {items.length}
      </h3>
      <ul className='overflow-hidden rounded-xl border bg-card'>
        {items.map((m) => (
          <li
            key={m.id}
            className='flex flex-wrap items-center gap-3 border-b px-4 py-2.5 text-sm last:border-b-0'
          >
            <span className='min-w-0 flex-1'>
              <span className='font-medium'>{m.title}</span>
              <span className='block text-xs text-muted-foreground'>
                {[
                  m.artifactCode && isArtifactCode(m.artifactCode)
                    ? `《${getArtifactDef(m.artifactCode).plain}》`
                    : '',
                  m.by,
                  formatTime(m.at),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {m.hasFile ? (
              <Button
                variant='ghost'
                size='sm'
                onClick={() =>
                  void downloadOriginal(project, m).catch((e) =>
                    toast.error(errorMessage(e)),
                  )
                }
              >
                <Download /> 原件
              </Button>
            ) : null}
            <Button
              variant='ghost'
              size='sm'
              disabled={!m.chars}
              onClick={() => setViewing(m.id)}
            >
              <Eye /> 文字
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={setLibrary.isPending}
              onClick={() =>
                setLibrary.mutate(
                  { id: m.id, inLibrary: true },
                  { onError: (e) => toast.error(errorMessage(e)) },
                )
              }
            >
              加入资料库
            </Button>
          </li>
        ))}
      </ul>
      <MaterialViewer id={viewing} onClose={() => setViewing(null)} />
    </section>
  );
}

/** 资料与画像: the enterprise's materials and the profile (事实 / 假设 / 未知 / 待补) built from them. */
// 顺序按客户做事的顺序：先传资料，再整理画像，再填组织（2026-11 甲方反馈：上传按钮藏太深）。
const MATERIAL_TABS = [
  ['library', '① 上传资料'],
  ['profile', '② 企业画像'],
  ['org', '③ 组织与职责'],
] as const;
type MaterialTab = (typeof MATERIAL_TABS)[number][0];
/** 本阶段三小步各自的“下一步”：前两步往下一小步走，最后一步才离开资料进入战略解码。 */
const NEXT_LABEL: Record<MaterialTab, string> = {
  library: '下一步：确认企业画像',
  profile: '下一步：组织与职责',
  org: '完成资料准备，进入战略解码',
};

/** 让数字咨询师从资料库整理画像或组织架构：只出修改卡，确认后才写入。 */
const AI_ASK = {
  profile:
    '请先查阅资料库里的资料，把企业画像整理出来：能确认的写成“事实”，规划依赖但未验证的写成“假设”，不清楚的写成“未知”，需要企业补的写成“待补”，每条注明来源资料编号。已有的条目不要重复。整理好后给我修改卡确认。',
  org: '请先查阅资料库里的组织架构图、部门职责说明等资料，把本企业的组织架构整理出来：部门名称、上级、类型（公司 / 部门 / 团队）、负责人和主要职责。已有的同名部门只补缺的职责和负责人，资料里没有的部门不要编。整理好后给我修改卡确认。',
} as const;

function askAI(kind: keyof typeof AI_ASK) {
  scrollIntoViewSmooth(document.querySelector('[data-dingze-coach]'), {
    block: 'nearest',
  });
  askCoach(AI_ASK[kind]);
}

/** ③ 组织与职责：企业管理员、企业项目负责人、咨询师在这里直接维护（企业级，对本企业所有项目生效）；其他人只读。 */
function OrgSection({
  canEditOrg,
  onAI,
}: {
  canEditOrg: boolean;
  onAI: () => void;
}) {
  const { project, overview } = useProjectContext();
  const team = overview.team ?? [];
  if (!canEditOrg || !project.enterprise?.id)
    return <OrgView orgUnits={overview.orgUnits ?? []} team={team} />;
  const people = team
    .filter((m) => m.projectRole !== 'consultant')
    .map((m) => ({ id: m.userId, name: m.nickname }));
  const unplaced = team.filter(
    (m) => !m.orgUnitId && m.projectRole !== 'consultant',
  );
  return (
    <section aria-labelledby='org' className='flex flex-col gap-3'>
      <h2 id='org' className='font-heading text-lg font-bold text-brand'>
        ③ 组织与职责
      </h2>
      <OrgUnitsEditor
        scope={{
          enterpriseId: project.enterprise.id,
          enterpriseName: project.enterprise.shortName,
          projectId: project.id,
        }}
        orgUnits={overview.orgUnits ?? []}
        people={people}
        intro={
          <p className='min-w-60 flex-1 text-sm text-muted-foreground'>
            部门、负责人和职责。责任分工矩阵、部门承接、部门计划书都会用到；组织是企业级的，改了对本企业所有项目生效，已定版的部门表只提示、不自动改。
          </p>
        }
        actions={
          <Button
            variant='outline'
            onClick={onAI}
            title='数字咨询师查阅资料库后提出组织部门，你确认后写入'
          >
            <Sparkles /> 从资料整理组织架构
          </Button>
        }
        rowExtra={(unitId) => {
          const members = team.filter((m) => m.orgUnitId === unitId);
          return members.length ? (
            <span className='text-xs text-muted-foreground'>
              本项目成员：{members.map((m) => m.nickname).join('、')}
            </span>
          ) : null;
        }}
        footer={
          unplaced.length ? (
            <p className='text-xs text-[color:var(--dz-warn)]'>
              还没归到部门的项目成员：
              {unplaced.map((m) => m.nickname).join('、')}
              （企业管理员在「成员管理 › 企业成员」里设置所属部门）
            </p>
          ) : null
        }
      />
    </section>
  );
}

export default function MaterialsPage() {
  // 页签记在地址里（?tab=org），从左栏“组织与职责”“资料库”等带锚点（#org、#library）进来也打开对应页签。
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const fromHash =
    hash === '#org'
      ? 'org'
      : hash === '#library'
        ? 'library'
        : hash === '#profile'
          ? 'profile'
          : null;
  const tab: MaterialTab = (MATERIAL_TABS.map(([k]) => k) as string[]).includes(
    params.get('tab') ?? '',
  )
    ? (params.get('tab') as MaterialTab)
    : (fromHash ?? 'library');
  const setTab = (next: MaterialTab) =>
    setParams(next === 'library' ? {} : { tab: next }, { replace: true });
  const tabIndex = MATERIAL_TABS.findIndex(([k]) => k === tab);
  const { project, overview } = useProjectContext();
  const materials = useMaterials(project);
  const profile = useProfile(project);
  const save = useSaveProfile(project);
  const role = overview.projectRole;
  const isAdmin = overview.isConsultAdmin;
  const canEdit = isAdmin || (!!role && role !== 'readonly');
  const me = useCurrentUser();
  const identity = { data: me.id ? { id: me.id } : undefined };

  const [profileState, setProfileState] = useState<{
    token: string;
    items: ProfileItem[];
    rev: number;
  } | null>(null);
  const serverItems = profile.data?.items;
  const serverRev = profile.data?.rev ?? 0;
  const serverToken = profile.data
    ? `${profile.data.rev}:${profile.dataUpdatedAt}`
    : '';
  const items =
    profileState && profileState.rev === serverRev
      ? profileState.items
      : (serverItems ?? []);
  const baseRev =
    profileState && profileState.rev === serverRev
      ? profileState.rev
      : serverRev;
  const setItems = (
    updater: ProfileItem[] | ((prev: ProfileItem[]) => ProfileItem[]),
  ) => {
    setProfileState((prev) => {
      const current =
        prev && prev.rev === serverRev ? prev.items : (serverItems ?? []);
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { token: serverToken, items: next, rev: serverRev };
    });
  };
  const dirty = !samePayload(items, serverItems ?? []);
  const { confirm } = useConfirm();
  const persist = (next: ProfileItem[], rev = baseRev) =>
    save.mutateAsync({ items: next, baseRev: rev }).then((result) => {
      setProfileState({
        token: `${result.rev}:${Date.now()}`,
        items: result.items,
        rev: result.rev,
      });
      return result;
    });
  const onSave = () =>
    persist(items).then(
      () => toast.success('画像已保存'),
      (e) => toast.error(errorMessage(e)),
    );
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });
  const patch = (id: string, change: Partial<ProfileItem>) =>
    setItems((list) =>
      list.map((i) => (i.id === id ? { ...i, ...change } : i)),
    );
  // Ctrl / ⌘ + S 保存企业画像；离开页面或刷新时若画像有未保存改动则提示。
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (dirty && !save.isPending) void onSaveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit, dirty, save.isPending]);
  const leaveAllowed = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const guard = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = (event.target as HTMLElement | null)?.closest?.(
        'a[href]',
      ) as HTMLAnchorElement | null;
      if (!link || link.target === '_blank' || link.hasAttribute('download'))
        return;
      const to = new URL(link.href, window.location.href);
      if (
        to.origin !== window.location.origin ||
        to.pathname === window.location.pathname
      )
        return;
      if (leaveAllowed.current) {
        leaveAllowed.current = false;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      void confirm({
        title: '离开资料页？',
        description: '企业画像有未保存的修改，离开后会丢失。',
        confirmLabel: '不保存，离开',
        destructive: true,
      }).then((ok) => {
        if (!ok || !link.isConnected) return;
        leaveAllowed.current = true;
        link.click();
      });
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', guard, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', guard, true);
    };
  }, [dirty, confirm]);
  // path-based proposal tool as the workspace; nothing is written until the user approves.
  // 组织是企业级的：企业管理员不是项目负责人也能改；运营（运营管理员、咨询管理员）也在这里改。
  const canEditOrg =
    isAdmin ||
    overview.memberTier === 'ops' ||
    !!overview.isEntAdmin ||
    role === 'ent_lead' ||
    role === 'consultant';
  const client = useQueryClient();
  const latest = useRef({
    items,
    baseRev,
    canEdit,
    canEditOrg,
    enterpriseId: project.enterprise?.id ?? 0,
  });
  const persistRef = useRef(persist);
  useEffect(() => {
    latest.current = {
      items,
      baseRev,
      canEdit,
      canEditOrg,
      enterpriseId: project.enterprise?.id ?? 0,
    };
    persistRef.current = persist;
  });
  const tools = useMemo(
    () => [
      defineAIFrontendTool({
        name: PROPOSE_TOOL,
        title: '建议写入企业画像或组织架构',
        description:
          "把整理出的内容写入企业画像或组织架构，用户确认后才写入。企业画像：path 用 items.+ 新增（值为完整对象 {id, category: fact|assumption|unknown|todo, topic, content, source: 资料编号字符串或空, status: 'draft'}），或 items.<id>.content 修改。组织架构：path 用 org.+，值为 {name, parent?: 上级部门名称, kind?: 层级名称，照企业自己的叫法写（如 集团、公司、事业部、中心、部门、科室、团队、班组）, head?: 负责人姓名, duty?: 职责}，上级排在下级前面；同名部门会更新。组织是企业级的，对本企业所有项目生效。",
        permission: 'ASK',
        inputSchema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            changes: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  path: { type: 'string' },
                  label: { type: 'string' },
                  value: {},
                },
                required: ['path', 'label', 'value'],
              },
            },
          },
          required: ['summary', 'changes'],
        },
        execute: async (args: unknown) => {
          const changes = (args as { changes?: ProposedChange[] })?.changes;
          if (!Array.isArray(changes) || !changes.length)
            return { status: 'error', content: '没有要写入的内容。' };
          const orgChanges = changes.filter(
            (c) => c.path === 'org.+' || c.path.startsWith('org.'),
          );
          const profileChanges = changes.filter((c) => !orgChanges.includes(c));
          const done: string[] = [];
          try {
            if (orgChanges.length) {
              if (!latest.current.canEditOrg)
                return {
                  status: 'error',
                  content:
                    '当前用户不能维护组织架构（由企业项目负责人、咨询师或企业管理员维护）。',
                };
              const rows = orgChanges
                .map(
                  (c) =>
                    c.value as {
                      name?: unknown;
                      parent?: unknown;
                      kind?: unknown;
                      head?: unknown;
                      duty?: unknown;
                    },
                )
                .filter((v) => v && typeof v.name === 'string' && v.name.trim())
                .map((v) => ({
                  name: String(v.name).trim(),
                  parent:
                    typeof v.parent === 'string' ? v.parent.trim() : undefined,
                  ...orgKindFromName(v.kind),
                  head: typeof v.head === 'string' ? v.head.trim() : undefined,
                  duty: typeof v.duty === 'string' ? v.duty.trim() : undefined,
                }));
              if (!rows.length)
                return { status: 'error', content: '组织部门缺少名称。' };
              const r = await opsApi.importOrgUnits({
                enterpriseId: latest.current.enterpriseId,
                projectId: project.id,
                rows,
              });
              await client.invalidateQueries({
                queryKey: ['dingze', 'overview'],
              });
              done.push(
                `组织架构新增 ${r.created} 个、更新 ${r.updated} 个部门`,
              );
            }
            if (profileChanges.length) {
              if (!latest.current.canEdit)
                return {
                  status: 'error',
                  content: '当前用户不能修改企业画像。',
                };
              const next = applyChanges(
                { items: latest.current.items },
                profileChanges,
              ).items.map((i) => ({
                ...profileItem(),
                ...i,
                status: 'draft' as const,
              }));
              const result = await persistRef.current(
                next,
                latest.current.baseRev,
              );
              done.push(`企业画像共 ${result.items.length} 条`);
            }
            toast.success(`已写入：${done.join('；')}`);
            return {
              status: 'success',
              content: `已写入：${done.join('；')}。`,
            };
          } catch (error) {
            return { status: 'error', content: errorMessage(error) };
          }
        },
      }),
    ],
    [client, project.id],
  );
  const page = useAIPageElementHandle({
    id: `dingze-materials-${project.id}`,
    title: '资料',
    kind: 'record-detail',
    tools,
    getContext: () => ({
      projectId: project.id,
      projectName: project.name,
      enterprise: project.enterprise?.name,
      page: '资料：企业画像与组织架构',
      guide: `先用 ${SEARCH_MATERIALS_TOOL} 查阅资料。企业画像：能确认的写成“事实”，规划依赖但未验证的写成“假设”，不清楚的写成“未知”，需要企业补的写成“待补”；每条注明来源资料编号 source。组织架构：从组织架构图、部门职责说明里整理部门名称、上级、类型、负责人和职责，用 org.+ 提出；已有的同名部门只补缺的职责和负责人，不要臆造资料里没有的部门。`,
      orgUnits: (overview.orgUnits ?? []).map((u) => ({
        name: u.name,
        parent:
          overview.orgUnits?.find((p) => p.id === u.parentId)?.name ?? null,
        kind: orgKindLabel(u),
        head: u.headName ?? null,
        duty: u.duty ?? null,
      })),
      userCanEditOrg: latest.current.canEditOrg,
      materials: (materials.data ?? []).map((m) => ({
        id: m.id,
        title: m.title,
        chars: m.chars,
      })),
      profile: latest.current.items,
      userCanEdit: latest.current.canEdit,
      projectRole: role,
    }),
  });

  const materialList = materials.data ?? [];
  const lockedCount = overview.artifacts.filter(
    (a) =>
      a.status === 'locked' && getArtifactDef(a.code).priority !== 'method',
  ).length;
  const sourceTitle = (source: string) =>
    materialList.find((m) => String(m.id) === source)?.title;

  return (
    <AIPageContextScope context={page.context}>
      <div className='flex flex-1 flex-col lg:min-h-0 lg:flex-row'>
        <main
          ref={page.ref}
          className='flex min-w-0 flex-1 flex-col lg:min-h-0'
        >
          {/* 标题和页签固定在上面，内容区自己滚动（2026-10-16）。 */}
          <div className='shrink-0 border-b bg-background px-4 pt-4 md:px-6'>
            <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1'>
              <h1 className='font-heading text-2xl font-bold text-brand'>
                <span className='mr-2 text-base font-semibold text-muted-foreground'>
                  项目流程 · 第 1 步
                </span>
                资料准备
              </h1>
              <p className='min-w-0 flex-1 text-sm text-muted-foreground'>
                上传企业简介、组织架构、上年经营复盘，让数字咨询师整理企业画像，你确认后才写入。试用期间请用脱敏资料。
              </p>
              {/* 两级流程分开（测试反馈 12）：这里的“下一步”先走完本阶段的三小步，最后一步才进战略解码。 */}
              {tabIndex < MATERIAL_TABS.length - 1 ? (
                <Button
                  className='shrink-0 self-center'
                  onClick={() => setTab(MATERIAL_TABS[tabIndex + 1][0])}
                >
                  {NEXT_LABEL[tab]} <ArrowRight />
                </Button>
              ) : (
                <Button
                  className='shrink-0 self-center'
                  nativeButton={false}
                  render={
                    <Link
                      to={workspacePath(
                        project.id,
                        stageEntryCode(overview.artifacts, 'strategy'),
                      )}
                    />
                  }
                >
                  {NEXT_LABEL[tab]} <ArrowRight />
                </Button>
              )}
            </div>
            <nav
              aria-label='本阶段进度'
              role='tablist'
              className='mt-3 -mb-px flex flex-wrap items-end gap-1 text-sm'
            >
              <span className='mr-2 pb-2 text-xs font-semibold text-muted-foreground'>
                本阶段进度 · 第 {tabIndex + 1}/{MATERIAL_TABS.length} 步
              </span>
              {MATERIAL_TABS.map(([key, label]) => {
                const count =
                  key === 'profile'
                    ? items.length
                    : key === 'org'
                      ? (overview.orgUnits ?? []).length
                      : materialList.length;
                const unit =
                  key === 'profile' ? '条' : key === 'org' ? '个部门' : '份';
                return (
                  <button
                    key={key}
                    type='button'
                    role='tab'
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    className={cn(
                      'flex items-center gap-1.5 border-b-2 px-3 py-2 transition-colors duration-(--duration-fast) ease-(--ease-snappy)',
                      tab === key
                        ? 'border-primary font-semibold text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                    <span className='text-xs font-normal text-muted-foreground'>
                      {count} {unit}
                    </span>
                  </button>
                );
              })}
              <span className='ml-auto flex items-center gap-3 pb-2'>
                <Link
                  to={`/projects/${project.id}/results`}
                  className='flex items-center gap-1 text-primary hover:underline'
                  title='表一定版就成为资料的一部分；查看、对比、下载在「成果」'
                >
                  <FileCheck2 className='size-3.5' /> 已定版 {lockedCount} 张 →
                </Link>
              </span>
            </nav>
          </div>

          <div className='flex flex-col gap-6 p-4 md:p-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto'>
            {materials.error || profile.error ? (
              <ErrorAlert
                title='加载失败'
                description={errorMessage(materials.error ?? profile.error)}
                retrying={materials.isFetching || profile.isFetching}
                onRetry={() => {
                  if (materials.error) void materials.refetch();
                  if (profile.error) void profile.refetch();
                }}
              />
            ) : null}

            {tab === 'profile' ? (
              <section
                aria-labelledby='profile'
                className='flex flex-col gap-3'
              >
                <div className='flex flex-wrap items-center gap-2'>
                  <h2
                    id='profile'
                    className='font-heading text-lg font-bold text-brand'
                  >
                    ② 企业画像
                  </h2>
                  {profile.data?.updatedAt ? (
                    <span className='text-xs text-muted-foreground'>
                      {profile.data.updatedBy} 更新于{' '}
                      {formatTime(profile.data.updatedAt)}
                    </span>
                  ) : null}
                  {canEdit ? (
                    <Button
                      className='ml-auto'
                      size='sm'
                      variant='outline'
                      onClick={() => askAI('profile')}
                      title='数字咨询师查阅资料库后提出画像条目，你确认后写入'
                    >
                      <Sparkles /> 从资料整理画像
                    </Button>
                  ) : null}
                  {canEdit ? (
                    <Button
                      size='sm'
                      variant={dirty ? 'default' : 'outline'}
                      disabled={!dirty || save.isPending}
                      title={dirty ? 'Ctrl / ⌘ + S 也可保存' : '已是最新'}
                      onClick={() => void onSave()}
                    >
                      <Save />{' '}
                      {save.isPending
                        ? '保存中…'
                        : dirty
                          ? '保存画像'
                          : '已保存'}
                    </Button>
                  ) : null}
                </div>
                {profile.isLoading ? (
                  <Skeleton className='h-64' />
                ) : (
                  PROFILE_CATEGORIES.map((category) => {
                    const own = items.filter(
                      (i) => i.category === category.key,
                    );
                    return (
                      <div
                        key={category.key}
                        className='overflow-hidden rounded-xl border bg-card'
                      >
                        <div className='flex items-center gap-2 bg-muted px-4 py-2'>
                          <span className='font-semibold'>
                            {category.label}
                          </span>
                          <span className='text-xs text-muted-foreground'>
                            {category.hint}
                          </span>
                          <span className='text-xs text-muted-foreground'>
                            · {own.length} 条
                          </span>
                          {canEdit ? (
                            <Button
                              variant='ghost'
                              size='sm'
                              className='ml-auto'
                              onClick={() =>
                                setItems((list) => [
                                  ...list,
                                  profileItem({ category: category.key }),
                                ])
                              }
                            >
                              ＋ 添加
                            </Button>
                          ) : null}
                        </div>
                        {own.length === 0 ? (
                          <p className='px-4 py-3 text-xs text-muted-foreground'>
                            暂无
                          </p>
                        ) : (
                          <ul>
                            {own.map((item) => (
                              <li
                                key={item.id}
                                data-anchor={item.id}
                                className='grid gap-2 border-t px-3 py-2 md:grid-cols-[10rem_1fr_11rem_auto]'
                              >
                                <TextCell
                                  label='主题'
                                  placeholder='主题，如“售气量”'
                                  value={item.topic}
                                  onChange={(topic) =>
                                    patch(item.id, { topic })
                                  }
                                  readOnly={!canEdit}
                                />
                                <TextCell
                                  label='内容'
                                  multiline
                                  placeholder='内容'
                                  value={item.content}
                                  onChange={(content) =>
                                    patch(item.id, { content })
                                  }
                                  readOnly={!canEdit}
                                />
                                <div className='flex flex-col gap-1'>
                                  <NativeSelect
                                    size='sm'
                                    aria-label='来源资料'
                                    value={item.source}
                                    disabled={!canEdit}
                                    onChange={(e) =>
                                      patch(item.id, { source: e.target.value })
                                    }
                                  >
                                    <NativeSelectOption value=''>
                                      无来源
                                    </NativeSelectOption>
                                    {materialList.map((m) => (
                                      <NativeSelectOption
                                        key={m.id}
                                        value={String(m.id)}
                                      >
                                        #{m.id} {m.title}
                                      </NativeSelectOption>
                                    ))}
                                  </NativeSelect>
                                  {item.source && !sourceTitle(item.source) ? (
                                    <span className='text-xs text-destructive'>
                                      来源资料已删除
                                    </span>
                                  ) : null}
                                  <Badge
                                    variant={
                                      item.status === 'draft'
                                        ? 'outline'
                                        : 'default'
                                    }
                                    className={cn(
                                      'w-fit',
                                      STATUS_TONE[item.status],
                                    )}
                                  >
                                    {PROFILE_STATUS_LABELS[item.status]}
                                  </Badge>
                                </div>
                                <div className='flex flex-wrap items-start gap-1'>
                                  {canEdit &&
                                  item.status === 'draft' &&
                                  canSetProfileStatus(
                                    'reviewed',
                                    role,
                                    isAdmin,
                                  ) ? (
                                    <Button
                                      variant='outline'
                                      size='sm'
                                      onClick={() =>
                                        patch(item.id, { status: 'reviewed' })
                                      }
                                    >
                                      <ShieldCheck /> 复核
                                    </Button>
                                  ) : null}
                                  {canEdit &&
                                  item.status !== 'confirmed' &&
                                  canSetProfileStatus(
                                    'confirmed',
                                    role,
                                    isAdmin,
                                  ) ? (
                                    <Button
                                      variant='outline'
                                      size='sm'
                                      onClick={() =>
                                        patch(item.id, { status: 'confirmed' })
                                      }
                                    >
                                      <CheckCheck /> 确认
                                    </Button>
                                  ) : null}
                                  {canEdit ? (
                                    <Button
                                      variant='ghost'
                                      size='sm'
                                      className='text-destructive hover:text-destructive'
                                      aria-label={`删除画像条目「${item.topic || '未命名'}」`}
                                      onClick={() => {
                                        const removed = item;
                                        const index = items.findIndex(
                                          (i) => i.id === item.id,
                                        );
                                        setItems((list) =>
                                          list.filter((i) => i.id !== item.id),
                                        );
                                        toast('已删除画像条目', {
                                          action: {
                                            label: '撤销',
                                            onClick: () =>
                                              setItems((list) => {
                                                if (
                                                  list.some(
                                                    (i) => i.id === removed.id,
                                                  )
                                                )
                                                  return list;
                                                const next = [...list];
                                                next.splice(
                                                  Math.min(index, next.length),
                                                  0,
                                                  removed,
                                                );
                                                return next;
                                              }),
                                          },
                                        });
                                      }}
                                    >
                                      <Trash2 />
                                    </Button>
                                  ) : null}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })
                )}
              </section>
            ) : null}

            {tab === 'org' ? (
              <OrgSection canEditOrg={canEditOrg} onAI={() => askAI('org')} />
            ) : null}

            {tab === 'library' ? (
              materials.isLoading ? (
                <Skeleton className='h-32' />
              ) : (
                <>
                  <MaterialLibrary
                    materials={materialList}
                    canEdit={canEdit}
                    canShare={canManageLibrary(role, isAdmin)}
                    canDeleteAny={
                      isAdmin || role === 'ent_lead' || role === 'consultant'
                    }
                    currentUserId={identity.data?.id ?? null}
                  />
                  {canManageLibrary(role, isAdmin) ? <MemberUploads /> : null}
                </>
              )
            ) : null}
          </div>
        </main>
        {/* 和填写页一样：对话内容滚动，输入框固定在底部。 */}
        <aside
          aria-label='数字咨询师'
          data-dingze-coach
          className='flex h-[80svh] w-full flex-col border-t bg-card lg:h-auto lg:min-h-0 lg:w-[400px] lg:shrink-0 lg:border-t-0 lg:border-l'
        >
          <div className='flex min-h-0 flex-1 flex-col'>
            <CoachPanel
              stage='strategy'
              chatId={`dingze-${project.id}-materials`}
              starters={[
                ['从资料整理企业画像', AI_ASK.profile],
                ['从资料整理组织架构', AI_ASK.org],
                [
                  '资料库里有什么、还缺什么',
                  '请看一下资料库里的资料各讲了什么，哪些对定战略、定目标、定行动有用，还缺哪些资料需要企业补。',
                ],
              ]}
            />
          </div>
        </aside>
      </div>
    </AIPageContextScope>
  );
}
