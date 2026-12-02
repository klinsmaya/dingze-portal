import { Check, ChevronDown, CircleCheck, Ellipsis, Eye, FolderOpen, History, Paperclip, MessageSquarePlus, MessageSquareText, PencilLine, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { Link } from "react-router";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  AIChatWindow,
  AIToolRendererProvider,
  type AIToolRendererMap,
  type AIToolRendererProps,
} from "@/extensions/nocobase-ai/components";
import {
  AIChatProvider,
  useAI,
  useAIChatBase,
  useAIChatController,
  useAIChatMessages,
  useAIPageContextScope,
} from "@/extensions/nocobase-ai/providers";
import { INCOMPLETE_ROW_MESSAGE, STATUS_LABELS, type StageKey, canManageLibrary, canRequestExpert, diffPayloads, getArtifactDef, isArtifactCode } from "@dingze/shared";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ATTACHMENT_ACCEPT } from "@/lib/dingze/attachments";
import { MATERIAL_ACCEPT } from "@/lib/dingze/extract-text";
import { useMaterials } from "@/lib/dingze/materials-api";
import { type ChangeOp, OP_LABELS, type ProposedChange, applyChanges, describeValue } from "@/lib/dingze/changes";
import { COACH_BY_STAGE, PROPOSE_TOOL } from "@/lib/dingze/coach";
import { isRepeatedResult, proposalNote } from "@/lib/dingze/proposal-save";
import { ROLE_GUIDES } from "@/lib/dingze/guide";
import { PORTAL_ROLE_LABELS, type PortalRole, portalRoleIn } from "@/lib/dingze/portal-role";
import { useSystemRoles } from "@/lib/dingze/system-roles";
import { usePersistentFlag } from "@/lib/dingze/view-prefs";
import { cn } from "@/lib/utils";
import { RegionErrorBoundary } from "@/components/dingze/region-error-boundary";
import { getAt, preview } from "@/lib/dingze/edit-log";
import { locateAnchor } from "@/lib/dingze/locate";

import { useProjectContext } from "../project-context";
import { type EditSession, useEditSession } from "./edit-session";
import { useAttachmentFill } from "./attachments";
import { takeLaterSay } from "@/lib/dingze/coach-later";
import { SmoothCollapse } from "@/components/dingze/motion";
import { useMaterialUpload } from "./material-shared";

const SAY = "dz:coach-say";

/** Put a first sentence into the digital consultant's composer and send it. */
export function askCoach(text: string, send = true, files: File[] = []) {
  if (send) lastSendAt = Date.now();
  window.dispatchEvent(new CustomEvent(SAY, { detail: { text, send, files } }));
}

/** When the user last sent something here: a change card arriving after that previews right away. */
let lastSendAt = 0;

type ProposalArgs = { summary?: string; changes?: ProposedChange[] };

function readProposal(part: AIToolRendererProps["part"]): {
  toolId?: string;
  args: ProposalArgs;
} {
  const input =
    (part as { input?: { toolId?: string; args?: ProposalArgs } }).input ?? {};
  return { toolId: input.toolId, args: input.args ?? {} };
}

/**
 * NocoBase streams the tool result back as the bare `content` string, with the
 * frontend tool's `status` (or a rejection) kept on the call's provider metadata.
 */
function readOutcome(part: AIToolRendererProps["part"]) {
  const { state, output, errorText } = part as {
    state?: string;
    output?: unknown;
    errorText?: string;
  };
  const meta = (
    part as { callProviderMetadata?: { nocobase?: Record<string, unknown> } }
  ).callProviderMetadata?.nocobase;
  const result =
    output && typeof output === "object"
      ? (output as { status?: string; content?: string })
      : undefined;
  const message =
    typeof output === "string" ? output : (result?.content ?? errorText);
  const status = String(result?.status ?? meta?.status ?? "").toLowerCase();
  const invoke = String(meta?.invokeStatus ?? "").toLowerCase();
  // A card left open when the user typed something else is closed by the server as “ignored”:
  // nothing was written, so it must not read as 已写入草稿.
  const ignored = typeof message === "string" && /ignored the application for tools usage/i.test(message);
  // The user pressed 停止 before this card was confirmed: the server closes the call as aborted.
  const stopped = typeof message === "string" && /interrupted because the conversation was aborted/i.test(message);
  const ok =
    state === "output-available" &&
    status !== "error" &&
    !invoke.startsWith("reject") &&
    !ignored &&
    !stopped;
  return {
    ok,
    message: stopped
      ? "这一轮已停止，表里没有任何改动。"
      : ignored
        ? "这张卡没有确认，表里没有任何改动。"
        : message,
  };
}

/**
 * The suggestion card for `dingzeProposeChanges`: dashed amber while waiting, and the
 * change is only written after the user presses “确认写入”.
 */
function SuggestionCard({
  part,
  disabled,
  onApprove,
  onReject,
  onRevise,
}: AIToolRendererProps) {
  const { args } = readProposal(part);
  const state = (part as { state?: string }).state;
  // A card arriving within minutes of the user's message is live; replayed history does not preview.
  const live = useRef<boolean | null>(null);
  if (live.current === null) live.current = state === "input-streaming" || Date.now() - lastSendAt < 5 * 60_000;
  // 不采纳 takes effect on the click: the card closes and its preview goes away at once, without
  // waiting for the conversation to come back (验收 D02).
  const [rejected, setRejected] = useState(false);
  const decided =
    rejected ||
    state === "output-available" ||
    state === "output-error" ||
    state === "output-denied";
  const changes = args.changes ?? [];
  const reject: typeof onReject = (reason) => {
    setRejected(true);
    return onReject(reason);
  };

  if (decided) {
    const outcome = readOutcome(part);
    const ok = !rejected && outcome.ok;
    if (ok && isRepeatedResult(outcome.message)) return <RepeatedNote />;
    // A successful result goes on with instructions for the consultant: the user sees its first sentence.
    const message = rejected && !outcome.message ? "表里没有任何改动。" : ok && outcome.message ? proposalNote(outcome.message) : outcome.message;
    return (
      <div className="rounded-xl border bg-card p-3 text-sm">
        <div
          className={
            ok
              ? "text-xs font-bold text-status-done-foreground"
              : "text-xs font-bold text-muted-foreground"
          }
        >
          {ok ? "已写入草稿" : "未采纳"}
        </div>
        <div className={ok ? "" : "text-muted-foreground line-through"}>
          {args.summary ?? changes.map((c) => c.label ?? c.path).join("、")}
        </div>
        {message ? (
          <div className="mt-1 text-xs text-muted-foreground">{message}</div>
        ) : null}
      </div>
    );
  }

  return (
    <RegionErrorBoundary
      title="这条修改建议显示不了"
      description="建议的内容不完整，表里没有任何改动。可以不采纳，再让数字咨询师重出。"
      action={disabled ? undefined : { label: "不采纳", onClick: () => reject("建议内容不完整，用户不采纳") }}
      resetKeys={[JSON.stringify(args)]}
    >
      <PendingCard
        args={args}
        callId={(part as { toolCallId?: string }).toolCallId ?? ""}
        live={live.current}
        disabled={disabled}
        onApprove={onApprove}
        onReject={reject}
        onRevise={onRevise}
      />
    </RegionErrorBoundary>
  );
}

/** In place of a card that only repeats one already written: there is nothing to confirm. */
function RepeatedNote() {
  return (
    <p className="rounded-xl border bg-card px-3 py-2 text-xs text-muted-foreground" role="status">
      数字咨询师又出了一张同样的修改卡。这组修改已经在草稿里，已替你跳过，没有重复写入。
    </p>
  );
}

type CardRow = { no: number | null; op: ChangeOp; name: string; before?: string; after?: string; parts?: { no: number; title: string; amount: string; note?: string }[] };

/** One numbered item per thing the card adds or changes, with the anchor it previews at. */
function cardRows(session: EditSession, changes: ProposedChange[]) {
  const rows: CardRow[] = [];
  const items: { anchor: string; no: number }[] = [];
  let no = 0;
  let prev: unknown = session.draft;
  for (const change of changes) {
    const op = change.op ?? "set";
    const cur = applyChanges(prev, [change]);
    const name = change.label ?? session.nameOf(change.path) ?? change.path;
    const before = getAt(prev, change.path);
    if (op === "split") {
      const added = diffPayloads(prev, cur).filter((d) => d.kind === "added").map((d) => d.path);
      const anchors = [change.path, ...added];
      const parts = (Array.isArray(change.value) ? (change.value as Record<string, unknown>[]) : []).map((p, i): { no: number; title: string; amount: string; note?: string } => {
        const n = ++no;
        if (anchors[i]) items.push({ anchor: anchors[i], no: n });
        const fields = Object.entries(p).filter(([k, v]) => k !== "id" && typeof v === "string" && v) as [string, string][];
        const amount = String(p.value ?? p.amount ?? "");
        return { no: n, title: fields.filter(([k]) => k !== "value" && k !== "metric").map(([, v]) => v)[0] ?? describeValue(p), amount };
      });
      const kids = Array.isArray((cur as { nodes?: { parentId?: string }[] }).nodes) ? (cur as { nodes: { parentId?: string }[] }).nodes.filter((n) => n.parentId === change.path.split(".").pop()).length : 0;
      if (parts[0] && kids) parts[0].note = `原来的 ${kids} 条下级跟到这条`;
      const item = (before ?? {}) as { value?: unknown; unit?: unknown };
      rows.push({ no: null, op, name, before: [name, item.value, item.unit && !String(item.value ?? "").includes(String(item.unit)) ? item.unit : ""].filter(Boolean).join(" "), parts });
    } else if (op === "remove") {
      rows.push({ no: null, op, name, before: name || preview(before, 60) });
    } else if (op === "move") {
      const target = (change.value ?? {}) as { parentId?: string | null };
      const n = ++no;
      items.push({ anchor: change.path, no: n });
      rows.push({ no: n, op, name, after: target.parentId ? `移到「${session.nameOf(`${change.path.split(".").slice(0, -1).join(".")}.${target.parentId}`)}」下` : "移到第一级" });
    } else {
      const n = ++no;
      items.push({ anchor: change.path.replace(/\.\+$/, ""), no: n });
      const append = change.path.endsWith(".+");
      const had = before !== undefined && before !== null && before !== "" && !(Array.isArray(before) && before.length === 0);
      rows.push({ no: n, op, name: `${append ? "新增 · " : ""}${name}`, before: !append && had ? preview(before, 80) : undefined, after: describeValue(change.value) || preview(change.value, 120) });
    }
    prev = cur;
  }
  return { rows, items, next: prev };
}

/**
 * 修改卡 (design 10 画面 6): what changes (拆分 / 修改 / 删除 / 移动, numbered like the amber preview on
 * the canvas), whether the sums still add up, and the comment it will be attached to. Nothing is
 * written until 确认修改.
 */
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
  /** Arrived in this session (not replayed history): preview on the canvas right away. */
  live: boolean;
  disabled?: boolean;
  onApprove: AIToolRendererProps["onApprove"];
  onReject: AIToolRendererProps["onReject"];
  onRevise: AIToolRendererProps["onRevise"];
}) {
  const session = useEditSession();
  const changes = useMemo(() => args.changes ?? [], [args.changes]);
  const built = useMemo(() => {
    if (!session) return null;
    try {
      const rows = cardRows(session, changes);
      // A suggestion with an incomplete row must not reach the preview, where editors would trip on it.
      if (session.validate(rows.next).some((i) => i.message === INCOMPLETE_ROW_MESSAGE)) throw new Error("建议里有一条内容不完整");
      return { ...rows, invalid: null as string | null };
    } catch (error) {
      return { rows: [] as CardRow[], items: [], next: session.draft, invalid: error instanceof Error ? error.message : "路径无效" };
    }
  }, [session, changes]);
  const [previewing, setPreviewing] = useState(live);
  // One decision per card: a fast double click must not send both 确认 and 不采纳.
  const [decided, setDecided] = useState(false);
  const draftAtDecision = useRef<unknown>(undefined);
  const decide = (fn: () => void) => () => {
    if (decided) return;
    draftAtDecision.current = session?.draft;
    setDecided(true);
    fn();
  };
  // Once the confirmed change is in the draft the preview has done its job. Keeping it up until the
  // conversation finishes would leave the table read-only and show the change applied twice.
  const written = decided && session?.draft !== draftAtDecision.current;
  // The same card issued again after it was already written (测试反馈 1): nothing left to preview,
  // and nothing left to confirm. It is answered for the user (the consultant is told it is already
  // written) and shows as a one-line note; only a consultant that keeps issuing it gets the card,
  // with a hint, in front of the user.
  const alreadyWritten = !!session?.proposalWritten(changes);
  const answered = !!session?.repeats.repeatAnswered(callId);
  const answering = alreadyWritten && !decided && !!session?.repeats.canAnswerRepeat(changes, callId);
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
  // 改一下 is not a decision: the card stays open, can be cancelled, and 确认修改 stays available.
  const [revising, setRevising] = useState(false);
  const key = JSON.stringify(built?.items ?? []);
  useEffect(() => {
    if (!session || !built || built.invalid || written || repeated) return;
    if (previewing) session.setPreviewDraft({ payload: built.next, items: built.items });
    else session.setPreview(built.items.map((i) => i.anchor));
    return () => {
      session.setPreviewDraft(null);
      session.setPreview([]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, previewing, written, repeated]);

  const impact = useMemo(() => {
    if (!session || !built || built.invalid) return null;
    const errors = (payload: unknown) => session.validate(payload).filter((i) => i.level === "error");
    const before = errors(session.draft);
    const after = errors(built.next);
    return {
      before: before.length,
      after: after.length,
      fixed: before.filter((b) => !after.some((a) => a.message === b.message)),
      added: after.filter((a) => !before.some((b) => b.message === a.message)),
    };
  }, [session, built]);
  // 合计核对: the sums this change touches, before → after (路径 下级合计).
  const checks = useMemo(() => {
    const fn = session?.chrome.current?.checks;
    if (!fn || !built || built.invalid) return [];
    try {
      const was = new Map(fn(session!.draft).map((c) => [c.id, c]));
      const touched = new Set(built.items.map((i) => i.anchor.split(".").pop()));
      return fn(built.next)
        .filter((c) => touched.has(c.id) || was.get(c.id)?.text !== c.text)
        .map((c) => ({ ...c, same: was.get(c.id)?.text === c.text }));
    } catch {
      return [];
    }
  }, [session, built]);
  const comment = session?.activeComment ? session.commentInfo(session.activeComment) : null;
  // 中栏 ↔ 右栏联动（产品走查第一批）：点卡片的一条滚到表里那一行；光标在表里的某一行时，
  // 碰到这一行的卡片加一圈高亮、那一条标“当前行”。
  const focus = session?.focusAnchor ?? null;
  const anchorOf = (no: number | null) => (no ? built?.items.find((i) => i.no === no)?.anchor ?? null : null);
  const touches = (anchor: string | null) => !!focus && !!anchor && (anchor === focus || anchor.startsWith(`${focus}.`) || focus.startsWith(`${anchor}.`));
  const related = !!built && !built.invalid && built.items.some((i) => touches(i.anchor));
  const goTo = (no: number | null) => {
    const anchor = anchorOf(no);
    if (anchor) locateAnchor(anchor);
  };

  if (answered || answering) return <RepeatedNote />;
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border-2 border-dashed p-3 text-sm", related && "ring-2 ring-offset-1 ring-[color:var(--dz-ai)]")} style={{ borderColor: "var(--dz-ai)", background: "var(--dz-ai-soft)" }}>
      <div className="flex items-center justify-between gap-2 text-xs font-bold" style={{ color: "var(--dz-ai)" }}>
        <span className="flex items-center gap-1">
          <Sparkles className="size-3.5" /> 修改建议{args.summary ? ` · ${args.summary}` : ""}
        </span>
        <span className="shrink-0">{written ? "已写入草稿" : "待你确认"}</span>
      </div>
      {repeated ? (
        <p className="rounded-lg border bg-card px-2.5 py-2 text-xs" role="status">
          这组修改刚才已经写入草稿，这是重复出的一张卡。点“确认修改”不会重复写入，也可以直接“不采纳”。
        </p>
      ) : null}
      {built?.invalid ? <p className="text-xs text-destructive">这条建议对不上表里的位置（{built.invalid}），请让数字咨询师重出。</p> : null}
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {built?.rows.map((row, i) => (
          <li
            key={i}
            className={cn("flex flex-col gap-1 px-2.5 py-2", anchorOf(row.no) && "cursor-pointer hover:bg-muted/40", touches(anchorOf(row.no)) && "bg-muted/60")}
            onClick={anchorOf(row.no) ? () => goTo(row.no) : undefined}
            title={anchorOf(row.no) ? "点一下，滚到表里这一行" : undefined}
          >
            <div className="flex items-start gap-1.5">
              {row.op !== "set" ? (
                <span className="shrink-0 rounded border px-1 text-[10px] font-semibold" style={{ color: "var(--dz-ai)", borderColor: "var(--dz-ai)" }}>
                  {OP_LABELS[row.op]}
                </span>
              ) : null}
              {row.no ? <NoBadge no={row.no} /> : null}
              <span className={cn("min-w-0 flex-1 text-xs", row.op === "split" || row.op === "remove" ? "text-destructive line-through" : "text-muted-foreground")}>
                {row.op === "split" || row.op === "remove" ? row.before || row.name : row.name}
              </span>
              {touches(anchorOf(row.no)) ? <span className="shrink-0 rounded px-1 text-[10px] font-semibold text-white" style={{ background: "var(--dz-ai)" }}>当前行</span> : null}
            </div>
            {row.op === "set" || row.op === "move" ? (
              <div className="ml-6">
                {row.before ? <div className="text-xs text-muted-foreground line-through">{row.before}</div> : null}
                <div className="font-semibold">{row.after}</div>
              </div>
            ) : null}
            {row.parts?.map((p) => (
              <div key={p.no} className={cn("flex items-start gap-1.5 rounded", anchorOf(p.no) && "cursor-pointer hover:bg-muted/40", touches(anchorOf(p.no)) && "bg-muted/60")} onClick={anchorOf(p.no) ? (e) => { e.stopPropagation(); goTo(p.no); } : undefined}>
                <NoBadge no={p.no} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 font-medium">{p.title}</span>
                    <b className="shrink-0 tabular-nums" style={{ color: "var(--dz-ai)" }}>
                      {p.amount}
                    </b>
                  </div>
                  {p.note ? <div className="text-[11px] text-muted-foreground">{p.note}</div> : null}
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
      {checks.length || impact ? (
        <div className="flex flex-col gap-1 text-xs">
          {checks.map((c) => (
            <span key={c.id} className="flex items-center gap-1 font-medium" style={{ color: c.ok === false ? "var(--dz-warn)" : "var(--dz-ok)" }}>
              {c.ok === false ? <TriangleAlert className="size-3.5" /> : <CircleCheck className="size-3.5" />}
              {c.label ? `${c.label}：` : ""}
              {c.text}
              {c.same ? " 不变" : ""}
            </span>
          ))}
          {impact && (impact.before || impact.after) ? (
            <span className="text-muted-foreground">
              {impact.before === impact.after && !impact.fixed.length && !impact.added.length
                ? `必须改的问题仍有 ${impact.after} 处（这张卡不涉及）`
                : `必须改的问题 ${impact.before} → ${impact.after}`}
              {impact.fixed.length ? <span className="text-status-done-foreground">，解决：{impact.fixed.slice(0, 2).map((x) => x.message).join("；")}</span> : null}
              {impact.added.length ? <span className="text-destructive">，新增：{impact.added.slice(0, 2).map((x) => x.message).join("；")}</span> : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {comment ? (
        <p className="flex items-start gap-1 text-[11px] text-muted-foreground">
          <MessageSquareText className="mt-px size-3 shrink-0" style={{ color: "var(--dz-comment)" }} />
          确认后，这次修改会附在批注 {circledNo(comment.no)} 下，由{comment.author}决定是否解决
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={disabled || decided || !!built?.invalid} onClick={decide(() => onApprove())}>
          <Check /> 确认修改
        </Button>
        <Button
          size="sm"
          variant={revising ? "secondary" : "outline"}
          disabled={disabled || decided}
          aria-pressed={revising}
          onClick={() => {
            if (revising) return setRevising(false);
            setRevising(true);
            onRevise();
          }}
        >
          <PencilLine /> {revising ? "取消改一下" : "改一下"}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled || decided} onClick={decide(() => onReject("用户不采纳这条建议"))}>
          不采纳
        </Button>
        {built && !built.invalid && built.items.length && !written && !repeated ? (
          <Button size="xs" variant="ghost" className="ml-auto" aria-pressed={previewing} onClick={() => setPreviewing((v) => !v)}>
            <Eye /> {previewing ? "收起预览" : "在图里预览"}
          </Button>
        ) : null}
      </div>
      {revising ? (
        <p className="text-[11px]" style={{ color: "var(--dz-ai)" }} role="status">
          正在改这条建议：请在下面的对话框说明怎么改，数字咨询师会重出修改卡。不改了就点“取消改一下”，仍可直接“确认修改”。
        </p>
      ) : null}
      <p className="text-[11px] text-muted-foreground">确认后写入草稿并保存，记入“修改”，可撤销。</p>
    </div>
  );
}

const circledNo = (n: number) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n));

function NoBadge({ no }: { no: number }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold text-white" style={{ background: "var(--dz-ai)" }}>
      {no}
    </span>
  );
}

export function ProposalRenderer(props: AIToolRendererProps) {
  const { toolId } = readProposal(props.part);
  if (toolId?.endsWith(`:${PROPOSE_TOOL}`))
    return <SuggestionCard {...props} />;
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      页面工具 {toolId ?? ""}
    </div>
  );
}

const RENDERERS: AIToolRendererMap = {
  executeFrontendTool: {
    component: ProposalRenderer,
    handlesApproval: true,
    standalone: true,
  },
};

/**
 * Typed messages only carry context explicitly attached to the composer, and that is
 * cleared after every send; keep the open artifact attached so the consultant always
 * reads the live draft (the user can still remove the chip for one message).
 */
function AttachPageContext() {
  const pageContext = useAIPageContextScope();
  const { workContext, addWorkContext } = useAIChatBase();
  const empty = workContext.length === 0;
  useEffect(() => {
    if (empty) pageContext.forEach(addWorkContext);
  }, [empty, pageContext, addWorkContext]);
  return null;
}

/** Receives askCoach() calls: fills the composer and sends once the draft is in place. */
function CoachBridge() {
  const { draft, setDraft, send, focusComposer, uploadFiles, attachments, uploadingAttachments } = useAIChatBase();
  const [pending, setPending] = useState<string | null>(null);
  const [waitingUploads, setWaitingUploads] = useState(false);
  useEffect(() => {
    const onSay = (event: Event) => {
      const { text, send: now, files = [] } = (event as CustomEvent<{ text: string; send: boolean; files?: File[] }>).detail;
      setDraft(text);
      // 图片附件先交给对话上传（模型直接识图），传完再发。
      if (files.length) {
        setWaitingUploads(true);
        void uploadFiles(files);
      }
      if (now) setPending(text);
      else focusComposer();
    };
    window.addEventListener(SAY, onSay);
    const later = takeLaterSay();
    if (later) {
      setDraft(later);
      focusComposer();
    }
    return () => window.removeEventListener(SAY, onSay);
  }, [setDraft, focusComposer, uploadFiles]);
  useEffect(() => {
    if (pending === null || draft !== pending) return;
    if (waitingUploads) {
      const ready = !uploadingAttachments && attachments.length > 0 && attachments.every((a) => a.status !== "uploading");
      if (!ready) return;
      setWaitingUploads(false);
      if (attachments.some((a) => a.status === "error")) {
        setPending(null);
        toast.error("图片没有传上去，请重试或换成文字版");
        return;
      }
    }
    setPending(null);
    void send();
  }, [pending, draft, send, waitingUploads, uploadingAttachments, attachments]);
  return null;
}

/** Cold start: three first sentences a newcomer can click (design 10 / usability #6). */
function StarterPrompts({ host, starters }: { host: RefObject<HTMLDivElement | null>; starters?: [string, string][] }) {
  const { messages } = useAIChatMessages();
  const { messagesLoading } = useAIChatBase();
  const session = useEditSession();
  // Sit in the empty message area, just above the composer (which keeps its own height).
  const [bottom, setBottom] = useState(140);
  useEffect(() => {
    const composer = host.current?.querySelector<HTMLElement>(".ai-chat-window > div > :last-child");
    if (!composer) return;
    const measure = () => setBottom(composer.offsetHeight + 12);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [host, messages.length]);
  if (messages.length || messagesLoading) return null;
  const cell = session?.focusAnchor ? session.nameOf(session.focusAnchor) : null;
  // Each table opens with its own point (验收意见 E D07): what it is, this step, and the book's gate.
  const def = session && isArtifactCode(session.code) ? getArtifactDef(session.code) : null;
  const prompts: [string, string][] = starters ?? [
    ["这张表还缺什么", "帮我看看这张表现在缺什么、哪里不符合书里的要求，按先后告诉我先补哪几格。"],
    [cell ? `「${cell.length > 10 ? `${cell.slice(0, 10)}…` : cell}」该怎么填` : "每一栏该填什么", cell ? `「${cell}」这一格应该填什么？请用大白话解释，再举一个同类企业的例子。` : "我不太懂这张表，请用大白话解释每一栏该填什么，各举一个例子。"],
    ["结合企业资料起草", "结合我们企业的资料，建议这张表怎么填；先给思路，我同意后再出修改卡。"],
  ];
  return (
    // 面板再矮也不顶出对话区：最多长到右上角菜单下面，放不下就在卡片里滚（字号「大」时曾盖住上面的使用指南）。
    <div
      className="absolute inset-x-3 z-10 flex flex-col gap-1.5 overflow-y-auto rounded-xl border bg-card/95 p-3 shadow-sm backdrop-blur"
      style={{ bottom, maxHeight: `calc(100% - ${bottom}px - 2.75rem)` }}
      aria-label="可以这样开始"
    >
      <span className="text-xs text-muted-foreground">
        {def ? (
          <>
            正在填<span className="font-semibold text-brand">《{def.plain}》</span>。
          </>
        ) : null}
        点一句开始，或直接在下面输入：
      </span>
      {prompts.map(([label, text]) => (
        <Button key={label} variant="outline" size="sm" className="justify-start whitespace-normal text-left" onClick={() => askCoach(text)}>
          {label}
        </Button>
      ))}
    </div>
  );
}

/** 新对话 / 历史对话 (the chat header row is hidden under the panel tabs). */
/** 资料进对话：上传的文件存进项目资料库（数字咨询师才能检索），并在输入框写好“请参考《…》”（不自动发送）。 */
const citeMaterials = (list: { id: number; title: string }[]) =>
  list.length && askCoach(`请参考资料${list.map((m) => `《${m.title}》（资料编号 ${m.id}）`).join("、")}，结合当前这张表，告诉我哪些内容能用上。`, false);

function useAttachMaterials() {
  const upload = useMaterialUpload();
  const file = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={file}
      type="file"
      multiple
      accept={MATERIAL_ACCEPT}
      className="hidden"
      aria-label="上传到资料库"
      onChange={async (e) => {
        const added = await upload(e.target.files);
        citeMaterials(added);
        if (file.current) file.current.value = "";
      }}
    />
  );
  return { input, open: () => file.current?.click() };
}

const PICK_ATTACHMENT = "dingze:pick-attachment";

/** 📎 in a filling page: pick a file, run the shared attach-and-extract flow (see attachments.tsx). */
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
      type="file"
      multiple
      accept={ATTACHMENT_ACCEPT}
      className="hidden"
      aria-label="上传附件填这张表"
      onChange={async (e) => {
        await run(e.target.files);
        if (file.current) file.current.value = "";
      }}
    />
  );
}

function ChatMenu({ onUpload }: { onUpload: (() => void) | null }) {
  const { startNewConversation, setConversationListOpen } = useAIChatBase();
  const { project } = useProjectContext();
  const materials = useMaterials(project);
  const cite = citeMaterials;
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 z-20" aria-label="对话菜单" />}>
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem onClick={() => startNewConversation()}>
          <MessageSquarePlus /> 新对话
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setConversationListOpen(true)}>
          <History /> 历史对话
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {onUpload ? (
          <DropdownMenuItem onClick={onUpload}>
            <Paperclip /> 上传到资料库…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FolderOpen /> 引用资料库里的资料
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 min-w-56 overflow-y-auto">
            {(materials.data ?? []).length ? (
              (materials.data ?? []).map((m) => (
                <DropdownMenuItem key={m.id} onClick={() => cite([m])}>
                  <span className="truncate">{m.title}</span>
                </DropdownMenuItem>
              ))
            ) : (
              <DropdownMenuItem disabled>还没有资料</DropdownMenuItem>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

/**
 * 面板顶部的角色指南（定稿方案五）：按角色一份、八条以内、可折叠；「下一步该怎么做」把角色和
 * 这张表的状态一起问数字咨询师。
 */
function RoleGuide({ role, code }: { role: PortalRole; code: string | null }) {
  const { overview } = useProjectContext();
  const [collapsed, setCollapsed] = usePersistentFlag(`dingze:coach-guide:${role}`);
  const open = collapsed !== true;
  const table = code && isArtifactCode(code) ? getArtifactDef(code).plain : null;
  const status = code ? overview.artifacts.find((a) => a.code === code)?.status : undefined;
  const ask = () =>
    askCoach(
      `我是${PORTAL_ROLE_LABELS[role]}${table ? `，正在看《${table}》，它现在是「${STATUS_LABELS[status ?? "not_started"]}」` : ""}。按我的角色和现在的状态，下一步该做什么？只说要做的事。`,
    );
  return (
    // 指南可以被压矮（自己滚动），把高度让给对话区；对话区的最小高度见 CoachPanel。
    <section aria-label="怎么用" className="min-h-8 shrink overflow-y-auto border-b bg-muted/30 px-3 py-1.5 text-xs">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setCollapsed(open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1 py-0.5 font-semibold transition-colors duration-(--duration-fast) hover:text-foreground">
          <ChevronDown className={cn("size-3.5 shrink-0 transition-transform duration-(--duration-normal) ease-(--ease-out)", !open && "-rotate-90")} />
          怎么用 · {PORTAL_ROLE_LABELS[role]}
        </button>
        <Button size="xs" variant="ghost" onClick={ask}>
          下一步该怎么做？
        </Button>
      </div>
      <SmoothCollapse open={open}>
        <ol className="mt-1 flex list-decimal flex-col gap-0.5 pl-5 leading-5 text-muted-foreground">
          {ROLE_GUIDES[role].map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </SmoothCollapse>
    </section>
  );
}

/** Right column of the workspace: the stage's digital consultant, scoped to this page. */
export function CoachPanel({
  stage,
  chatId,
  starters,
}: {
  stage: StageKey;
  chatId: string;
  /** 不在填写页时（如资料页）换成这一页的开场句：[按钮文字, 发出的话]。 */
  starters?: [string, string][];
}) {
  const ai = useAI();
  const controller = useAIChatController();
  const host = useRef<HTMLDivElement>(null);
  const attach = useAttachMaterials();
  const { project, overview } = useProjectContext();
  const session = useEditSession();
  // 资料库只有企业管理员和咨询师能传；在填表页，📎 变成“上传附件填这张表”（任何能填表的人都可以）。
  const library = canManageLibrary(overview.projectRole, overview.isConsultAdmin);
  const fill = !!session && !session.readOnly;
  const systemRoles = useSystemRoles().roles;
  const role = portalRoleIn(overview.projectRole, overview.isConsultAdmin, systemRoles);
  const employee = COACH_BY_STAGE[stage];
  const available = useMemo(
    () => ai.employees.some((e) => e.username === employee),
    [ai.employees, employee],
  );

  if (!available) {
    return (
      <Alert>
        <AlertTitle>数字咨询师暂不可用</AlertTitle>
        <AlertDescription>
          当前账号没有可用的数字咨询师，或大模型服务尚未配置。表格可以照常填写。
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <AIToolRendererProvider renderers={RENDERERS}>
      <AIChatProvider
        id={chatId}
        controller={controller}
        defaultEmployee={employee}
      >
        <AttachPageContext />
        <CoachBridge />
        <RoleGuide role={role} code={session?.code ?? null} />
        {/* Messages scroll; the composer stays at the bottom of the panel (design 10). */}
        <div
          ref={host}
          data-dingze-chat
          // 最小高度按 rem 留够“开场句卡片 + 输入框”，字号放大时一起变大，上面的指南让出地方。
          className="relative flex min-h-[min(25rem,calc(100%-2.5rem))] flex-1 flex-col"
          onKeyDownCapture={(e) => {
            if (e.key === "Enter" && !e.shiftKey && (e.target as HTMLElement).closest("textarea")) lastSendAt = Date.now();
          }}
          onClickCapture={(e) => {
            if ((e.target as HTMLElement).closest("button[type=submit], button[aria-label*='发送'], button[aria-label*='Send']")) lastSendAt = Date.now();
          }}
        >
          {library ? attach.input : null}
          {fill ? <AttachmentFillInput /> : null}
          <ChatMenu onUpload={library ? attach.open : null} />
          <AIChatWindow
            className="min-h-0 flex-1 bg-card"
            showConversationToggle
            showEmployeeSelector={false}
            showModelSelector={false}
            composerActions={
              fill
                ? [{ key: "fill", label: "上传附件填这张表（Word / PDF / Excel / 图片，抽取后给修改卡）", icon: <Paperclip />, onClick: () => window.dispatchEvent(new CustomEvent(PICK_ATTACHMENT)) }]
                : library
                  ? [{ key: "attach", label: "上传到资料库（供数字咨询师引用）", icon: <Paperclip />, onClick: attach.open }]
                  : []
            }
            disclaimer={fill ? "Enter 发送 · Shift+Enter 换行 · 📎 上传附件填表" : "Enter 发送 · Shift+Enter 换行"}
            placeholder="问数字咨询师，或说说你的想法…"
          />
          <StarterPrompts host={host} starters={starters} />
        </div>
        {/* 专家咨询只有这一个入口（产品走查拍板 2）：方法流程解决不了的关键分歧，找真人咨询师。 */}
        {canRequestExpert(overview.projectRole, overview.isConsultAdmin) ? (
          <Link to={`/projects/${project.id}/expert`} className="flex shrink-0 items-center gap-1.5 border-t px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
            <UserRound className="size-3.5" /> 找真人咨询师
          </Link>
        ) : null}
      </AIChatProvider>
    </AIToolRendererProvider>
  );
}
