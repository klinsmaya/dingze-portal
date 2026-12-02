import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ProfileItem } from '@dingze/shared';

import type { ProjectSummary } from './api.js';
import { dingzeGet, dingzePost, dingzeUpload, dingzeUrl } from './http.js';

export type MaterialSummary = {
  id: number;
  title: string;
  kind: 'file' | 'note' | 'attachment';
  artifactCode?: string | null;
  inLibrary?: boolean;
  shared?: boolean;
  fromProject?: string | null;
  fileName: string;
  size: number;
  chars: number;
  hasFile: boolean;
  at: string;
  by: string;
  byId: string;
};
export type MaterialDetail = {
  id: number;
  title: string;
  fileName: string;
  hasFile: boolean;
  chars: number;
  offset: number;
  text: string;
};
export type ProfileRecord = {
  items: ProfileItem[];
  rev: number;
  updatedAt: string | null;
  updatedBy: string;
};

const keys = {
  materials: (projectId: number) => ['dingze', 'materials', projectId] as const,
  attachments: (projectId: number, code = '') =>
    ['dingze', 'attachments', projectId, code] as const,
  material: (projectId: number, id: number) =>
    ['dingze', 'material', projectId, id] as const,
  profile: (projectId: number) => ['dingze', 'profile', projectId] as const,
};

export async function uploadOriginal(file: File): Promise<{ id: string }> {
  const form = new FormData();
  form.append('file', file, file.name);
  return dingzeUpload<{ id: string }>('uploadMaterialFile', form);
}

export async function downloadOriginal(
  project: ProjectSummary,
  material: { id: number; fileName: string; title: string },
) {
  const url = dingzeUrl('downloadMaterial', {
    projectId: project.id,
    id: material.id,
  });
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { message?: string };
      errors?: { message?: string }[];
    } | null;
    throw new Error(
      payload?.error?.message ??
        payload?.errors?.[0]?.message ??
        `下载失败（${response.status}）`,
    );
  }
  const blob = await response.blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = material.fileName || material.title;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export const readMaterial = (project: ProjectSummary, id: number, offset = 0) =>
  dingzeGet<MaterialDetail>('getMaterial', {
    projectId: project.id,
    id,
    offset,
  });

export function useMaterials(project: ProjectSummary) {
  return useQuery({
    queryKey: keys.materials(project.id),
    queryFn: () =>
      dingzeGet<MaterialSummary[]>('listMaterials', { projectId: project.id }),
  });
}

export function useMaterial(project: ProjectSummary, id: number | null) {
  return useQuery({
    queryKey: keys.material(project.id, id ?? 0),
    queryFn: () => readMaterial(project, id!),
    enabled: Boolean(id),
  });
}

export function useAttachments(project: ProjectSummary, code?: string) {
  return useQuery({
    queryKey: keys.attachments(project.id, code ?? ''),
    queryFn: () =>
      dingzeGet<MaterialSummary[]>('listAttachments', {
        projectId: project.id,
        ...(code ? { code } : {}),
      }),
  });
}

export function useAddMaterial(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: {
      title: string;
      kind: 'file' | 'note' | 'attachment';
      artifactCode?: string;
      fileName?: string;
      size?: number;
      text: string;
      fileId?: string;
      shared?: boolean;
    }) =>
      dingzePost<{ id: number; truncated: boolean; searchable: boolean }>(
        'addMaterial',
        { projectId: project.id, ...values },
      ),
    onSuccess: (_, values) => {
      void client.invalidateQueries({ queryKey: keys.materials(project.id) });
      if (values.artifactCode) {
        void client.invalidateQueries({
          queryKey: keys.attachments(project.id, values.artifactCode),
        });
      }
    },
  });
}

export function useDeleteMaterial(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      dingzePost('deleteMaterial', { projectId: project.id, id }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.materials(project.id) });
      void client.invalidateQueries({
        queryKey: ['dingze', 'attachments', project.id],
      });
    },
  });
}

export function useSetMaterialShared(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: number; shared: boolean }) =>
      dingzePost<MaterialSummary>('setMaterialShared', {
        projectId: project.id,
        ...input,
      }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ['dingze', 'materials'] }),
  });
}

export function useSetMaterialLibrary(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: number; inLibrary: boolean }) =>
      dingzePost<MaterialSummary>('setMaterialLibrary', {
        projectId: project.id,
        ...input,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.materials(project.id) });
      void client.invalidateQueries({
        queryKey: ['dingze', 'attachments', project.id],
      });
    },
  });
}

export function useProfile(project: ProjectSummary) {
  return useQuery({
    queryKey: keys.profile(project.id),
    queryFn: () =>
      dingzeGet<ProfileRecord>('getProfile', { projectId: project.id }),
  });
}

export function useSaveProfile(project: ProjectSummary) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: { items: ProfileItem[]; baseRev: number }) =>
      dingzePost<{ rev: number; items: ProfileItem[] }>('saveProfile', {
        projectId: project.id,
        ...values,
      }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: keys.profile(project.id) }),
  });
}
