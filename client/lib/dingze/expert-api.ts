import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ExpertAction, ExpertStatus, ExpertTopic } from '@dingze/shared';

import type { ProjectSummary } from './api.js';
import { dingzeGet, dingzePost } from './http.js';

export type ExpertRequestSummary = {
  id: number;
  projectId: number;
  projectName: string;
  enterprise: string;
  topic: ExpertTopic;
  title: string;
  status: ExpertStatus;
  applicant: string;
  expert: string;
  scheduledAt: string | null;
  refs: string[];
  at: string;
};

export type ExpertRequestDetail = ExpertRequestSummary & {
  question: string;
  channel: string;
  minutes: string;
  opinion: string;
  answeredAt: string | null;
  closeNote: string;
  closedAt: string | null;
  expertId: string | null;
  citations: {
    code: string;
    versionId: number;
    rev: number;
    name: string;
    payload: unknown;
  }[];
  upstream: Record<string, unknown>;
  can: Record<ExpertAction, boolean>;
  candidates: { id: string; name: string }[];
};

export type NewExpertRequest = {
  topic: ExpertTopic;
  title: string;
  question: string;
  refs: string[];
};

const keys = {
  all: ['dingze', 'expert'] as const,
  list: (projectId?: number) =>
    ['dingze', 'expert', 'list', projectId ?? 0] as const,
  detail: (id: number) => ['dingze', 'expert', 'detail', id] as const,
};

export function useExpertRequests(projectId?: number) {
  return useQuery({
    queryKey: keys.list(projectId),
    queryFn: () =>
      dingzeGet<ExpertRequestSummary[]>(
        'listExpertRequests',
        projectId ? { projectId } : {},
      ),
  });
}

export function useExpertRequest(id: number) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: () =>
      dingzeGet<ExpertRequestDetail>('expertRequestDetail', { id }),
    enabled: id > 0,
  });
}

export function useCreateExpertRequest(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: NewExpertRequest) =>
      dingzePost<{ id: number }>('createExpertRequest', {
        projectId: project.id,
        ...values,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useExpertAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: {
      id: number;
      action: ExpertAction;
      expertId?: string;
      scheduledAt?: string;
      channel?: string;
      minutes?: string;
      opinion?: string;
      closeNote?: string;
    }) => dingzePost<{ id: number }>('actOnExpertRequest', values),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.all }),
  });
}
