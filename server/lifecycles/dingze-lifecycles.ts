import {
  defineLifecycle,
  type Lifecycle,
  type LifecycleRecord,
} from '@nocobase/lifecycle';

export type DingzeArtifactState =
  | 'not_started'
  | 'in_progress'
  | 'step_done'
  | 'in_review'
  | 'pending_confirm'
  | 'locked';

export interface DingzeArtifactRecord extends LifecycleRecord {
  readonly status: DingzeArtifactState;
  readonly projectId: number;
  readonly code: string;
}

export interface DingzeArtifactParameters {
  readonly requireReturnReason: boolean;
  readonly autoFlagDownstreamStale: boolean;
  readonly requireSelfReviewChecklist: boolean;
  readonly allowForceActions: boolean;
}

export interface DingzeArtifactLifecycleTypes {
  record: DingzeArtifactRecord;
  state: DingzeArtifactState;
  parameters: DingzeArtifactParameters;
  services: Record<string, never>;
}

export const DEFAULT_ARTIFACT_PARAMETERS: DingzeArtifactParameters = {
  requireReturnReason: true,
  autoFlagDownstreamStale: true,
  requireSelfReviewChecklist: true,
  allowForceActions: true,
};

/**
 * Six-stage lifecycle for Dingze strategy-consulting artifacts:
 * `not_started → in_progress → step_done → in_review → pending_confirm → locked`,
 * plus self-service review (`step_done → pending_confirm`), return to edit,
 * unlock/reopen, and consulting-admin force lock / force return.
 */
export const dingzeArtifactsLifecycle: Lifecycle<DingzeArtifactLifecycleTypes> =
  defineLifecycle<DingzeArtifactLifecycleTypes>({
    name: 'dingzeArtifacts',
    key: 'dingzeArtifacts',
    collection: 'dz_artifacts',
    version: 1,
    definitionField: 'lifecycleDefinition',
    initial: 'not_started',
    states: [
      'not_started',
      'in_progress',
      'step_done',
      'in_review',
      'pending_confirm',
      'locked',
    ],
    parameters: DEFAULT_ARTIFACT_PARAMETERS,
    transitions: {
      startEdit: {
        title: '开始填写',
        from: 'not_started',
        to: 'in_progress',
      },
      stepDone: {
        title: '本步完成',
        from: 'in_progress',
        to: 'step_done',
      },
      submitReview: {
        title: '提交复核',
        from: 'step_done',
        to: 'in_review',
      },
      selfReview: {
        title: '自查复核',
        from: 'step_done',
        to: 'pending_confirm',
      },
      approve: {
        title: '复核通过',
        from: 'in_review',
        to: 'pending_confirm',
      },
      returnToEdit: {
        title: '退回修改',
        from: ['step_done', 'in_review', 'pending_confirm'],
        to: 'in_progress',
      },
      confirm: {
        title: '确认定版',
        from: 'pending_confirm',
        to: 'locked',
      },
      reopen: {
        title: '解锁重开',
        from: 'locked',
        to: 'in_progress',
      },
      forceLock: {
        title: '强制定版',
        from: ['in_progress', 'step_done', 'in_review', 'pending_confirm'],
        to: 'locked',
      },
      forceReturn: {
        title: '强制退回',
        from: ['step_done', 'in_review', 'pending_confirm', 'locked'],
        to: 'in_progress',
      },
    },
  });

export type DingzeExpertState =
  'submitted' | 'accepted' | 'scheduled' | 'answered' | 'closed' | 'cancelled';

export interface DingzeExpertRecord extends LifecycleRecord {
  readonly status: DingzeExpertState;
  readonly projectId: number;
  readonly title: string;
}

export interface DingzeExpertParameters {
  readonly requireCancelReason: boolean;
  readonly allowApplicantCancelAfterScheduled: boolean;
}

export interface DingzeExpertLifecycleTypes {
  record: DingzeExpertRecord;
  state: DingzeExpertState;
  parameters: DingzeExpertParameters;
  services: Record<string, never>;
}

export const DEFAULT_EXPERT_PARAMETERS: DingzeExpertParameters = {
  requireCancelReason: false,
  allowApplicantCancelAfterScheduled: true,
};

/**
 * Expert consultation request lifecycle:
 * `submitted → accepted → scheduled → answered → closed` (or `cancelled`).
 */
export const dingzeExpertRequestsLifecycle: Lifecycle<DingzeExpertLifecycleTypes> =
  defineLifecycle<DingzeExpertLifecycleTypes>({
    name: 'dingzeExpertRequests',
    key: 'dingzeExpertRequests',
    collection: 'dz_expert_requests',
    version: 1,
    definitionField: 'lifecycleDefinition',
    initial: 'submitted',
    states: [
      'submitted',
      'accepted',
      'scheduled',
      'answered',
      { name: 'closed', final: true },
      { name: 'cancelled', final: true },
    ],
    parameters: DEFAULT_EXPERT_PARAMETERS,
    transitions: {
      assign: {
        title: '指派专家',
        from: ['submitted', 'accepted'],
        to: 'accepted',
      },
      schedule: {
        title: '预约沟通',
        from: ['accepted', 'scheduled'],
        to: 'scheduled',
      },
      answer: {
        title: '给出意见',
        from: ['accepted', 'scheduled', 'answered'],
        to: 'answered',
      },
      close: {
        title: '确认关闭',
        from: 'answered',
        to: 'closed',
      },
      cancel: {
        title: '撤回申请',
        from: ['submitted', 'accepted', 'scheduled'],
        to: 'cancelled',
      },
    },
  });

export const DINGZE_LIFECYCLES = [
  dingzeArtifactsLifecycle,
  dingzeExpertRequestsLifecycle,
] as const;
