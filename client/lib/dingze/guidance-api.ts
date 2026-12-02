import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { GapCategory, GapStatus } from '@dingze/shared';

import type { ProjectSummary } from './api.js';
import { dingzeGet, dingzePost } from './http.js';

export type GuidanceGap = {
  id: number;
  projectId: number | null;
  project: { name: string; enterprise: string } | null;
  code: string;
  stage: string;
  category: GapCategory;
  description: string;
  expected: string;
  excerpt: string;
  pluginVersion: string;
  status: GapStatus;
  reviewNote: string;
  shippedVersion: string;
  author: string;
  reviewer: string;
  reviewedAt: string | null;
  at: string;
};

export type NewGuidanceGap = {
  category: GapCategory;
  description: string;
  expected?: string;
  excerpt?: string;
};

const gapsKey = ['dingze', 'ops', 'guidance-gaps'] as const;

export function useAddGuidanceGap(project: ProjectSummary, code: string) {
  return useMutation({
    mutationFn: (values: NewGuidanceGap) =>
      dingzePost<{ id: number }>('addGuidanceGap', {
        projectId: project.id,
        code,
        ...values,
      }),
  });
}

export function useGuidanceGaps() {
  return useQuery({
    queryKey: gapsKey,
    queryFn: () => dingzeGet<GuidanceGap[]>('listGuidanceGaps'),
  });
}

export function useReviewGuidanceGap() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: {
      id: number;
      status: GapStatus;
      reviewNote?: string;
      shippedVersion?: string;
    }) => dingzePost('reviewGuidanceGap', values),
    onSuccess: () => client.invalidateQueries({ queryKey: gapsKey }),
  });
}
