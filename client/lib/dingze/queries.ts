import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import type { LifecycleAction, SelfReviewAnswer } from '@dingze/shared';

import {
  type ProjectSummary,
  acknowledgeUpstream,
  dismissOrgNotice,
  getArtifactDetail,
  getConsultantBoard,
  getImportSources,
  getProjectOverview,
  getUpstreamChanges,
  importArtifacts,
  listMyProjects,
  recordDissent,
  saveArtifact,
  transitionArtifact,
} from './api.js';

export const dingzeKeys = {
  board: ['dingze', 'board'] as const,
  projects: ['dingze', 'projects'] as const,
  overview: (projectId: number) => ['dingze', 'overview', projectId] as const,
  artifact: (projectId: number, code: string) =>
    ['dingze', 'artifact', projectId, code] as const,
};

/** Direct single-request project list in NocoBase 3 (no extra spaces:my round-trip). */
export function useMyProjects() {
  return useQuery({
    queryKey: dingzeKeys.projects,
    queryFn: () => listMyProjects(),
    staleTime: 30_000,
  });
}

export function useProject(projectId: number) {
  const projects = useMyProjects();
  const project: ProjectSummary | undefined = projects.data?.find(
    (p) => p.id === projectId,
  );
  return { ...projects, project, notFound: !!projects.data && !project };
}

export function useProjectOverview(project: ProjectSummary | undefined) {
  return useQuery({
    queryKey: dingzeKeys.overview(project?.id ?? 0),
    queryFn: () => getProjectOverview(project!.id, project!.spaceName),
    enabled: !!project,
  });
}

export function useArtifactDetail(
  project: ProjectSummary | undefined,
  code: string | undefined,
) {
  return useQuery({
    queryKey: dingzeKeys.artifact(project?.id ?? 0, code ?? ''),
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
        ? client.invalidateQueries({
            queryKey: dingzeKeys.artifact(project.id, code),
          })
        : Promise.resolve(),
      client.invalidateQueries({ queryKey: ['dingze', 'history', project.id] }),
      client.invalidateQueries({
        queryKey: ['dingze', 'registry', project.id],
      }),
      client.invalidateQueries({
        queryKey: ['dingze', 'delivery', project.id],
      }),
      client.invalidateQueries({
        queryKey: ['dingze', 'plan-book-sources', project.id],
      }),
    ]);
  };
}

type SaveValues = {
  payload: unknown;
  baseRev: number;
  note?: string;
  fromProposalId?: number;
  aiSuggested?: boolean;
  changes?: unknown[];
};

export function useSaveArtifact(
  project: ProjectSummary | undefined,
  code: string,
  onSaved?: (result: { rev: number }, values: SaveValues) => void,
) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: async (values: SaveValues) => {
      const result = await saveArtifact(project!.spaceName, {
        projectId: project!.id,
        code,
        ...values,
      });
      onSaved?.(result, values);
      return result;
    },
    onSuccess: () => invalidate(code),
  });
}

export function useTransitionArtifact(
  project: ProjectSummary | undefined,
  code: string,
) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (values: {
      action: Exclude<LifecycleAction, 'save'>;
      reason?: string;
      answers?: SelfReviewAnswer[];
    }) =>
      transitionArtifact(project!.spaceName, {
        projectId: project!.id,
        code,
        ...values,
      }),
    onSuccess: () => invalidate(code),
  });
}

export function useDismissOrgNotice(
  project: ProjectSummary | undefined,
  code: string,
) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (note?: string) =>
      dismissOrgNotice(project!.spaceName, {
        projectId: project!.id,
        code,
        note,
      }),
    onSuccess: () => invalidate(code),
  });
}

export function useUpstreamChanges(
  project: ProjectSummary | undefined,
  code: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['dingze', 'upstream-changes', project?.id ?? 0, code],
    queryFn: () => getUpstreamChanges(project!.id, project!.spaceName, code),
    enabled: !!project && enabled,
  });
}

export function useAcknowledgeUpstream(
  project: ProjectSummary | undefined,
  code: string,
) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (note?: string) =>
      acknowledgeUpstream(project!.spaceName, {
        projectId: project!.id,
        code,
        note,
      }),
    onSuccess: () => invalidate(code),
  });
}

export function useRecordDissent(
  project: ProjectSummary | undefined,
  code: string,
) {
  const invalidate = useInvalidateProject(project);
  return useMutation({
    mutationFn: (content: string) =>
      recordDissent(project!.spaceName, {
        projectId: project!.id,
        code,
        content,
      }),
    onSuccess: () => invalidate(code),
  });
}

export function useConsultantBoard() {
  return useQuery({
    queryKey: dingzeKeys.board,
    queryFn: getConsultantBoard,
    refetchInterval: 60_000,
  });
}

export function useUpstreamPayloads(
  project: ProjectSummary | undefined,
  codes: string[],
) {
  const results = useQueries({
    queries: codes.map((code) => ({
      queryKey: dingzeKeys.artifact(project?.id ?? 0, code),
      queryFn: () => getArtifactDetail(project!.id, project!.spaceName, code),
      enabled: !!project,
    })),
  });
  const payloads = useMemo(() => {
    const out: Record<string, unknown> = {};
    codes.forEach((code, i) => {
      const artifact = results[i]?.data?.artifact;
      const payload =
        artifact?.currentVersion?.payload ?? artifact?.lockedVersion?.payload;
      if (payload) out[code] = payload;
    });
    return out;
  }, [codes, results]);
  return { payloads, isLoading: results.some((r) => r.isLoading) };
}

export function useImportSources(
  project: ProjectSummary | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['dingze', 'import-sources', project?.id ?? 0],
    queryFn: () => getImportSources(project!.id, project!.spaceName),
    enabled: !!project && enabled,
  });
}

export function useImportArtifacts(project: ProjectSummary | undefined) {
  const invalidate = useInvalidateProject(project);
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: { sourceProjectId: number; codes: string[] }) =>
      importArtifacts(project!.spaceName, {
        projectId: project!.id,
        ...values,
      }),
    onSuccess: () =>
      Promise.all([
        invalidate(),
        client.invalidateQueries({
          queryKey: ['dingze', 'artifact', project?.id ?? 0],
        }),
        client.invalidateQueries({
          queryKey: ['dingze', 'import-sources', project?.id ?? 0],
        }),
        client.invalidateQueries({ queryKey: ['dingze', 'projects'] }),
      ]),
  });
}
