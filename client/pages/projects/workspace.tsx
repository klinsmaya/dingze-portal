import { ArrowRight, Eye, History, Lock, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';

import { useConfirm } from '#components/dingze/confirm';
import { useCurrentUser } from '#lib/dingze/account-api';
import { toast } from 'sonner';

import {
  type Actor,
  collaborationStatus,
  type DiffEntry,
  diffPayloads,
  getArtifactDef,
  isArtifactCode,
  validateArtifact,
  ARTIFACTS,
  STAGES,
  STATUS_LABELS,
  type ArtifactDef,
  isEmployee,
  isStageOpen,
  previousStage,
  stageGateCodes,
  profileBrief,
  canPerform,
  staleAdvice,
  taskGuide,
} from '@dingze/shared';

import {
  CoachContextScope as AIPageContextScope,
  defineCoachTool as defineAIFrontendTool,
  useCoachPageHandle as useAIPageElementHandle,
} from '#lib/dingze/coach-runtime';

import { ErrorAlert } from '#components/dingze/motion';
import { RegionErrorBoundary } from '#components/dingze/region-error-boundary';
import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { Skeleton } from '#components/ui/skeleton';
import { setGateHint, useGateHint } from '#lib/dingze/gate-hint';
import {
  nextStep,
  stageBlockers,
  stageProgress,
  workspacePath,
} from '#lib/dingze/progress';
import type { ArtifactOverview } from '#lib/dingze/api';
import {
  useArtifactDetail,
  useDismissOrgNotice,
  useSaveArtifact,
  useUpstreamPayloads,
} from '#lib/dingze/queries';
import { useComments } from '#lib/dingze/comments-api';
import { SEARCH_MATERIALS_TOOL } from '#lib/dingze/material-tools';
import { useMaterials, useProfile } from '#lib/dingze/materials-api';
import { useAddComment } from '#lib/dingze/comments-api';
import {
  type Command,
  type CommandMeta,
  appendCommand,
  buildCommand,
  preview,
  reapplyCommand,
  revertCommand,
  toSaved,
} from '#lib/dingze/edit-log';
import { getVersionPayload } from '#lib/dingze/records-api';
import { nextArtifact } from '#lib/dingze/next-step';
import { hasSample, samplePath } from '#lib/dingze/sample';
import {
  useArtifactHistory,
  usePlanBookSources,
  useRecordExport,
} from '#lib/dingze/records-queries';
import { formatTime } from '#lib/dingze/records';
import { locateAnchor, locateIssue } from '#lib/dingze/locate';
import { scrollIntoViewSmooth } from '#lib/dingze/motion';
import { buildRoute, topbarItems } from '#lib/dingze/route';
import { cn } from '#lib/utils';

import { EDITABLE_CODES, emptyPayload } from '#lib/dingze/artifact-payloads';
import {
  type ProposedChange,
  applyChanges,
  createAppliedProposals,
} from '#lib/dingze/changes';
import { workflowContext } from '#lib/dingze/coach-context';
import { usePersistentFlag } from '#lib/dingze/view-prefs';
import { samePayload } from '#lib/dingze/stable-json';
import { PROPOSE_TOOL } from '#lib/dingze/coach';
import { proposalResultContent, useFlushSave } from '#lib/dingze/proposal-save';
import { errorMessage } from '#lib/dingze/errors';
import { importantToast } from '#lib/dingze/toasts';

import { ArtifactActions, DissentList } from './components/artifact-actions';
import { Attachments } from './components/attachments';
import { CoachPanel, askCoach } from './components/coach-panel';
import { DiagramExportButton } from './components/diagram-export';
import { CharterDocxButton } from './components/charter-export';
import { ExportButton } from './components/export-button';
import { PlanBookExportButton } from './components/plan-book-export';
import { RouteRail } from './components/route-rail';
import { HowToSlotContext } from './editors/kit';
import {
  ExportDialog,
  type HeaderState,
  type InputItem,
  LinksButton,
  MethodButton,
  PanelToggle,
  StructureToolbar,
  SubsMenu,
  TitleRow,
  WhereRow,
  hasToolbar,
  useMediaQuery,
} from './components/workspace-chrome';
import { ValidationBar } from './components/validation-bar';
import { UpstreamChangesDialog } from './components/upstream-changes';
import { ImpactDialog } from './components/impact-list';
import { ArtifactHistorySheet } from './components/artifact-history';
import { impactList } from '#lib/dingze/impact';
import { lockRounds, roundOf } from '#lib/dingze/rounds';
import { BookMethod } from './components/book-method';
import { ChangesPanel } from './components/changes-panel';
import {
  AnchorMenu,
  type CommentDraft,
  CommentComposer,
  LassoBar,
  LassoOutlines,
} from './components/comment-composer';
import { CommentsPanel, circled } from './components/comments-panel';
import { MaterialViewer } from './components/material-shared';
import { CommentPins, EditMarkers } from './components/edit-markers';
import {
  type EditSession,
  EditSessionContext,
  type EditorChrome,
  type RevisionState,
  pathNamer,
} from './components/edit-session';
import { ShortcutsDialog, StatusBar } from './components/status-bar';
import { GuidanceGapButton } from './components/guidance-gap-dialog';
import { ArtifactEditor } from './editors/artifact-editor';
import { useProjectContext } from './project-context';

type AsideTab = 'coach' | 'comments' | 'changes' | 'book';
/** `base` is what the server has (after our own save: what we saved), so “未保存” is draft vs base. */
type EditState = {
  payload: unknown;
  log: Command[];
  redo: Command[];
  saved: Command[];
  base: unknown;
};
const freshEdit = (payload: unknown): EditState => ({
  payload,
  log: [],
  redo: [],
  saved: [],
  base: payload,
});

const ENTERPRISE_ROLES = ['ent_lead', 'member'];
const CONSULTANT_ROLES = ['consultant'];
/** 停笔多久后自动保存。 */
const AUTOSAVE_MS = 2500;

/** 挡住这张表的表：同阶段看 unlockAfter；阶段还没开时看上一阶段没定版的必做表，都给“去做”链接。 */
function blockingCodes(
  def: ArtifactDef,
  artifacts: ArtifactOverview[],
): string[] {
  const states = Object.fromEntries(
    artifacts.map((a) => [
      a.code,
      { status: a.status, exception: a.exception },
    ]),
  );
  if (!isStageOpen(def.stage, states)) {
    const prev = previousStage(def.stage);
    return prev
      ? stageGateCodes(prev).filter(
          (c) => !['locked', 'archived'].includes(states[c]?.status ?? ''),
        )
      : [];
  }
  return def.unlockAfter.filter(
    (c) =>
      !['step_done', 'in_review', 'pending_confirm', 'locked'].includes(
        states[c]?.status ?? '',
      ),
  );
}

export default function WorkspacePage() {
  const { project, overview } = useProjectContext();
  const params = useParams();

  if (!params.code) {
    const next = nextStep(overview.artifacts);
    return (
      <Navigate to={workspacePath(project.id, next?.code ?? 'S1-01')} replace />
    );
  }
  // S2-03-T (定目标) was folded into S2-03's target zone to follow 附录 B.
  if (params.code === 'S2-03-T')
    return <Navigate to={workspacePath(project.id, 'S2-03')} replace />;
  if (!isArtifactCode(params.code)) {
    return (
      <div className='p-6'>
        <Alert>
          <AlertTitle>没有这张成果表</AlertTitle>
          <AlertDescription>
            <Link to={workspacePath(project.id, 'S1-01')} className='underline'>
              回到第一张表
            </Link>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  return <Workspace key={params.code} code={params.code} />;
}

function Workspace({ code }: { code: string }) {
  const { project, overview, topbar } = useProjectContext();
  const def = getArtifactDef(code);
  const detail = useArtifactDetail(project, code);
  // Our own save: learn the new revision and what was saved before the refetch lands, so edits typed
  // meanwhile stay as unsaved and the refetch is not mistaken for someone else's change.
  const [baseRev, setBaseRev] = useState(0);
  const savingLog = useRef<Command[]>([]);
  const save = useSaveArtifact(project, code, (result, values) => {
    const done = new Set(savingLog.current.map((c) => c.id));
    setBaseRev(result.rev);
    setEdit((e) => ({
      ...e,
      base: values.payload,
      log: e.log.filter((c) => !done.has(c.id)),
      redo: [],
      saved: [...e.saved, ...savingLog.current].slice(-50),
    }));
  });
  const liveUpstream = useUpstreamPayloads(project, [
    ...def.dependsOn,
    ...(def.reads ?? []),
  ]).payloads;

  const artifact = detail.data?.artifact ?? null;
  // A locked plan book shows the tables as they were when it was locked, same as its Word file (验收 D01).
  const lockedPlanBook =
    (code === 'S3-07' || code === 'S3-08') && artifact?.status === 'locked';
  const planSources = usePlanBookSources(project, code, lockedPlanBook);
  const upstream =
    lockedPlanBook && planSources.data
      ? planSources.data.payloads
      : liveUpstream;
  const serverPayload =
    artifact?.currentVersion?.payload ?? emptyPayload(code, project);
  const serverRev = artifact?.currentRev ?? 0;
  // The draft and its change log (design 10 §7): every edit is a command; undo / redo walk the
  // commands, and commands saved in this visit can still be undone (as a new 撤销 command).
  const [edit, setEdit] = useState<EditState>(() => freshEdit(serverPayload));
  const draft = edit.payload;
  const dirty = useMemo(
    () => !samePayload(draft, edit.base),
    [draft, edit.base],
  );
  const [activeComment, setActiveComment] = useState<number | null>(null);
  const activeCommentRef = useRef(activeComment);
  activeCommentRef.current = activeComment;
  const nameOf = useMemo(() => pathNamer(draft), [draft]);
  const nameOfRef = useRef(nameOf);
  nameOfRef.current = nameOf;
  const commit = useCallback((next: unknown, meta: CommandMeta = {}) => {
    setEdit((e) => {
      if (Object.is(next, e.payload)) return e;
      const log = appendCommand(
        e.log,
        e.payload,
        next,
        { commentId: activeCommentRef.current, ...meta },
        nameOfRef.current,
      );
      return { ...e, payload: next, log, redo: [] };
    });
  }, []);
  // Plain fields (outside table rows) carry no data-anchor; the field being typed into learns its
  // path from the edit, so markers, comments and 定位 can find it afterwards.
  const editRef = useRef(edit);
  editRef.current = edit;
  const lastField = useRef<HTMLElement | null>(null);
  const pendingMeta = useRef<CommandMeta | null>(null);
  const setDraft = useCallback(
    (next: unknown) => {
      const meta = pendingMeta.current ?? {};
      pendingMeta.current = null;
      const field = lastField.current;
      if (field?.isConnected && !field.hasAttribute('data-anchor')) {
        const changes = diffPayloads(editRef.current.payload, next);
        if (changes.length === 1 && changes[0].kind !== 'removed')
          field.setAttribute('data-anchor', changes[0].path);
      }
      commit(next, meta);
    },
    [commit],
  );
  const undo = useCallback(() => {
    setEdit((e) => {
      const last = e.log[e.log.length - 1];
      if (last)
        return {
          ...e,
          payload: revertCommand(e.payload, last),
          log: e.log.slice(0, -1),
          redo: [last, ...e.redo],
        };
      // Nothing unsaved: undo the latest command saved in this visit, as a new edit.
      const saved = e.saved[e.saved.length - 1];
      if (!saved) return e;
      const payload = revertCommand(e.payload, {
        ...saved,
        prev: undefined,
        next: undefined,
      });
      const cmd = buildCommand(e.payload, payload, {
        via: 'undo',
        label: `撤销：${saved.label}`,
      });
      return cmd
        ? { ...e, payload, log: [cmd], saved: e.saved.slice(0, -1) }
        : { ...e, saved: e.saved.slice(0, -1) };
    });
  }, []);
  const redo = useCallback(() => {
    setEdit((e) => {
      const [first, ...rest] = e.redo;
      if (!first) return e;
      return {
        ...e,
        payload: reapplyCommand(e.payload, first),
        log: [...e.log, first],
        redo: rest,
      };
    });
  }, []);
  const undoCommand = useCallback((command: Command) => {
    setEdit((e) => {
      const index = e.log.findIndex((c) => c.id === command.id);
      if (index < 0) return e;
      const isLast = index === e.log.length - 1;
      const payload = revertCommand(
        e.payload,
        isLast ? command : { ...command, prev: undefined, next: undefined },
      );
      return {
        ...e,
        payload,
        log: e.log.filter((c) => c.id !== command.id),
        redo: isLast ? [command, ...e.redo] : [],
      };
    });
  }, []);
  const recordExport = useRecordExport(project);
  const [searchParams, setSearchParams] = useSearchParams();
  // 查看历史版本（成果历史可查看）：?view=<rev> 只读打开那一版的完整内容。
  const viewRev = Number(searchParams.get('view')) || null;
  const highlightComment = Number(searchParams.get('comment')) || null;
  const [asideTab, setAsideTab] = useState<AsideTab>(
    highlightComment ? 'comments' : 'coach',
  );
  const [upstreamOpen, setUpstreamOpen] = useState(false);
  const [impactOpen, setImpactOpen] = useState(false);
  // 编辑器的“怎么填”放进右栏“书中方法”顶部，页面上只留一个入口。
  const [howToSlot, setHowToSlot] = useState<HTMLElement | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const { confirm, prompt } = useConfirm();
  // Opens the right panel on a tab; set once the panel preference is known (below).
  const openAside = useRef<(tab: AsideTab) => void>(setAsideTab);
  const [focusAnchor, setFocusAnchor] = useState<string | null>(null);
  const me = useCurrentUser();
  const identity = { data: me.id ? { id: me.id } : undefined };
  const comments = useComments(project, code);
  const openThreads = (comments.data ?? []).filter((t) => !t.resolved);

  // Adopt the server version when it changes and nothing local is pending.
  useEffect(() => {
    if (!dirty || serverRev !== baseRev) {
      // Our own save keeps the commands saved in this visit undoable; anyone else's resets them.
      setEdit((e) => ({
        ...freshEdit(serverPayload),
        saved: serverRev === baseRev ? e.saved : [],
      }));
      setBaseRev(serverRev);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverRev, detail.dataUpdatedAt]);

  // Unsaved edits: warn on reload and on in-app links (step bar, project tabs, notifications). The in-app
  // question is our own dialog; once answered, the same link is clicked again and let through.
  const leaveAllowed = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const guard = (event: MouseEvent) => {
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
        title: '离开这张表？',
        description: '有未保存的修改，离开后会丢失。',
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

  const issues = useMemo(
    () => (draft ? validateArtifact(code, draft, upstream) : []),
    [code, draft, upstream],
  );
  const blocking = issues.filter((i) => i.level === 'error').length;

  const role = overview.projectRole;
  const service =
    (overview.project.service ?? project.service) === 'self'
      ? 'self'
      : 'guided';
  const actor: Actor = {
    projectRole: role,
    isConsultAdmin: overview.isConsultAdmin,
    service,
  };
  const status = artifact?.status ?? 'not_started';
  const unlocked = detail.data?.unlock.unlocked ?? false;
  // 空表上的“让数字咨询师起草”提示，本张表关掉后不再出现（换表重新出现）。
  const [draftHintOff, setDraftHintOff] = useState(false);
  useEffect(() => setDraftHintOff(false), [code]);
  const canEditRole =
    !!role &&
    (ENTERPRISE_ROLES.includes(role) || CONSULTANT_ROLES.includes(role));
  const consultantInReview =
    status === 'in_review' && !!role && CONSULTANT_ROLES.includes(role);
  const readOnly =
    !canEditRole ||
    !unlocked ||
    status === 'locked' ||
    status === 'archived' ||
    (status === 'in_review' && !consultantInReview);

  const addComment = useAddComment(project, code);
  // 保存失败时记下失败对应的草稿快照，暂停 2.5s 自动保存循环，直到用户改写内容或点击重试。
  const [autosaveFailedDraft, setAutosaveFailedDraft] = useState<unknown>(null);
  const autosaveFailed =
    autosaveFailedDraft !== null && Object.is(autosaveFailedDraft, draft);
  // 保存方式（产品走查拍板 1）：自动保存，停笔 2.5 秒后写一版；Ctrl / ⌘ + S 立刻保存。
  // 自动保存不弹提示，只改标题旁的状态字；手动保存才弹。
  // Resolves with the saved revision, or `null` when the save failed (the error is shown here).
  const onSave = async (manual = true): Promise<{ rev: number } | null> => {
    const log = edit.log;
    savingLog.current = log;
    setAutosaveFailedDraft(null);
    try {
      const result = await save.mutateAsync({
        payload: draft,
        baseRev,
        changes: log.map(toSaved),
        aiSuggested: log.some((c) => c.via === 'chat') || undefined,
      });
      if (manual) toast.success(`已保存 v${result.rev}`);
      // Edits made 按批注 answer their comment thread.
      const byComment = new Map<number, string[]>();
      for (const c of log)
        if (c.commentId)
          byComment.set(c.commentId, [
            ...(byComment.get(c.commentId) ?? []),
            c.label,
          ]);
      for (const [id, labels] of byComment) {
        addComment.mutate({
          parentId: id,
          content: `已按批注修改（v${result.rev}）：${labels.slice(0, 5).join('；')}${labels.length > 5 ? ` 等 ${labels.length} 处` : ''}`,
          mentions: [],
        });
      }
      if (byComment.size) setActiveComment(null);
      return result;
    } catch (error) {
      setAutosaveFailedDraft(draft);
      toast.error(errorMessage(error));
      return null;
    }
  };
  const canSave = !readOnly && EDITABLE_CODES.has(code);
  const saveShortcut = useRef(onSave);
  saveShortcut.current = onSave;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const lastAnchor = useRef<string | null>(null);
  const materialsQuery = useMaterials(project);
  const materialList = useMemo(
    () =>
      [...(materialsQuery.data ?? [])].sort((a, b) => b.at.localeCompare(a.at)),
    [materialsQuery.data],
  );
  const [viewingMaterial, setViewingMaterial] = useState<number | null>(null);
  const allThreadsRef = useRef<{ id: number; author: string }[]>([]);
  const revisionRef = useRef<{
    entries: DiffEntry[];
    whoOf: (path: string) => string | undefined;
    stats: ReturnType<EditSession['revisionStats']>;
  } | null>(null);
  const revisionToggle = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target?.closest?.(
        'input, textarea, select, [contenteditable=true]',
      );
      if (event.key === '?' && !typing && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key === 'e') {
        event.preventDefault();
        revisionToggle.current();
        return;
      }
      if (event.altKey && (key === 'm' || event.code === 'KeyM')) {
        event.preventDefault();
        const at = chromeRef.current?.tools?.selected ?? lastAnchor.current;
        openComposer.current(at ? [at] : []);
        return;
      }
      if (key === 's') {
        event.preventDefault();
        if (canSave && dirty && !save.isPending) void saveShortcut.current();
        return;
      }
      // Undo / redo of the table; the chat box keeps its own text undo.
      if (!canSave || target?.closest?.('[data-dingze-coach]')) return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSave, dirty, save.isPending, undo, redo]);
  const next = useMemo(
    () => nextArtifact(code, overview.artifacts),
    [code, overview.artifacts],
  );

  // ── Edit session shared with the right panel, the change cards and the canvas markers ──
  const historyQuery = useArtifactHistory(project, code);
  const viewed = useQuery({
    queryKey: ['dingze', 'version-payload', project.id, code, viewRev ?? 0],
    queryFn: () =>
      getVersionPayload(project.id, project.spaceName, code, viewRev!),
    enabled: !!viewRev,
  });
  const rounds = useMemo(
    () => lockRounds(historyQuery.data?.events ?? []),
    [historyQuery.data],
  );
  const viewRound = viewRev
    ? (rounds.get(viewRev)?.label ?? roundOf(viewRev, rounds))
    : '';
  const versions = useMemo(
    () =>
      (historyQuery.data?.versions ?? []).map((v) => ({
        rev: v.rev,
        by: v.by,
        at: v.at,
        kind: v.kind,
      })),
    [historyQuery.data],
  );
  const [revision, setRevision] = useState<RevisionState>({
    on: false,
    baseRev: null,
    basePayload: undefined,
    baseLabel: '',
  });
  const [previewAnchors, setPreviewAnchors] = useState<string[]>([]);
  const [previewDraft, setPreviewDraft] =
    useState<EditSession['previewDraft']>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const applied = useMemo(() => createAppliedProposals(), [code]);
  // 自动保存：有未保存的改动、没有在保存、没有在看旧版本、本地基于的就是服务端最新版。
  // 预览修改建议不挡自动保存（测试反馈 10）：预览只是显示，存的始终是草稿本身；否则数字咨询师写入后，
  // 只要还有一张修改卡在预览（或对话没走完），这次写入就一直存不下去。
  const autosaveOk =
    canSave &&
    dirty &&
    !save.isPending &&
    !viewRev &&
    serverRev === baseRev &&
    !autosaveFailed;
  useEffect(() => {
    if (!autosaveOk) return;
    const timer = window.setTimeout(
      () => void saveShortcut.current(false),
      AUTOSAVE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [autosaveOk, draft]);
  // 只写在页面草稿里的修改它读不到，会以为没写进去而把同一张卡再出一遍。
  const flushSave = useFlushSave({
    dirty,
    saving: save.isPending,
    canSave: canSave && !viewRev,
    inSync: serverRev === baseRev,
    rev: baseRev,
    save: () => saveShortcut.current(false),
  });
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  // 就地批注 (design 10 画面 5): the composer at the cell / node, its draft listed in the 批注 tab.
  const [commentDraft, setCommentDraft] = useState<CommentDraft | null>(null);
  const [anchorMenu, setAnchorMenu] = useState<{
    x: number;
    y: number;
    anchor: string;
  } | null>(null);
  const [justAdded, setJustAdded] = useState<number | null>(null);
  const canComment = overview.isConsultAdmin || !!role;
  const openComposer = useRef<(anchors: string[]) => void>(() => {});
  const compareWith = useCallback(
    async (rev: number | null, on: boolean) => {
      const target = rev ?? versions[1]?.rev ?? versions[0]?.rev ?? null;
      if (!on || !target) {
        setRevision((r) => ({ ...r, on: false }));
        return;
      }
      const v = await getVersionPayload(
        project.id,
        project.spaceName,
        code,
        target,
      );
      setRevision({
        on: true,
        baseRev: target,
        basePayload: v.payload,
        baseLabel: `v${target} · ${v.by || '—'} ${formatTime(v.at)}`,
      });
    },
    [code, project.id, project.spaceName, versions],
  );
  revisionToggle.current = () => {
    if (!versions.length) return void toast.info('还没有保存过的版本可以对比');
    setAsideTab('changes');
    compareWith(revision.baseRev, !revision.on).catch(() =>
      toast.error('读取对比版本失败'),
    );
  };
  // What the open editor puts in the header (views, title, toolbar); re-render when it changes.
  const chromeRef = useRef<EditorChrome | null>(null);
  const [, setChromeSig] = useState('');
  const validate = useCallback(
    (payload: unknown) =>
      payload ? validateArtifact(code, payload, upstream) : [],
    [code, upstream],
  );
  const session: EditSession = useMemo(
    () => ({
      code,
      draft,
      readOnly: readOnly || !EDITABLE_CODES.has(code),
      issues,
      commit,
      log: edit.log,
      undoCommand,
      activeComment,
      setActiveComment,
      preview: previewAnchors,
      setPreview: setPreviewAnchors,
      previewDraft,
      setPreviewDraft,
      proposalWritten: (changes) => applied.has(changes, draft),
      repeats: applied,
      revisionCell: (key: string) => {
        const data = revisionRef.current;
        if (!data) return null;
        const [row, field] = key.split('.');
        const primary =
          !field || ['path', 'name', 'title', 'task'].includes(field);
        const hit =
          data.entries.find(
            (d) =>
              (d.kind === 'changed' || d.kind === 'added') &&
              (d.path === key || d.path.endsWith(`.${key}`)),
          ) ??
          (primary
            ? data.entries.find(
                (d) =>
                  d.kind === 'added' &&
                  (d.path === row || d.path.endsWith(`.${row}`)),
              )
            : undefined);
        if (!hit) return null;
        return {
          kind: hit.kind === 'added' ? 'added' : 'changed',
          before: hit.kind === 'changed' ? preview(hit.before, 40) : undefined,
          by: data.whoOf(hit.path),
        };
      },
      revisionStats: () => revisionRef.current?.stats ?? null,
      commentInfo: (id: number) => {
        const i = allThreadsRef.current.findIndex((t) => t.id === id);
        return i < 0
          ? null
          : { no: i + 1, author: allThreadsRef.current[i].author };
      },
      selecting,
      setSelecting: (on: boolean) => {
        setSelecting(on);
        if (on) setAsideTab('comments');
      },
      selection,
      toggleSelection: (anchor: string) =>
        setSelection((sel) =>
          sel.includes(anchor)
            ? sel.filter((a) => a !== anchor)
            : [...sel, anchor],
        ),
      clearSelection: () => setSelection([]),
      focusAnchor,
      revision,
      compareWith,
      versions,
      validate,
      nameOf,
      openPanel: (tab: AsideTab) => openAside.current(tab),
      nextMeta: (meta: CommandMeta) => {
        pendingMeta.current = meta;
      },
      commentOn: (anchor: string) => {
        if (anchor) setFocusAnchor(anchor);
        openComposer.current(anchor ? [anchor] : []);
      },
      chrome: chromeRef,
      publishChrome: setChromeSig,
    }),
    [
      code,
      draft,
      readOnly,
      issues,
      commit,
      edit.log,
      undoCommand,
      activeComment,
      previewAnchors,
      previewDraft,
      applied,
      selecting,
      selection,
      focusAnchor,
      revision,
      compareWith,
      versions,
      validate,
      nameOf,
    ],
  );

  // Canvas markers: 修订 against a chosen version, or just what changed since the last save.
  const marks = useMemo(() => {
    const entries =
      revision.on && revision.basePayload !== undefined
        ? diffPayloads(revision.basePayload, draft)
        : edit.log.flatMap((c) => c.changes);
    const before: Record<string, string> = {};
    if (revision.on)
      for (const d of entries)
        if (d.kind === 'changed') before[d.path] = preview(d.before, 60);
    return {
      changed: entries
        .filter((d) => d.kind === 'changed' && !d.path.endsWith('#order'))
        .map((d) => d.path),
      added: entries.filter((d) => d.kind === 'added').map((d) => d.path),
      before,
    };
  }, [revision, draft, edit.log]);
  // 修订: who changed each path since the compared version (saved versions, then this session's edits).
  const revisionData = useMemo(() => {
    if (!revision.on || revision.basePayload === undefined) return null;
    const entries = diffPayloads(revision.basePayload, draft);
    const by = new Map<string, string>();
    const later = (historyQuery.data?.versions ?? [])
      .filter((v) => v.rev > (revision.baseRev ?? 0))
      .sort((a, b) => a.rev - b.rev);
    for (const v of later)
      for (const c of v.changes ?? [])
        for (const ch of c.changes) by.set(ch.path, c.by || v.by);
    for (const c of edit.log)
      for (const ch of c.changes) by.set(ch.path, c.by ?? '我');
    const whoOf = (path: string) =>
      by.get(path) ??
      [...by.entries()].find(
        ([p]) => p.startsWith(`${path}.`) || path.startsWith(`${p}.`),
      )?.[1];
    const rows = (kind: string) =>
      entries.filter(
        (d) =>
          d.kind === kind &&
          d.before !== null &&
          typeof (d.before ?? d.after) === 'object',
      ).length;
    return {
      entries,
      whoOf,
      stats: {
        label: revision.baseLabel.split(' · ')[0] || `v${revision.baseRev}`,
        changed: entries.filter((d) => d.kind === 'changed').length,
        added: entries.filter(
          (d) => d.kind === 'added' && typeof d.after === 'object',
        ).length,
        removed: rows('removed'),
        people: new Set(entries.map((d) => whoOf(d.path)).filter(Boolean)).size,
      },
    };
  }, [revision, draft, historyQuery.data, edit.log]);
  revisionRef.current = revisionData;
  lastAnchor.current = focusAnchor;
  openComposer.current = (anchors: string[]) => {
    if (!canComment) return void toast.info('你在这个项目里不能批注');
    const label =
      anchors.length > 1
        ? `圈选 ${anchors.length} 处 · ${anchors.map((a) => nameOf(a)).join('、')}`
        : anchors.length
          ? nameOf(anchors[0]) || '这一处'
          : '整张表';
    setCommentDraft((d) =>
      d && d.anchors.join('|') === anchors.join('|')
        ? d
        : { anchors, label, text: '' },
    );
  };
  const allThreads = useMemo(
    () => [...(comments.data ?? [])].sort((a, b) => a.id - b.id),
    [comments.data],
  );
  allThreadsRef.current = allThreads;
  const numberOf = useCallback(
    (id: number) => {
      const i = allThreads.findIndex((t) => t.id === id);
      return i < 0 ? null : i + 1;
    },
    [allThreads],
  );
  const threadAnchors = (t: { anchor: string | null; anchors?: string[] }) =>
    t.anchors?.length ? t.anchors : t.anchor ? [t.anchor] : [];
  const pins = useMemo(
    () =>
      allThreads
        .map((t, i) => ({
          id: t.id,
          no: i + 1,
          anchors: threadAnchors(t),
          resolved: t.resolved,
          label: `${t.author}：${t.content.slice(0, 40)}`,
        }))
        .filter((p) => p.anchors.length),
    [allThreads],
  );

  // Deleting a row or node: offer an 8-second undo right where the user is looking.
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    const last = edit.log[edit.log.length - 1];
    if (!last || toasted.current === last.id || last.via !== 'structure')
      return;
    const removed = last.changes.filter(
      (c) => c.kind === 'removed' && c.before && typeof c.before === 'object',
    );
    if (!removed.length) return;
    toasted.current = last.id;
    const no = last.commentId ? numberOf(last.commentId) : null;
    importantToast(
      `已删除「${preview(removed[0].before, 24)}」${removed.length > 1 ? ` 等 ${removed.length} 项` : ''}`,
      {
        icon: <Trash2 className='size-4' />,
        description: no
          ? `按批注 ${circled(no)} · 8 秒内可撤销，之后在“修改”里撤销`
          : '8 秒内可撤销，之后在“修改”里撤销',
        action: { label: '撤销 Ctrl+Z', onClick: () => undoCommand(last) },
      },
    );
  }, [edit.log, undoCommand, numberOf]);

  const progress = overview.artifacts.find((a) => a.code === code);
  const dismissOrg = useDismissOrgNotice(project, code);

  // 项目路线: where this table sits in the stage, and how far its sub-steps are.
  const routeCodes =
    def.stage === 'goal'
      ? ['S2-01', 'S2-03']
      : def.stage === 'strategy'
        ? ['S1-01']
        : [];
  const routeUpstream = useUpstreamPayloads(
    project,
    routeCodes.filter((c) => c !== code),
  ).payloads;
  const route = useMemo(
    () =>
      buildRoute(
        def.stage,
        overview.artifacts,
        {
          code,
          zone: searchParams.get('zone'),
          sub: Number(searchParams.get('sub')) || null,
        },
        { ...routeUpstream, [code]: draft },
      ),
    [def.stage, overview.artifacts, code, searchParams, routeUpstream, draft],
  );
  const collab = progress
    ? collaborationStatus({ ...progress, unlocked }, role, service)
    : null;

  // The digital consultant reads the live draft and proposes changes through a frontend
  // tool; the change is written (as an AI-suggested version) only after the user approves.
  const latestValues = {
    draft,
    baseRev,
    readOnly,
    editable: EDITABLE_CODES.has(code),
    commit,
    applied,
    flushSave,
    blocking: issues.filter((i) => i.level === 'error').map((i) => i.message),
  };
  const latest = useRef(latestValues);
  latest.current = latestValues;
  const profile = useProfile(project);
  const tools = useMemo(
    () => [
      defineAIFrontendTool({
        name: PROPOSE_TOOL,
        title: '建议写入成果表',
        description:
          '出一张修改卡：把与用户在对话中达成一致的内容写入当前成果表的草稿。每条 change 的 path 用点号分隔，数组条目用 id 定位，追加用 +（如 goals.y3、battlefields.b1.mustWin、nodes.+）；label 是给用户看的格子名称。调结构用 op：set（默认，改一格或追加一条）、remove（删掉 path 指向的一条，路径/WBS 里连同下级）、split（把一条拆成几条同级，value 是每条的字段列表，如 [{path, metric, value}, …]，原来的下级跟第一条）、move（value 为 {parentId, goalId}，整枝移到新上级，层级自动调整）。路径的指标值要让下级合计推得回上级。卡片会给用户看原值→新值→合计核对，并在导图/表格里用琥珀色虚线预览，用户确认后才写入草稿并保存，工具结果里会写明保存成了第几版、还剩哪些必须改的问题。工具返回成功就是已经写入，同一张修改卡不要再出第二遍。不要改用户没同意改的格子；已有内容只能通过修改卡替换。',
        permission: 'ASK',
        inputSchema: {
          type: 'object',
          properties: {
            summary: {
              type: 'string',
              description: '一句话说明这次建议写入什么',
            },
            changes: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  path: { type: 'string' },
                  label: { type: 'string' },
                  op: {
                    type: 'string',
                    enum: ['set', 'remove', 'split', 'move'],
                  },
                  value: {},
                },
                required: ['path', 'label'],
              },
            },
          },
          required: ['summary', 'changes'],
        },
        execute: async (args: unknown) => {
          const {
            draft: current,
            readOnly: locked,
            editable,
            commit: write,
            applied: done,
            flushSave: save,
          } = latest.current;
          if (!editable)
            return {
              status: 'error',
              content: '这张表的编辑器尚未上线，请让用户在线下记录。',
            };
          if (locked)
            return {
              status: 'error',
              content: '当前用户不能修改这张表（未解锁、已定版或在复核中）。',
            };
          const changes = (args as { changes?: ProposedChange[] })?.changes;
          if (!Array.isArray(changes) || changes.length === 0)
            return { status: 'error', content: '没有要写入的内容。' };
          // 同一张修改卡被重出：内容已经在草稿里，不再写第二遍。
          const repeated = done.has(changes, current);
          try {
            if (!repeated) {
              const next = applyChanges(current, changes);
              const summary = (args as { summary?: string })?.summary;
              write(next, {
                via: 'chat',
                label: summary ? `数字咨询师：${summary}` : undefined,
              });
              done.record(changes, next);
            }
          } catch (error) {
            return { status: 'error', content: errorMessage(error) };
          }
          // The result goes back only once the write is saved (or clearly will not be in time), and
          // says which version holds it: see `proposal-save.ts`.
          const flush = await save();
          const after = latest.current;
          // Nothing was left to save: either the content was saved already, or the draft was replaced
          // meanwhile (undone, or somebody else's version adopted). Only then is it checked again.
          const kept =
            !flush.saved ||
            flush.wrote ||
            after.applied.has(changes, after.draft);
          if (!repeated && kept) {
            if (flush.saved)
              toast.success(`已写入草稿并保存 v${flush.rev}`, {
                description: '在右侧“修改”里可以看到并撤销这条修改',
              });
            else
              toast.success('已写入草稿，稍后自动保存', {
                description: '在右侧“修改”里可以看到并撤销这条修改',
              });
          }
          return {
            status: 'success',
            content: proposalResultContent({
              repeated,
              kept,
              flush,
              blocking: after.blocking,
            }),
          };
        },
      }),
    ],
    [],
  );
  const page = useAIPageElementHandle({
    id: `dingze-artifact-${code}`,
    title: `《${def.name}》`,
    kind: 'record-detail',
    tools,
    getContext: () => ({
      projectId: project.id,
      projectName: project.name,
      enterprise: project.enterprise?.name,
      primaryExpression: project.primaryExpression,
      artifact: {
        code,
        name: def.name,
        stage: def.stage,
        task: def.task,
        step: def.step,
        bookRef: def.bookRef,
      },
      status,
      currentRev: latest.current.baseRev,
      userCanEdit: !latest.current.readOnly && latest.current.editable,
      projectRole: role,
      draft: latest.current.draft,
      issues: latest.current.draft
        ? validateArtifact(code, latest.current.draft, upstream)
        : [],
      workflow: workflowContext({
        status,
        lastEvent: progress?.lastEvent,
        stale: artifact?.stale,
        staleReason: artifact?.staleReason,
        currentRev: latest.current.baseRev,
        stepDoneRev: artifact?.stepDoneVersion?.rev ?? null,
        lockedRev: artifact?.lockedVersion?.rev ?? null,
        comments: comments.data,
      }),
      enterpriseProfile: profileBrief(profile.data) || '（企业画像还没有内容）',
      materialsHint: `起草或核对数字时可用 ${SEARCH_MATERIALS_TOOL} 查阅企业资料`,
    }),
  });

  // Sub-steps that are fields (六分法) jump to the field: ?field=strategicGoals.
  const field = searchParams.get('field');
  useEffect(() => {
    if (!field || !detail.data) return;
    const timer = window.setTimeout(() => locateAnchor(field), 150);
    return () => window.clearTimeout(timer);
  }, [field, detail.data]);

  // ── Shell (design 10): route rail · header + canvas + status bar · four-tab panel ──
  const narrowRail = useMediaQuery('(max-width: 1279px)');
  const narrowPanel = useMediaQuery('(max-width: 1099px)');
  const [railPref, setRailPref] = usePersistentFlag('dingze:rail-collapsed');
  const railCollapsed = railPref ?? narrowRail;
  const [panelPref, setPanelPref] = usePersistentFlag('dingze:panel-open');
  openAside.current = (tab: AsideTab) => {
    setPanelPref(true);
    setAsideTab(tab);
  };
  const panelOpen = panelPref ?? !narrowPanel;
  useEffect(() => {
    if (highlightComment && narrowPanel) setPanelPref(true);
  }, [highlightComment, narrowPanel, setPanelPref]);
  const chrome = chromeRef.current;
  const isEnterprise =
    !!role && ENTERPRISE_ROLES.includes(role) && !overview.isConsultAdmin;
  // 项目成员：只填表和保存，流转按钮不渲染；右栏不放“修改”记录。
  const employee = isEmployee(role) && !overview.isConsultAdmin;
  const base = `/projects/${project.id}`;
  // 三阶段条与本阶段进度（参考稿左栏）：入口取每阶段第一张表，进度与待办页同口径（必做表定版数）。
  const stageLinks = stageProgress(overview.artifacts).map((st) => {
    const first = ARTIFACTS.find(
      (a) => a.stage === st.stage && a.priority !== 'method',
    )!;
    const blockers = st.open
      ? null
      : stageBlockers(overview.artifacts, st.stage);
    return {
      key: st.stage,
      to: workspacePath(project.id, first.code),
      open: st.open,
      complete: st.complete,
      locked: st.locked,
      gateTotal: st.gateTotal,
      gate: blockers
        ? {
            to: workspacePath(project.id, blockers.codes[0]),
            count: blockers.codes.length,
          }
        : undefined,
    };
  });
  // 测试反馈 3：用户点过一个还没开启的阶段时，在挡住它的那个阶段里标出全部没定版的必做表。
  const gateStage = useGateHint(project.id);
  const gate = gateStage ? stageBlockers(overview.artifacts, gateStage) : null;
  const gateHere = gate && gate.stage === def.stage ? gate : null;
  const gateDone = !!gateStage && !gate;
  useEffect(() => {
    if (gateDone) setGateHint(project.id, null);
  }, [gateDone, project.id]);
  // 这张表所在的阶段还没开启：挡住它的必做表（上一阶段没定版的）。
  const stageGate =
    stageProgress(overview.artifacts).find((st) => st.stage === def.stage)
      ?.open === false
      ? stageBlockers(overview.artifacts, def.stage)
      : null;
  const inStage = overview.artifacts.filter(
    (a) =>
      getArtifactDef(a.code).stage === route.stage &&
      getArtifactDef(a.code).priority !== 'method',
  );
  const railStats = {
    ready: inStage.filter((a) => a.status === 'step_done').length,
    review: inStage.filter((a) => a.status === 'in_review').length,
    confirm: inStage.filter((a) => a.status === 'pending_confirm').length,
  };
  const currentSub = route.current?.subs.find((x) => x.current);
  const crumbs = [
    route.stageName,
    route.current?.label ?? def.step,
    ...(currentSub ? [currentSub.label] : []),
  ];
  const returned =
    progress?.status === 'in_progress' &&
    progress.lastEvent &&
    ['returnToEdit', 'forceReturn'].includes(progress.lastEvent.action);
  const headerStates: HeaderState[] = [];
  if (returned)
    headerStates.push({
      tone: 'warn',
      text: '已退回',
      detail:
        progress?.lastEvent?.reason ||
        '顾问退回了这张表，请按批注修改后重新提交。',
    });
  else if (status === 'locked')
    headerStates.push({
      tone: 'done',
      text: `已定版 v${artifact?.lockedVersion?.rev ?? ''} · 只读`,
      detail:
        service === 'self'
          ? '修改需由企业项目负责人解锁重开（写原因），下游会标“上游已变更”。'
          : '修改需由企业项目负责人或咨询师解锁重开（写原因），项目成员和咨询师都会收到通知，下游会标“上游已变更”。',
      detailLabel: '说明',
    });
  // 上游已变更只说一次（下面那枚带原因的标签），不再和协作状态各写一遍。
  else if (collab && !artifact?.stale)
    headerStates.push({
      tone:
        collab.tone === 'act'
          ? 'act'
          : collab.tone === 'done'
            ? 'done'
            : collab.tone === 'warn'
              ? 'warn'
              : 'wait',
      text: collab.text,
    });
  else if (status === 'in_progress')
    headerStates.push({
      tone: 'act',
      text: isEnterprise ? '企业共创中' : '进行中',
    });
  // 上游已变更、下游待核对不再单独占表头，合进标题旁的“上下游”按钮（2026-10-16 页头规整）。
  const impact = impactList(code, overview.artifacts);
  const impactWaiting = impact.filter((r) => r.stale).length;
  if (status === 'pending_confirm' && !readOnly)
    headerStates.push({ tone: 'wait', text: '现在修改需重新复核' });
  // 组织已变更（闭环第二批）：定版的部门表保留当时的部门，由咨询师判断是否重开。
  const canJudgeOrg =
    overview.isConsultAdmin || role === 'consultant' || role === 'ent_lead';
  if (progress?.orgNotice && status === 'locked') {
    headerStates.push({
      tone: 'warn',
      text: '组织已变更',
      detailLabel: '看变化',
      detail: `${progress.orgNotice}\n\n表里保留定版时的部门，不会自动改。${canJudgeOrg ? '需要按新组织调整就点“解锁重开”；不影响就点“不需要重开”。' : service === 'self' ? '由企业项目负责人判断是否需要重开。' : '由企业项目负责人或咨询师判断是否需要重开。'}`,
      actions: canJudgeOrg ? (
        <Button
          size='sm'
          variant='outline'
          disabled={dismissOrg.isPending}
          onClick={() => {
            void prompt({
              title: '不需要重开',
              description: '说明一下原因，会记在审计里，可留空。',
              defaultValue: '组织变更不影响这张表已定版的内容',
              confirmLabel: '确认不需要重开',
            }).then((note) => {
              if (note === null) return;
              dismissOrg.mutate(note, {
                onSuccess: () => toast.success('已确认不需要重开'),
                onError: (e) => toast.error(errorMessage(e)),
              });
            });
          }}
        >
          不需要重开
        </Button>
      ) : null,
    });
  }
  // 上游输入：承接的上游表及其状态（放进“上下游”弹层）；书中方法一句话放在工具栏右侧。
  const inputItems: InputItem[] = [
    ...new Set([...def.dependsOn, ...(def.reads ?? [])]),
  ]
    .filter((c) => getArtifactDef(c).priority !== 'method')
    .map((c) => {
      const up = overview.artifacts.find((a) => a.code === c);
      const st = up?.status ?? 'not_started';
      const [state, tone]: [string, InputItem['tone']] =
        st === 'locked'
          ? [
              up?.stale ? '已定版 · 上游已变更' : '已定版',
              up?.stale ? 'warn' : 'done',
            ]
          : st === 'in_review' || st === 'pending_confirm'
            ? ['复核中', 'doing']
            : st === 'step_done'
              ? ['本步完成', 'doing']
              : st === 'in_progress'
                ? ['填写中', 'doing']
                : ['未开始', 'todo'];
      return {
        code: c,
        name: getArtifactDef(c).plain,
        state,
        tone,
        to: workspacePath(project.id, c),
      };
    });
  const guideNow = taskGuide(code, {
    sub: Number(searchParams.get('sub')) || null,
    zone: searchParams.get('zone'),
  });
  const methodLine = guideNow
    ? `${guideNow.title ? `${guideNow.title}：` : ''}${guideNow.guide.how.split(/[。；]/)[0]}`
    : null;
  const links = (
    <LinksButton
      inputs={inputItems}
      stale={
        artifact?.stale
          ? {
              reason: `${artifact.staleReason ?? '引用的上游表改过了'}。`,
              advice:
                status === 'locked'
                  ? `${staleAdvice(status, actor.service)}；不受影响就在“上游改了什么”里点“已核对，保持定版”。在那之前，这张表和它的导出仍是原定版内容。`
                  : '看上游改了什么，本表跟着改好后点“已核对”。只保存不会消除这个提示。',
              onView: () => setUpstreamOpen(true),
            }
          : null
      }
      downstream={
        impact.length
          ? {
              total: impact.length,
              waiting: impactWaiting,
              onOpen: () => setImpactOpen(true),
            }
          : null
      }
    />
  );
  const bookOpen = panelOpen && asideTab === 'book';
  const methodButton = (
    <MethodButton
      text={methodLine}
      active={bookOpen}
      onClick={() =>
        bookOpen ? setAsideTab('coach') : openAside.current('book')
      }
    />
  );
  // 交出去以后的下一张：一个小链接放在状态行，不再占编辑区一整行（2026-10-16）。
  const handedOff = [
    'step_done',
    'in_review',
    'pending_confirm',
    'locked',
  ].includes(status);
  const allP0Locked = ARTIFACTS.filter((a) => a.priority === 'P0').every(
    (a) =>
      overview.artifacts.find((x) => x.code === a.code)?.status === 'locked',
  );
  const nextLink = !handedOff ? null : next ? (
    <Link
      to={workspacePath(project.id, next.code)}
      className='flex min-w-0 max-w-[16rem] items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold text-brand hover:bg-muted'
      title={`这一步${status === 'locked' ? '已定版' : status === 'step_done' ? '本步已完成' : '已交出去'}，可以接着做《${next.name}》`}
    >
      <span className='truncate'>下一张《{next.name}》</span>{' '}
      <ArrowRight className='size-3.5 shrink-0' />
    </Link>
  ) : allP0Locked ? (
    <Link
      to={`${base}/results`}
      className='flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold text-brand hover:bg-muted'
      title='全部 P0 成果都已定版'
    >
      去成果下载交付物 <ArrowRight className='size-3.5' />
    </Link>
  ) : null;
  const unsaved = dirty ? Math.max(1, edit.log.length) : 0;
  const hints: [string, string][] = chrome?.tools
    ? [
        ['Tab', '下级'],
        ['Enter', '同级'],
        ['F2', '编辑'],
        ['Ctrl+Alt+M', '批注'],
      ]
    : [
        ['Ctrl+S', '保存'],
        ['Ctrl+Z', '撤销'],
        ['Alt+Shift+↑↓', '移动行'],
        ['Ctrl+Alt+M', '批注'],
      ];

  const tabs: [AsideTab, string, number][] = (
    [
      ['coach', '对话', 0],
      ['comments', '批注', openThreads.length],
      ['changes', '修改', edit.log.length],
      ['book', '书中方法', 0],
    ] as [AsideTab, string, number][]
  ).filter(([key]) => !(employee && key === 'changes'));
  // 右栏四个页签各管一件事（开营前 UX 改版 F12）。
  const TAB_DUTY: Record<AsideTab, string> = {
    coach: '有不懂的、要起草的都可以问；要改表时会给修改卡，你确认后才写入',
    comments: '圈出格子或节点来讨论，可以 @ 成员',
    changes: '这张表改过什么、每个版本，可以定位，也可以撤销',
    book: '这一步为什么做、怎么做、做到什么程度算完成',
  };

  return (
    <EditSessionContext.Provider value={session}>
      <HowToSlotContext.Provider value={howToSlot}>
        <AIPageContextScope context={page.context}>
          <PanelToggle
            slot={topbar?.actions ?? null}
            open={panelOpen}
            onToggle={() => setPanelPref(!panelOpen)}
            count={openThreads.length}
          />
          <div className='flex min-h-0 flex-1'>
            <aside
              className={cn(
                'shrink-0 overflow-hidden border-r bg-card transition-[width] duration-(--duration-slow) ease-(--ease-out)',
                railCollapsed ? 'w-14' : 'w-[248px]',
              )}
            >
              <RouteRail
                projectId={project.id}
                route={route}
                stages={stageLinks}
                stats={railStats}
                collapsed={railCollapsed}
                onToggle={() => setRailPref(!railCollapsed)}
                materials={materialList}
                onOpenMaterial={setViewingMaterial}
                gateCodes={gateHere?.codes}
                onGate={(stage) => setGateHint(project.id, stage)}
              />
            </aside>

            <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
              <div className='shrink-0 border-b bg-background px-4 pt-1.5 md:px-5'>
                <WhereRow
                  crumbs={crumbs}
                  links={links}
                  next={nextLink}
                  subs={
                    railCollapsed && topbarItems(route).length ? (
                      <SubsMenu
                        projectId={project.id}
                        items={topbarItems(route)}
                      />
                    ) : null
                  }
                  states={headerStates}
                  savedAt={artifact?.currentVersion?.createdAt ?? null}
                  rev={artifact?.currentRev ?? 0}
                  unsaved={unsaved}
                  saving={save.isPending}
                  saveFailed={autosaveFailed}
                  onRetrySave={() => void saveShortcut.current(true)}
                />
                <div className='py-1.5'>
                  <TitleRow
                    title={chrome?.title ?? def.name}
                    chip={chrome?.chip ?? `${def.specId} · ${def.bookRef}`}
                    locked={!detail.isLoading && !unlocked}
                    chrome={chrome}
                    edit={
                      canSave
                        ? {
                            canUndo:
                              edit.log.length > 0 || edit.saved.length > 0,
                            canRedo: edit.redo.length > 0,
                            onUndo: undo,
                            onRedo: redo,
                          }
                        : null
                    }
                    method={methodButton}
                    more={{
                      revision: {
                        on: revision.on,
                        can: versions.length > 0,
                        toggle: () => revisionToggle.current(),
                      },
                      comments: {
                        open: openThreads.length,
                        onOpen: () => {
                          setPanelPref(true);
                          session.commentOn(
                            chrome?.tools?.selected ?? focusAnchor ?? '',
                          );
                        },
                      },
                      selecting,
                      onLasso: () => {
                        setPanelPref(true);
                        session.setSelecting(!selecting);
                      },
                      onHistory: () => setHistoryOpen(true),
                      onExport: () => setExportOpen(true),
                      canExport: (artifact?.currentRev ?? 0) > 0,
                      sample: hasSample(code) ? samplePath(code) : null,
                      onShortcuts: () => setShortcutsOpen(true),
                    }}
                    actions={
                      detail.data && !employee ? (
                        <ArtifactActions
                          project={project}
                          code={code}
                          title={def.name}
                          detail={detail.data}
                          actor={actor}
                          dirty={dirty}
                          saving={save.isPending}
                          onEnsureSaved={async () => (await flushSave()).saved}
                          blocking={blocking}
                          onLocateBlocking={() => {
                            const first = issues.find(
                              (i) => i.level === 'error',
                            );
                            if (first?.anchor) {
                              void locateIssue(first).then((found) => {
                                if (!found)
                                  scrollIntoViewSmooth(
                                    document.querySelector(
                                      '[data-dingze-validation]',
                                    ),
                                    { block: 'center' },
                                  );
                              });
                            } else {
                              scrollIntoViewSmooth(
                                document.querySelector(
                                  '[data-dingze-validation]',
                                ),
                                { block: 'center' },
                              );
                            }
                          }}
                          warnings={issues
                            .filter((i) => i.level !== 'error')
                            .map((i) => i.message)}
                          openComments={openThreads.length}
                        />
                      ) : null
                    }
                  />
                </div>
                {EDITABLE_CODES.has(code) && unlocked && hasToolbar(chrome) ? (
                  <div className='-mx-4 border-t px-3 md:-mx-5'>
                    <StructureToolbar chrome={chrome} readOnly={!canSave} />
                  </div>
                ) : null}
              </div>
              <main
                ref={page.ref}
                data-dingze-main
                data-dz-selecting={selecting || undefined}
                onFocusCapture={(event) => {
                  const target = event.target;
                  if (target.matches?.('input, textarea, select'))
                    lastField.current = target;
                  const anchor = target
                    .closest?.('[data-anchor]')
                    ?.getAttribute('data-anchor');
                  if (anchor) setFocusAnchor(anchor);
                }}
                onContextMenu={(event) => {
                  const anchor = (event.target as HTMLElement)
                    .closest?.('[data-anchor]')
                    ?.getAttribute('data-anchor');
                  if (
                    !anchor ||
                    !canComment ||
                    (event.target as HTMLElement).closest('input, textarea')
                  )
                    return;
                  event.preventDefault();
                  setAnchorMenu({ x: event.clientX, y: event.clientY, anchor });
                }}
                onClickCapture={(event) => {
                  if (!selecting) return;
                  const anchor = (event.target as HTMLElement)
                    .closest?.('[data-anchor]')
                    ?.getAttribute('data-anchor');
                  if (!anchor) return;
                  event.preventDefault();
                  event.stopPropagation();
                  session.toggleSelection(anchor);
                }}
                className='relative flex min-h-0 flex-1 flex-col gap-4 overflow-auto bg-[color:var(--dz-canvas)] p-4 md:p-5'
              >
                <EditMarkers
                  changed={marks.changed}
                  added={marks.added}
                  before={marks.before}
                  comments={openThreads.flatMap(threadAnchors)}
                  preview={
                    previewDraft
                      ? previewDraft.items.map((i) => i.anchor)
                      : previewAnchors
                  }
                  selection={selection}
                />
                {selecting ? (
                  <LassoBar
                    count={selection.length}
                    onWrite={() => openComposer.current(selection)}
                    onCancel={() => {
                      session.clearSelection();
                      session.setSelecting(false);
                    }}
                  />
                ) : null}
                <LassoOutlines
                  groups={pins
                    .filter((p) => !p.resolved && p.anchors.length > 1)
                    .map((p) => ({ id: p.id, no: p.no, anchors: p.anchors }))}
                  onOpen={(id) => {
                    setPanelPref(true);
                    setAsideTab('comments');
                    window.setTimeout(
                      () =>
                        scrollIntoViewSmooth(
                          document.getElementById(`comment-${id}`),
                          { block: 'nearest' },
                        ),
                      50,
                    );
                  }}
                />
                {commentDraft ? (
                  <CommentComposer
                    project={project}
                    code={code}
                    team={overview.team ?? []}
                    draft={commentDraft}
                    onChange={(text) =>
                      setCommentDraft((d) => (d ? { ...d, text } : d))
                    }
                    onClose={() => setCommentDraft(null)}
                    onSent={(id) => {
                      setCommentDraft(null);
                      setJustAdded(id);
                      if (selection.length) {
                        session.clearSelection();
                        session.setSelecting(false);
                      }
                      setPanelPref(true);
                      setAsideTab('comments');
                    }}
                  />
                ) : null}
                {anchorMenu ? (
                  <AnchorMenu
                    x={anchorMenu.x}
                    y={anchorMenu.y}
                    label={`${nameOf(anchorMenu.anchor)} 的菜单`}
                    onClose={() => setAnchorMenu(null)}
                    onComment={() => {
                      const at = anchorMenu.anchor;
                      setAnchorMenu(null);
                      setFocusAnchor(at);
                      openComposer.current([at]);
                    }}
                  />
                ) : null}
                {previewDraft ? (
                  <>
                    <div
                      className='dz-animate-enter sticky top-0 z-30 -mb-2 flex items-center gap-2 self-center rounded-full border px-3 py-1 text-xs shadow-md'
                      style={{
                        background: 'var(--dz-ai-soft)',
                        borderColor: 'var(--dz-ai)',
                      }}
                      role='status'
                    >
                      <Sparkles
                        className='size-3.5'
                        style={{ color: 'var(--dz-ai)' }}
                      />
                      正在预览数字咨询师的修改建议：琥珀色虚线和序号对应修改卡，确认后才写入
                      <Button
                        size='xs'
                        variant='ghost'
                        onClick={() => setPreviewDraft(null)}
                      >
                        回到当前
                      </Button>
                    </div>
                    <CommentPins
                      pins={previewDraft.items.map((i) => ({
                        id: -i.no,
                        no: i.no,
                        anchors: [i.anchor],
                        resolved: false,
                        label: `修改建议第 ${i.no} 条`,
                      }))}
                      activeId={null}
                      onOpen={() => {
                        setPanelPref(true);
                        setAsideTab('coach');
                      }}
                      tone='var(--dz-ai)'
                      side='left'
                      what='修改建议'
                    />
                  </>
                ) : null}
                <CommentPins
                  pins={pins}
                  activeId={activeComment ?? highlightComment}
                  onOpen={(id) => {
                    setPanelPref(true);
                    setAsideTab('comments');
                    window.setTimeout(
                      () =>
                        scrollIntoViewSmooth(
                          document.getElementById(`comment-${id}`),
                          { block: 'nearest' },
                        ),
                      50,
                    );
                  }}
                />

                {gateHere && gateStage ? (
                  <div
                    role='status'
                    className='dz-animate-enter flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2 text-sm'
                  >
                    <Lock className='size-4 shrink-0 text-destructive' />
                    <span className='min-w-0 flex-1'>
                      「{STAGES.find((x) => x.key === gateStage)!.flow}
                      」还没开启：
                      {
                        STAGES.find((x) => x.key === gateHere.stage)!.flow
                      }还有{' '}
                      <b className='text-destructive'>
                        {gateHere.codes.length} 张必做表没定版
                      </b>
                      ，左侧已用红色标出，全部定版后自动开启。
                    </span>
                    {gateHere.codes.includes(code) ? null : (
                      <Link
                        to={workspacePath(project.id, gateHere.codes[0])}
                        className='inline-flex shrink-0 items-center gap-1 font-medium text-destructive underline'
                      >
                        去第一张 <ArrowRight className='size-3.5' />
                      </Link>
                    )}
                    <Button
                      size='xs'
                      variant='ghost'
                      onClick={() => setGateHint(project.id, null)}
                    >
                      知道了
                    </Button>
                  </div>
                ) : null}

                {detail.isLoading ? (
                  <Skeleton className='h-96 rounded-xl' />
                ) : detail.error ? (
                  <ErrorAlert
                    title='成果加载失败'
                    description={errorMessage(detail.error)}
                    retrying={detail.isFetching}
                    onRetry={() => void detail.refetch()}
                  />
                ) : !unlocked && stageGate ? (
                  <Alert>
                    <Lock />
                    <AlertTitle>这一步还没解锁</AlertTitle>
                    <AlertDescription className='flex flex-col gap-2'>
                      <span>
                        「{STAGES.find((x) => x.key === stageGate.stage)!.flow}
                        」还有 {stageGate.codes.length}{' '}
                        张必做表没定版，全部定版后这里才开启。
                      </span>
                      <ul className='flex flex-col gap-1'>
                        {stageGate.codes.map((c) => (
                          <li key={c}>
                            <Link
                              to={workspacePath(project.id, c)}
                              onClick={() => setGateHint(project.id, def.stage)}
                              className='inline-flex items-center gap-1 font-medium text-destructive underline'
                            >
                              {getArtifactDef(c).specId} 《
                              {getArtifactDef(c).name}》 ·{' '}
                              {
                                STATUS_LABELS[
                                  overview.artifacts.find((a) => a.code === c)
                                    ?.status ?? 'not_started'
                                ]
                              }{' '}
                              <ArrowRight className='size-3.5' />
                            </Link>
                          </li>
                        ))}
                      </ul>
                      <Button
                        className='self-start'
                        nativeButton={false}
                        render={
                          <Link
                            to={workspacePath(project.id, stageGate.codes[0])}
                            onClick={() => setGateHint(project.id, def.stage)}
                          />
                        }
                      >
                        去第一张没定版的表 <ArrowRight />
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : !unlocked ? (
                  <Alert>
                    <Lock />
                    <AlertTitle>这一步还没解锁</AlertTitle>
                    <AlertDescription className='flex flex-col gap-1'>
                      <span>{detail.data?.unlock.waitingFor}</span>
                      <span className='flex flex-wrap gap-x-3'>
                        {blockingCodes(def, overview.artifacts).map((c) => (
                          <Link
                            key={c}
                            to={workspacePath(project.id, c)}
                            className='inline-flex items-center gap-1 font-medium text-brand underline'
                          >
                            去做 {getArtifactDef(c).specId} 《
                            {getArtifactDef(c).name}》{' '}
                            <ArrowRight className='size-3.5' />
                          </Link>
                        ))}
                      </span>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    {viewRev ? (
                      <div className='dz-animate-enter flex flex-wrap items-center gap-2 rounded-xl border border-[color:var(--dz-changed)] bg-card px-4 py-2 text-sm'>
                        <History
                          className='size-4'
                          style={{ color: 'var(--dz-changed)' }}
                        />
                        <span className='font-semibold'>
                          正在查看 v{viewRev}
                        </span>
                        {viewRound ? (
                          <span className='rounded bg-status-locked px-1.5 text-xs text-status-locked-foreground'>
                            {viewRound}
                          </span>
                        ) : null}
                        <span className='text-muted-foreground'>
                          {viewed.data
                            ? `${viewed.data.by || '—'} · ${formatTime(viewed.data.at)} · 只读`
                            : viewed.error
                              ? errorMessage(viewed.error)
                              : '加载中…'}
                        </span>
                        <span className='ml-auto flex gap-1.5'>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => {
                              const next = new URLSearchParams(searchParams);
                              next.delete('view');
                              setSearchParams(next, { replace: true });
                              compareWith(viewRev, true).catch(() =>
                                toast.error('读取对比版本失败'),
                              );
                            }}
                          >
                            和当前对比
                          </Button>
                          <Button
                            size='sm'
                            onClick={() => {
                              const next = new URLSearchParams(searchParams);
                              next.delete('view');
                              setSearchParams(next, { replace: true });
                            }}
                          >
                            回到当前版本
                          </Button>
                        </span>
                      </div>
                    ) : null}
                    {status === 'not_started' &&
                    serverRev === 0 &&
                    !readOnly &&
                    !previewDraft &&
                    !viewRev &&
                    edit.log.length === 0 &&
                    !draftHintOff ? (
                      <DraftHint
                        code={code}
                        onDraft={() => {
                          openAside.current('coach');
                          askCoach(
                            `请结合我们企业的资料、画像和已定版的上游表，直接起草《${def.plain}》整张表，用修改卡给我，我确认后再写入。缺的信息先用【待补】标出来。`,
                          );
                        }}
                        onDismiss={() => setDraftHintOff(true)}
                      />
                    ) : null}
                    {EDITABLE_CODES.has(code) ? (
                      <div
                        data-dz-readonly={
                          (readOnly && !previewDraft) || viewRev
                            ? ''
                            : undefined
                        }
                        className='contents'
                      >
                        <RegionErrorBoundary
                          title={
                            previewDraft
                              ? '这条修改建议预览不了'
                              : '这张表显示出错'
                          }
                          description={
                            previewDraft
                              ? '建议的内容不完整，表里没有任何改动。收起预览后可以在修改卡上不采纳。'
                              : '可以刷新页面重试；未保存的修改在“修改”里。'
                          }
                          action={
                            previewDraft
                              ? {
                                  label: '收起预览',
                                  onClick: () => setPreviewDraft(null),
                                }
                              : undefined
                          }
                          resetKeys={[previewDraft, code]}
                        >
                          <ArtifactEditor
                            code={code}
                            value={
                              viewRev
                                ? (viewed.data?.payload ?? draft)
                                : previewDraft
                                  ? previewDraft.payload
                                  : draft
                            }
                            onChange={
                              viewRev
                                ? () =>
                                    toast.info(
                                      '正在查看历史版本：点“回到当前版本”后再改',
                                    )
                                : previewDraft
                                  ? () =>
                                      toast.info(
                                        '正在预览修改建议：先在修改卡上确认或不采纳',
                                      )
                                  : setDraft
                            }
                            readOnly={readOnly || !!previewDraft || !!viewRev}
                            issues={issues}
                            upstream={upstream}
                            projectYear={project.year}
                            keyProjectLevel={project.keyProjectLevel}
                            orgUnits={overview.orgUnits ?? []}
                            team={overview.team ?? []}
                            scheduleScale={project.scheduleScale}
                            enterprise={project.enterprise?.name ?? '企业'}
                          />
                        </RegionErrorBoundary>
                      </div>
                    ) : (
                      <Alert>
                        <AlertTitle>这张表暂无在线编辑器</AlertTitle>
                        <AlertDescription>
                          请按方法手册在线下完成，成果以附件形式由咨询师归档。
                        </AlertDescription>
                      </Alert>
                    )}

                    {EDITABLE_CODES.has(code) ? (
                      <ValidationBar
                        issues={issues}
                        hasRules
                        optional={def.priority === 'P1'}
                        onFix={
                          readOnly || previewDraft || !draft
                            ? undefined
                            : (fix) => {
                                try {
                                  commit(applyChanges(draft, fix.changes), {
                                    via: 'edit',
                                    label: `${fix.label}：${fix.changes
                                      .map((c) => c.label)
                                      .filter(Boolean)
                                      .join('、')}`,
                                  });
                                  toast.success(
                                    `${fix.label}：已写入草稿，稍后自动保存`,
                                  );
                                } catch (error) {
                                  toast.error(errorMessage(error));
                                }
                              }
                        }
                      />
                    ) : null}
                    {EDITABLE_CODES.has(code) ? (
                      <Attachments
                        code={code}
                        canUpload={canSave && !previewDraft && !viewRev}
                      />
                    ) : null}
                    {detail.data &&
                    (status === 'pending_confirm' ||
                      status === 'locked' ||
                      detail.data.dissents.length > 0) ? (
                      <DissentList
                        detail={detail.data}
                        project={project}
                        code={code}
                      />
                    ) : null}
                  </>
                )}
                {activeComment ? (
                  <div
                    className='dz-animate-enter sticky bottom-2 z-20 flex flex-wrap items-center gap-2 self-start rounded-full border px-3 py-1 text-xs shadow-sm'
                    style={{
                      borderColor: 'var(--dz-comment)',
                      background:
                        'color-mix(in oklab, var(--dz-comment) 10%, var(--background))',
                    }}
                  >
                    正在按批注 {circled(numberOf(activeComment) ?? 0)}{' '}
                    修改：改动会关联到这条批注，保存后自动回复
                    <Button
                      size='xs'
                      variant='ghost'
                      onClick={() => setActiveComment(null)}
                    >
                      结束
                    </Button>
                  </div>
                ) : null}
              </main>
              {EDITABLE_CODES.has(code) && unlocked ? (
                <StatusBar
                  summary={
                    previewDraft
                      ? [
                          { tone: 'warn', text: '修改建议待确认' },
                          ...(chrome?.summary ?? []).map((x) => ({
                            ...x,
                            text: `预览：${x.text}`,
                          })),
                        ]
                      : chrome?.summary
                  }
                  errors={blocking}
                  optional={def.priority === 'P1'}
                  warnings={issues.length - blocking}
                  openComments={openThreads.length}
                  revisionOn={revision.on}
                  revisionLabel={
                    revision.baseRev ? `v${revision.baseRev}` : undefined
                  }
                  selected={
                    chrome?.tools?.selectedLabel ??
                    (focusAnchor ? nameOf(focusAnchor) : null)
                  }
                  hints={hints}
                  onIssues={() =>
                    scrollIntoViewSmooth(
                      document.querySelector('[data-dingze-validation]'),
                      { block: 'center' },
                    )
                  }
                />
              ) : null}
              <ShortcutsDialog
                open={shortcutsOpen}
                onOpenChange={setShortcutsOpen}
              />
              <ExportDialog
                open={exportOpen}
                hasSaved={(artifact?.currentRev ?? 0) > 0}
                onClose={() => setExportOpen(false)}
              >
                <ExportButton
                  code={code}
                  name={def.name}
                  payload={artifact?.currentVersion?.payload}
                  rev={artifact?.currentRev ?? 0}
                  status={status}
                  enterprise={project.enterprise?.shortName ?? '企业'}
                  projectName={project.name}
                  upstream={upstream}
                  dirty={dirty}
                  onExported={recordExport}
                  variant='ghost'
                />
                <CharterDocxButton
                  code={code}
                  payload={artifact?.currentVersion?.payload}
                  rev={artifact?.currentRev ?? 0}
                  status={status}
                  enterprise={project.enterprise?.name ?? '企业'}
                  projectName={project.name}
                  year={project.year}
                  dirty={dirty}
                  onExported={recordExport}
                  variant='ghost'
                />
                <DiagramExportButton
                  code={code}
                  name={def.name}
                  payload={artifact?.currentVersion?.payload}
                  rev={artifact?.currentRev ?? 0}
                  status={status}
                  enterprise={project.enterprise?.shortName ?? '企业'}
                  dirty={dirty}
                  onExported={recordExport}
                  variant='ghost'
                />
                <PlanBookExportButton
                  code={code}
                  project={project}
                  rev={artifact?.currentRev ?? 0}
                  enterprise={project.enterprise?.name ?? '企业'}
                  year={project.year}
                  dirty={dirty}
                  onExported={recordExport}
                  variant='ghost'
                />
              </ExportDialog>
              <MaterialViewer
                id={viewingMaterial}
                onClose={() => setViewingMaterial(null)}
              />
              <ArtifactHistorySheet
                project={project}
                code={historyOpen ? code : null}
                onClose={() => setHistoryOpen(false)}
              />
              <ImpactDialog
                project={project}
                title={def.plain}
                rows={impactList(code, overview.artifacts)}
                open={impactOpen}
                onClose={() => setImpactOpen(false)}
                canReopen={
                  overview.isConsultAdmin ||
                  role === 'consultant' ||
                  role === 'ent_lead'
                }
              />
              <UpstreamChangesDialog
                project={project}
                code={code}
                open={upstreamOpen}
                onClose={() => setUpstreamOpen(false)}
                locked={status === 'locked'}
                canAcknowledge={
                  status === 'locked'
                    ? overview.isConsultAdmin ||
                      role === 'consultant' ||
                      role === 'ent_lead'
                    : canPerform('save', actor)
                }
              />
            </div>

            {narrowPanel ? (
              <div
                aria-hidden
                onClick={() => setPanelPref(false)}
                className={cn(
                  'fixed inset-0 top-14 z-30 bg-black/20 backdrop-blur-[1px] transition-opacity duration-(--duration-normal) ease-(--ease-out) dark:bg-black/45',
                  panelOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              />
            ) : null}
            <aside
              aria-label='对话、批注、修改与书中方法'
              aria-hidden={!panelOpen || undefined}
              inert={!panelOpen || undefined}
              data-dingze-coach
              className={cn(
                'flex min-h-0 shrink-0 flex-col border-l bg-card',
                narrowPanel
                  ? cn(
                      'fixed top-14 right-0 bottom-0 z-40 w-[380px] max-w-[92vw] shadow-2xl transition-[translate] duration-(--duration-slow) ease-(--ease-sheet)',
                      panelOpen
                        ? 'translate-x-0'
                        : 'pointer-events-none translate-x-full',
                    )
                  : cn(
                      'overflow-hidden transition-[width,opacity] duration-(--duration-slow) ease-(--ease-out)',
                      panelOpen
                        ? 'w-[380px] opacity-100'
                        : 'pointer-events-none w-0 border-l-0 opacity-0',
                    ),
              )}
            >
              <div className='flex min-h-0 w-[380px] max-w-[92vw] flex-1 flex-col'>
                <div
                  role='tablist'
                  aria-label='右栏'
                  className='flex shrink-0 items-end gap-1 border-b px-3 pt-2'
                >
                  {tabs.map(([key, label, count]) => (
                    <button
                      key={key}
                      type='button'
                      role='tab'
                      aria-selected={asideTab === key}
                      title={TAB_DUTY[key]}
                      onClick={() => setAsideTab(key)}
                      className={cn(
                        'flex items-center gap-1 border-b-2 px-2.5 pb-2 text-sm transition-colors duration-(--duration-fast) ease-(--ease-snappy)',
                        asideTab === key
                          ? 'border-brand font-semibold text-foreground'
                          : 'border-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {label}
                      {count ? (
                        <span
                          className='rounded-full px-1.5 text-[11px] font-bold text-white tabular-nums'
                          style={{
                            background:
                              key === 'comments'
                                ? 'var(--dz-comment)'
                                : 'var(--dz-changed)',
                          }}
                        >
                          {count}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                <div
                  className={cn(
                    'flex min-h-0 flex-1 flex-col',
                    asideTab !== 'coach' && 'hidden',
                  )}
                >
                  <CoachPanel
                    stage={def.stage}
                    chatId={`dingze-${project.id}-${code}`}
                  />
                </div>
                <div
                  className={cn(
                    'min-h-0 flex-1 overflow-y-auto p-3',
                    asideTab !== 'comments' && 'hidden',
                  )}
                >
                  <CommentsPanel
                    project={project}
                    code={code}
                    team={overview.team ?? []}
                    canComment={canComment}
                    canResolveAny={
                      overview.isConsultAdmin ||
                      role === 'ent_lead' ||
                      role === 'consultant'
                    }
                    currentUserId={identity.data?.id ?? null}
                    highlightId={justAdded ?? highlightComment}
                    numberOf={numberOf}
                    draft={commentDraft}
                    onOpenDraft={() => {
                      setCommentDraft((d) => (d ? { ...d } : d));
                      window.requestAnimationFrame(() => {
                        const composer = document.querySelector<HTMLElement>(
                          '[data-dz-comment-composer]',
                        );
                        if (!composer) return;
                        scrollIntoViewSmooth(composer, { block: 'center' });
                        composer
                          .querySelector<HTMLTextAreaElement>('textarea')
                          ?.focus({ preventScroll: true });
                      });
                    }}
                    onNew={() => openComposer.current([])}
                  />
                </div>
                <div
                  className={cn(
                    'min-h-0 flex-1 overflow-y-auto p-3',
                    asideTab !== 'changes' && 'hidden',
                  )}
                >
                  <ChangesPanel
                    project={project}
                    code={code}
                    commentNo={numberOf}
                  />
                </div>
                <div
                  className={cn(
                    'min-h-0 flex-1 overflow-y-auto bg-book p-4 text-sm text-book-foreground',
                    asideTab !== 'book' && 'hidden',
                  )}
                >
                  {methodLine ? (
                    <p className='font-semibold'>{methodLine}</p>
                  ) : null}
                  <div ref={setHowToSlot} className='mt-3 empty:hidden' />
                  <BookMethod
                    def={def}
                    sub={Number(searchParams.get('sub')) || null}
                    zone={searchParams.get('zone')}
                  />
                  {overview.isConsultAdmin ||
                  (!!role && CONSULTANT_ROLES.includes(role)) ? (
                    <div className='mt-4 border-t border-book-border pt-3'>
                      <GuidanceGapButton
                        project={project}
                        code={code}
                        artifactName={def.name}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </aside>
          </div>
        </AIPageContextScope>
      </HowToSlotContext.Provider>
    </EditSessionContext.Provider>
  );
}

/** 空表提示：一张新表最省力的开头是让数字咨询师按资料起草，再改；也可以先看示例。 */
function DraftHint({
  code,
  onDraft,
  onDismiss,
}: {
  code: string;
  onDraft: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className='dz-animate-enter mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-3 text-sm'>
      <Sparkles className='size-4 shrink-0 text-primary' />
      <span className='min-w-0 flex-1'>
        <span className='font-semibold'>这张表还是空的。</span>{' '}
        不用一格一格填：让数字咨询师按你上传的资料先起草一版，你再改。它只给修改卡，确认后才写进表里。
      </span>
      <span className='flex shrink-0 gap-2'>
        <Button size='sm' onClick={onDraft}>
          <Sparkles /> 按资料起草这张表
        </Button>
        {hasSample(code) ? (
          <Button
            size='sm'
            variant='outline'
            nativeButton={false}
            render={
              <Link to={samplePath(code)} target='_blank' rel='noopener' />
            }
          >
            <Eye /> 看示例
          </Button>
        ) : null}
        <Button
          size='sm'
          variant='ghost'
          onClick={onDismiss}
          aria-label='关闭提示'
        >
          自己填
        </Button>
      </span>
    </div>
  );
}
