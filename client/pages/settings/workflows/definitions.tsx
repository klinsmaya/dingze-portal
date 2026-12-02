import { resolveAppUrl } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import type { LifecycleDescription } from '@nocobase/lifecycle';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Save } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';

import { LifecycleDiagram } from '#components/lifecycle-diagram';
import { ListFeedback } from '#components/list-feedback';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Label } from '#components/ui/label';
import { Switch } from '#components/ui/switch';
import { errorMessage } from '#lib/dingze/errors';

import { SettingsModulePage } from '../settings-module-page.js';

interface WorkflowDefSummary {
  key: string;
  name: string;
  version: number;
  title: string;
  description: string;
  category: string;
  stateCount: number;
  transitionCount: number;
  executionCount: number;
  lastExecutionAt: string | null;
  exitStates: string[];
}

interface WorkflowParameterField {
  key: string;
  label: string;
  description: string;
  type: 'boolean';
}

interface WorkflowDefDetail extends WorkflowDefSummary {
  descriptionView: { description: LifecycleDescription };
  parameters: Record<string, boolean>;
  revision: number;
  updatedAt: string | null;
  canManage: boolean;
  parameterFields: WorkflowParameterField[];
}

const STATE_LABELS: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  step_done: '本步完成',
  in_review: '待复核',
  pending_confirm: '待确认',
  locked: '已定版',
  submitted: '已提交',
  accepted: '已受理',
  scheduled: '已预约',
  answered: '已答复',
  closed: '已关闭',
  cancelled: '已撤回',
};

const TRANSITION_LABELS: Record<string, string> = {
  startEdit: '开始填写',
  stepDone: '本步完成',
  submitReview: '提交复核',
  selfReview: '自查复核',
  approve: '复核通过',
  returnToEdit: '退回修改',
  confirm: '确认定版',
  reopen: '解锁重开',
  forceLock: '强制定版',
  forceReturn: '强制退回',
  assign: '指派专家',
  schedule: '预约沟通',
  answer: '给出意见',
  close: '确认关闭',
  cancel: '撤回申请',
};

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resolved = resolveAppUrl(url);
  const fullUrl =
    typeof window !== 'undefined' && resolved.startsWith('/')
      ? `${window.location.origin}${resolved}`
      : resolved;
  const res = await fetch(fullUrl, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...init,
  });
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `请求失败 (${res.status})`);
  }
  return json!.data as T;
}

export default function WorkflowDefinitionsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selectedKey, setSelectedKey] = useState<string>('dingzeArtifacts');
  const [draftState, setDraftState] = useState<{
    token: string;
    values: Record<string, boolean>;
  } | null>(null);

  const defs = useQuery({
    queryKey: ['dingze', 'workflows', 'definitions'],
    queryFn: () =>
      fetchJson<WorkflowDefSummary[]>('/api/workflows/definitions'),
  });

  const detail = useQuery({
    queryKey: ['dingze', 'workflows', 'definition', selectedKey],
    queryFn: () =>
      fetchJson<WorkflowDefDetail>(`/api/workflows/definitions/${selectedKey}`),
    enabled: Boolean(selectedKey),
  });

  const serverToken = detail.data
    ? `${detail.data.key}:${detail.data.revision}`
    : '';
  const draftParams =
    draftState && draftState.token === serverToken
      ? draftState.values
      : (detail.data?.parameters ?? {});
  const setDraftParams = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>),
  ) => {
    setDraftState((prev) => {
      const base =
        prev && prev.token === serverToken
          ? prev.values
          : (detail.data?.parameters ?? {});
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { token: serverToken, values: next };
    });
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      fetchJson(`/api/workflows/definitions/${selectedKey}/parameters`, {
        method: 'PUT',
        body: JSON.stringify({
          parameters: draftParams,
          expectedRevision: detail.data?.revision ?? 0,
        }),
      }),
    onSuccess: () => {
      toast.success(t('dingze.workflows.parametersSaved'));
      void queryClient.invalidateQueries({
        queryKey: ['dingze', 'workflows', 'definition', selectedKey],
      });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const dirty =
    detail.data &&
    JSON.stringify(draftParams) !== JSON.stringify(detail.data.parameters);

  return (
    <SettingsModulePage>
      <div className='flex flex-col gap-6'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap gap-2'>
            {(defs.data ?? []).map((item) => (
              <Button
                key={item.key}
                variant={selectedKey === item.key ? 'default' : 'outline'}
                size='sm'
                onClick={() => setSelectedKey(item.key)}
              >
                {item.title}
                <Badge variant='secondary' className='ml-1.5'>
                  {item.executionCount}
                </Badge>
              </Button>
            ))}
          </div>
          <div className='flex items-center gap-2'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => {
                void defs.refetch();
                void detail.refetch();
              }}
            >
              <RefreshCw className='size-3.5' /> {t('dingze.workflows.refresh')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              nativeButton={false}
              render={
                <Link
                  to={`/settings/workflows/executions?workflow=${selectedKey}`}
                />
              }
            >
              {t('dingze.workflows.viewExecutions')}
            </Button>
          </div>
        </div>

        {defs.isError ? (
          <ListFeedback state='failed' />
        ) : detail.isLoading ? (
          <ListFeedback state='loading' />
        ) : detail.data ? (
          <div className='grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]'>
            <Card className='min-w-0'>
              <CardHeader>
                <div className='flex flex-wrap items-center gap-2'>
                  <CardTitle>{detail.data.title}</CardTitle>
                  <Badge variant='outline'>{detail.data.category}</Badge>
                  <Badge variant='secondary'>v{detail.data.version}</Badge>
                </div>
                <CardDescription>{detail.data.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className='h-[520px] w-full overflow-hidden rounded-lg border bg-muted/20'>
                  <LifecycleDiagram
                    description={detail.data.descriptionView.description}
                    ariaLabel={detail.data.title}
                    presentation='process'
                    exitStates={detail.data.exitStates}
                    stateLabel={(s) => STATE_LABELS[s.name] ?? s.name}
                    transitionLabel={(tr) =>
                      TRANSITION_LABELS[tr.name] ?? tr.title ?? tr.name
                    }
                    stateKind={(state) => {
                      if (
                        detail.data.descriptionView.description.initialStates.includes(
                          state.name,
                        )
                      ) {
                        return 'start';
                      }
                      if (state.name === 'cancelled') return 'negative';
                      if (state.final || state.name === 'locked') {
                        return 'success';
                      }
                      if (
                        state.name === 'in_review' ||
                        state.name === 'pending_confirm'
                      ) {
                        return 'approval';
                      }
                      return 'work';
                    }}
                  />
                </div>
              </CardContent>
            </Card>

            <Card className='min-w-0'>
              <CardHeader>
                <CardTitle>{t('dingze.workflows.parameterSettings')}</CardTitle>
                <CardDescription>
                  {t('dingze.workflows.parameterHint')}
                </CardDescription>
              </CardHeader>
              <CardContent className='flex flex-col gap-4'>
                {detail.data.parameterFields.map((field) => (
                  <div
                    key={field.key}
                    className='flex items-start justify-between gap-3 rounded-lg border p-3'
                  >
                    <div className='flex flex-col gap-1'>
                      <Label
                        htmlFor={`wf-param-${field.key}`}
                        className='text-sm font-medium'
                      >
                        {field.label}
                      </Label>
                      <p className='text-xs text-muted-foreground'>
                        {field.description}
                      </p>
                    </div>
                    <Switch
                      id={`wf-param-${field.key}`}
                      checked={Boolean(draftParams[field.key])}
                      disabled={!detail.data.canManage}
                      onCheckedChange={(checked) =>
                        setDraftParams((prev) => ({
                          ...prev,
                          [field.key]: Boolean(checked),
                        }))
                      }
                    />
                  </div>
                ))}
                {detail.data.canManage ? (
                  <Button
                    disabled={!dirty || saveMutation.isPending}
                    onClick={() => saveMutation.mutate()}
                  >
                    <Save className='size-4' />
                    {saveMutation.isPending
                      ? t('dingze.workflows.saving')
                      : t('dingze.workflows.saveParameters')}
                  </Button>
                ) : (
                  <p className='text-xs text-muted-foreground'>
                    {t('dingze.workflows.readOnlyParameters')}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </SettingsModulePage>
  );
}
