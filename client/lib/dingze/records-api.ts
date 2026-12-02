import type { ArtifactStatus, DiffKind } from '@dingze/shared';

import { dingzeGet, dingzePost } from './http.js';

export type RegistryRow = {
  code: string;
  status: ArtifactStatus;
  stale: boolean;
  currentRev: number;
  lockedRev: number | null;
  updatedAt: string | null;
  versions: {
    total: number;
    ai: number;
    enterprise: number;
    consultant: number;
  };
  lastEvent: { action: string; at: string; by: string } | null;
  aiDiff: {
    aiRev: number;
    lockedRev: number;
    added: number;
    removed: number;
    changed: number;
  } | null;
};

export async function getArtifactRegistry(
  projectId: number,
  _spaceName?: string,
) {
  return dingzeGet<RegistryRow[]>('artifactRegistry', { projectId });
}

export type ArtifactHistory = {
  versions: {
    rev: number;
    kind: string;
    note: string;
    at: string;
    by: string;
    changes: SavedCommand[];
  }[];
  events: {
    action: string;
    fromStatus: ArtifactStatus | null;
    toStatus: ArtifactStatus | null;
    rev: number | null;
    reason: string;
    at: string;
    by: string;
  }[];
};

export async function getArtifactHistory(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
) {
  return dingzeGet<ArtifactHistory>('artifactHistory', { projectId, code });
}

export type VersionDiff = {
  from: number;
  to: number;
  summary: { added: number; removed: number; changed: number };
  entries: { path: string; kind: DiffKind; before: string; after: string }[];
  truncated: boolean;
};

export type SavedCommand = {
  via: 'edit' | 'structure' | 'chat' | 'paste' | 'undo' | 'import';
  label: string;
  at: string;
  by: string;
  commentId: number | null;
  changes: {
    path: string;
    kind: DiffKind;
    before: string | null;
    after: string | null;
  }[];
};

export type VersionPayload = {
  rev: number;
  kind: string;
  at: string;
  by: string;
  payload: unknown;
};

export async function getVersionPayload(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
  rev: number,
) {
  return dingzeGet<VersionPayload>('versionPayload', { projectId, code, rev });
}

export async function getVersionDiff(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
  from: number,
  to: number,
) {
  return dingzeGet<VersionDiff>('versionDiff', { projectId, code, from, to });
}

export type DeliveryArtifact = {
  code: string;
  status: ArtifactStatus;
  rev: number;
  locked: boolean;
  stale?: boolean;
  staleReason?: string | null;
  payload: unknown;
};
export type ExportFormat = 'xlsx' | 'docx' | 'svg' | 'png';

export type ExportRecord = {
  id: number;
  code: string;
  rev: number;
  format: ExportFormat;
  fileName: string;
  draft: boolean;
  at: string;
  by: string;
};

export async function getDeliveryBundle(
  projectId: number,
  _spaceName?: string,
) {
  return dingzeGet<{
    artifacts: DeliveryArtifact[];
    exports: ExportRecord[];
  }>('deliveryBundle', { projectId });
}

export type PlanBookSources = {
  code: string;
  locked: boolean;
  rev: number;
  payload: unknown;
  recorded: boolean;
  stale: boolean;
  staleReason: string | null;
  sources: {
    code: string;
    specId: string;
    name: string;
    rev: number;
    basis: 'locked' | 'draft' | 'at_time';
    basisLabel: string;
  }[];
  payloads: Record<string, unknown>;
};

export async function getPlanBookSources(
  projectId: number,
  _spaceName: string | undefined,
  code: string,
) {
  return dingzeGet<PlanBookSources>('planBookSources', { projectId, code });
}

export type ExportInfo = {
  code: string;
  rev: number;
  format: ExportFormat;
  fileName: string;
  draft: boolean;
};

export async function recordExport(
  projectId: number,
  _spaceName: string | undefined,
  info: ExportInfo,
) {
  return dingzePost('recordExport', { projectId, ...info });
}

export type NotificationItem = {
  id: number;
  kind: string;
  code: string | null;
  title: string;
  content: string;
  link: string;
  projectId: number;
  projectName: string;
  createdAt: string;
  readAt: string | null;
};

export async function getMyNotifications(limit = 30) {
  return dingzeGet<{ unread: number; items: NotificationItem[] }>(
    'myNotifications',
    { limit },
  );
}

export async function markNotificationsRead(values: {
  ids?: number[];
  all?: boolean;
}) {
  return dingzePost<{ updated: number }>('markNotificationsRead', values);
}
