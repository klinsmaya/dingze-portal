import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ProjectSummary } from './api.js';
import { dingzeGet, dingzePost } from './http.js';
import { dingzeKeys } from './queries.js';

export type CommentItem = {
  id: number;
  parentId: number | null;
  anchor: string | null;
  anchors?: string[];
  anchorLabel: string;
  content: string;
  mentions: string[];
  rev: number | null;
  resolved: boolean;
  resolvedAt: string | null;
  authorId: string;
  author: string;
  at: string;
};

export type CommentThread = CommentItem & { replies: CommentItem[] };

export type NewComment = {
  anchor?: string | null;
  anchors?: string[];
  anchorLabel?: string;
  content: string;
  parentId?: number;
  mentions?: string[];
};

const commentKey = (projectId: number, code: string) =>
  ['dingze', 'comments', projectId, code] as const;

export function useComments(project: ProjectSummary, code: string) {
  return useQuery({
    queryKey: commentKey(project.id, code),
    queryFn: () =>
      dingzeGet<CommentThread[]>('listComments', {
        projectId: project.id,
        code,
      }),
    refetchInterval: 60_000,
  });
}

function useInvalidate(project: ProjectSummary, code: string) {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: commentKey(project.id, code) }),
      client.invalidateQueries({ queryKey: dingzeKeys.overview(project.id) }),
    ]);
}

export function useAddComment(project: ProjectSummary, code: string) {
  const invalidate = useInvalidate(project, code);
  return useMutation({
    mutationFn: (values: NewComment) =>
      dingzePost<{ id: number }>('addComment', {
        projectId: project.id,
        code,
        ...values,
      }),
    onSuccess: invalidate,
  });
}

export function useResolveComment(project: ProjectSummary, code: string) {
  const invalidate = useInvalidate(project, code);
  return useMutation({
    mutationFn: (values: { id: number; resolved: boolean }) =>
      dingzePost('resolveComment', { projectId: project.id, ...values }),
    onSuccess: invalidate,
  });
}
