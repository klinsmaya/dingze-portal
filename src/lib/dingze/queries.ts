import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import type { LifecycleAction, SelfReviewAnswer } from "@dingze/shared";

import {
  type ProjectSummary,
  getArtifactDetail,
  getConsultantBoard,
  getMySpaces,
  getProjectOverview,
  listMyProjects,
  recordDissent,
  saveArtifact,
  acknowledgeUpstream,
  dismissOrgNotice,
  getUpstreamChanges,
  getImportSources,
  importArtifacts,
  transitionArtifact,
} from "./api";

export const dingzeKeys = {
  spaces: ["dingze", "spaces"] as const,
  board: ["dingze", "board"] as const,
  projects: ["dingze", "projects"] as const,
  overview: (projectId: number) => ["dingze", "overview", projectId] as const,
  artifact: (projectId: number, code: string) => ["dingze", "artifact", projectId, code] as const,
};

export function useMySpaces() {
  return useQuery({ queryKey: dingzeKeys.spaces, queryFn: getMySpaces, staleTime: 60_000 });
}

export function useMyProjects() {
  const spaces = useMySpaces();
  const projects = useQuery({
    queryKey: dingzeKeys.projects,
    queryFn: () => listMyProjects(spaces.data!),
    enabled: !!spaces.data,
    staleTime: 30_000,
  });
  return {
    ...projects,
    isLoading: spaces.isLoading || projects.isLoading,
    isFetching: spaces.isFetching || projects.isFetching,
    error: spaces.error ?? projects.error,
    refetch: () => (spaces.error || !spaces.data ? spaces.refetch() : projects.refetch()),
  };
}

/** Resolve a project (and therefore its space) from the user's project list. */
export function useProject(projectId: number) {
  const projects = useMyProjects();
  const project: ProjectSummary | undefined = projects.data?.find((p) => p.id === projectId);
  return { ...projects, project, notFound: !!projects.data && !project };
}

export function useProjectOverview(project: ProjectSummary | undefined) {
  return useQuery({
    queryKey: dingzeKeys.overview(project?.id ?? 0),
    queryFn: () => getProjectOverview(project!.id, project!.spaceName),
    enabled: !!project,
  });
}

export function useArtifactDetail(project: ProjectSummary | undefined, code: string | undefined) {
  return useQuery({
    queryKey: dingzeKeys.artifact(project?.id ?? 0, code ?? ""),
    queryFn: () => getArtifactDetail(project!.id, project!.spaceName, code!),
    enabled: !!project && !!code,
  });
}

function useInvalidateProject(project: ProjectSummary | undefined) {
  const client = useQueryClient();
  return (code?: string) => {
    if (!project) return Promise.resolve();
    return Promise.all([
      client.invalidateQueries({ queryKey: dingzeKeys.overview(project.id) }),
      client.invalidateQueries({ queryKey: dingzeKeys.board }),
      code
        ? client.invalidateQueries({ queryKey: dingzeKeys.artifact(project.id, code) })
        : Promise.resolve(),
      // 修改记录、成果清单、交付包和计划书来源都跟着版本走：保存或流转后立刻刷新 (验收 D06)。
      client.invalidateQueries({ queryKey: ["dingze", "history", project.id] }),
      client.invalidateQueries({ queryKey: ["dingze", "registry", project.id] }),
      client.invalidateQueries({ queryKey: ["dingze", "delivery", project.id] }),
      client.invalidateQueries({ queryKey: ["dingze", "plan-book-sources", project.id] }),
    ]);
  };
}

type SaveValues = { payload: unknown; baseRev: number; note?: string; fromProposalId?: number; aiSuggested?: boolean; changes?: unknown[] };

/**
 * `onSaved` runs the moment the server accepts the save, before the artifact is refetched: the page
 * must learn the new revision first, or the refetch would look like somebody else's change.
 */
export function useSaveArtifact(project: ProjectSummary | undefined, code: string, onSaved?: (result: { rev: number }, values: SaveValues) => void) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: async (values: SaveValues) => {
      const result = await saveArtifact(project!.spaceName, { projectId: project!.id, code, ...values });
      onSaved?.(result, values);
      return result;
    },
    onSuccess: () => invalidate(code),
  });
}

export function useTransitionArtifact(project: ProjectSummary | undefined, code: string) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (values: { action: Exclude<LifecycleAction, "save">; reason?: string; answers?: SelfReviewAnswer[] }) =>
      transitionArtifact(project!.spaceName, { projectId: project!.id, code, ...values }),
    onSuccess: () => invalidate(code),
  });
}

export function useDismissOrgNotice(project: ProjectSummary | undefined, code: string) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (note?: string) => dismissOrgNotice(project!.spaceName, { projectId: project!.id, code, note }),
    onSuccess: () => invalidate(code),
  });
}

export function useUpstreamChanges(project: ProjectSummary | undefined, code: string, enabled: boolean) {
  return useQuery({
    queryKey: ["dingze", "upstream-changes", project?.id ?? 0, code],
    queryFn: () => getUpstreamChanges(project!.id, project!.spaceName, code),
    enabled: !!project && enabled,
  });
}

export function useAcknowledgeUpstream(project: ProjectSummary | undefined, code: string) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (note?: string) => acknowledgeUpstream(project!.spaceName, { projectId: project!.id, code, note }),
    onSuccess: () => invalidate(code),
  });
}

export function useRecordDissent(project: ProjectSummary | undefined, code: string) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (content: string) => recordDissent(project!.spaceName, { projectId: project!.id, code, content }),
    onSuccess: () => invalidate(code),
  });
}

export function useConsultantBoard() {
  return useQuery({ queryKey: dingzeKeys.board, queryFn: getConsultantBoard, refetchInterval: 60_000 });
}

/**
 * Latest content of upstream artifacts, by code (their current version: downstream tables
 * are drafted while upstream may still be in review). Unstarted artifacts are omitted.
 */
export function useUpstreamPayloads(project: ProjectSummary | undefined, codes: string[]) {
  const results = useQueries({
    queries: codes.map((code) => ({
      queryKey: dingzeKeys.artifact(project?.id ?? 0, code),
      queryFn: () => getArtifactDetail(project!.id, project!.spaceName, code),
      enabled: !!project,
    })),
  });
  const stamp = results.map((r) => r.dataUpdatedAt).join(",");
  const payloads = useMemo(() => {
    const out: Record<string, unknown> = {};
    codes.forEach((code, i) => {
      const artifact = results[i]?.data?.artifact;
      const payload = artifact?.currentVersion?.payload ?? artifact?.lockedVersion?.payload;
      if (payload) out[code] = payload;
    });
    return out;
    // Recompute only when one of the upstream queries returns new data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, codes.join(",")]);
  return { payloads, isLoading: results.some((r) => r.isLoading) };
}

export function useImportSources(project: ProjectSummary | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["dingze", "import-sources", project?.id ?? 0],
    queryFn: () => getImportSources(project!.id, project!.spaceName),
    enabled: !!project && enabled,
  });
}

export function useImportArtifacts(project: ProjectSummary | undefined) {
  const invalidate = useInvalidateProject(project);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: { sourceProjectId: number; codes: string[] }) => importArtifacts(project!.spaceName, { projectId: project!.id, ...values }),
    onSuccess: () =>
      Promise.all([
        invalidate(),
        client.invalidateQueries({ queryKey: ["dingze", "artifact", project?.id ?? 0] }),
        client.invalidateQueries({ queryKey: ["dingze", "import-sources", project?.id ?? 0] }),
        client.invalidateQueries({ queryKey: ["dingze", "projects"] }),
      ]),
  });
}
