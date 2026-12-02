import { resolveAppUrl } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import type { LifecycleDescription } from '@nocobase/lifecycle';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { LifecycleDiagram } from '#components/lifecycle-diagram';
import { ListFeedback } from '#components/list-feedback';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Input } from '#components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { formatTime } from '#lib/dingze/records';

import { SettingsModulePage } from '../settings-module-page.js';

interface ExecutionRow {
  id: string;
  workflowKey: string;
  workflowTitle: string;
  recordId: string;
  recordTitle: string;
  status: string;
  version: number;
  updatedAt: string | null;
}

interface ExecutionDetail {
  workflowKey: string;
  workflowTitle: string;
  exitStates: string[];
  recordId: string;
  status: string;
  lifecycleVersion: number;
  descriptionView: { description: LifecycleDescription };
  history: {
    id: string;
    transition: string;
    from: string | null;
    to: string;
    actorId: string;
    at: string | null;
    version: number;
  }[];
  effects: {
    id: string;
    effect: string;
    status: string;
    attempts: number;
    error: string | null;
  }[];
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

async function fetchApi<T>(url: string): Promise<T> {
  const resolved = resolveAppUrl(url);
  const fullUrl =
    typeof window !== 'undefined' && resolved.startsWith('/')
      ? `${window.location.origin}${resolved}`
      : resolved;
  const res = await fetch(fullUrl, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    meta?: { total?: number };
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `请求失败 (${res.status})`);
  }
  return json as unknown as T;
}

export default function WorkflowExecutionsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const workflow = params.get('workflow') ?? '';
  const appliedQuery = params.get('q') ?? '';
  const [draftQuery, setDraftQuery] = useState(appliedQuery);
  const [selected, setSelected] = useState<{
    workflowKey: string;
    recordId: string;
  } | null>(null);

  const list = useQuery({
    queryKey: ['dingze', 'workflows', 'executions', workflow, appliedQuery],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (workflow) qs.set('workflow', workflow);
      if (appliedQuery) qs.set('q', appliedQuery);
      qs.set('pageSize', '50');
      return fetchApi<{ data: ExecutionRow[]; meta: { total: number } }>(
        `/api/workflows/executions?${qs.toString()}`,
      );
    },
  });

  const detail = useQuery({
    queryKey: [
      'dingze',
      'workflows',
      'execution',
      selected?.workflowKey,
      selected?.recordId,
    ],
    queryFn: () =>
      fetchApi<{ data: ExecutionDetail }>(
        `/api/workflows/executions/${selected!.workflowKey}/${selected!.recordId}`,
      ),
    enabled: Boolean(selected),
  });

  const rows = list.data?.data ?? [];

  return (
    <SettingsModulePage>
      <div className='flex flex-col gap-5'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='flex gap-1.5'>
            {[
              ['', t('dingze.workflows.allWorkflows')],
              ['dingzeArtifacts', '定责成果流程'],
              ['dingzeExpertRequests', '专家咨询流程'],
            ].map(([key, label]) => (
              <Button
                key={key}
                size='sm'
                variant={workflow === key ? 'default' : 'outline'}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  if (key) next.set('workflow', key);
                  else next.delete('workflow');
                  setParams(next, { replace: true });
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          <form
            className='ml-auto flex items-center gap-2'
            onSubmit={(e) => {
              e.preventDefault();
              const next = new URLSearchParams(params);
              if (draftQuery.trim()) next.set('q', draftQuery.trim());
              else next.delete('q');
              setParams(next, { replace: true });
            }}
          >
            <Input
              className='h-8 w-56'
              placeholder={t('dingze.workflows.searchPlaceholder')}
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void list.refetch()}
            >
              <RefreshCw className='size-3.5' />
            </Button>
          </form>
        </div>

        {list.isError ? (
          <ListFeedback state='failed' />
        ) : list.isLoading ? (
          <ListFeedback state='loading' />
        ) : rows.length === 0 ? (
          <ListFeedback
            state='empty'
            empty={t('settings.workflows.emptyExecutions')}
          />
        ) : (
          <div className='overflow-hidden rounded-xl border bg-card'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('dingze.workflows.colWorkflow')}</TableHead>
                  <TableHead>{t('dingze.workflows.colRecord')}</TableHead>
                  <TableHead>{t('dingze.workflows.colStatus')}</TableHead>
                  <TableHead>{t('dingze.workflows.colUpdated')}</TableHead>
                  <TableHead className='text-right'>
                    {t('dingze.workflows.colInspect')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className='font-medium'>
                      {row.workflowTitle}
                    </TableCell>
                    <TableCell>{row.recordTitle}</TableCell>
                    <TableCell>
                      <Badge variant='secondary'>
                        {STATE_LABELS[row.status] ?? row.status}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-xs text-muted-foreground'>
                      {row.updatedAt ? formatTime(row.updatedAt) : '—'}
                    </TableCell>
                    <TableCell className='text-right'>
                      <Button
                        size='xs'
                        variant='outline'
                        onClick={() =>
                          setSelected({
                            workflowKey: row.workflowKey,
                            recordId: row.recordId,
                          })
                        }
                      >
                        {t('dingze.workflows.inspectHistory')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {selected && detail.data?.data ? (
          <div className='grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]'>
            <Card>
              <CardHeader className='flex flex-row items-center justify-between'>
                <CardTitle>
                  {detail.data.data.workflowTitle} · #
                  {detail.data.data.recordId}
                </CardTitle>
                <Badge>
                  {STATE_LABELS[detail.data.data.status] ??
                    detail.data.data.status}
                </Badge>
              </CardHeader>
              <CardContent>
                <div className='h-[420px] w-full overflow-hidden rounded-lg border bg-muted/20'>
                  <LifecycleDiagram
                    description={detail.data.data.descriptionView.description}
                    ariaLabel={detail.data.data.workflowTitle}
                    presentation='process'
                    currentState={detail.data.data.status}
                    exitStates={detail.data.data.exitStates}
                    stateLabel={(s) => STATE_LABELS[s.name] ?? s.name}
                    transitionLabel={(tr) =>
                      TRANSITION_LABELS[tr.name] ?? tr.title ?? tr.name
                    }
                  />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('dingze.workflows.transitionHistory')}</CardTitle>
              </CardHeader>
              <CardContent>
                {detail.data.data.history.length === 0 ? (
                  <p className='text-xs text-muted-foreground'>
                    {t('dingze.workflows.noTransitions')}
                  </p>
                ) : (
                  <ol className='flex flex-col gap-2 text-xs'>
                    {detail.data.data.history.map((h) => (
                      <li key={h.id} className='rounded-lg border p-2.5'>
                        <div className='flex items-center justify-between font-medium'>
                          <span>
                            {TRANSITION_LABELS[h.transition] ?? h.transition}
                          </span>
                          <span className='text-muted-foreground'>
                            v{h.version}
                          </span>
                        </div>
                        <div className='mt-0.5 text-muted-foreground'>
                          {h.from ? (STATE_LABELS[h.from] ?? h.from) : '初始'} →{' '}
                          {STATE_LABELS[h.to] ?? h.to}
                        </div>
                        {h.at ? (
                          <div className='mt-0.5 text-[11px] text-muted-foreground'>
                            {formatTime(h.at)}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </SettingsModulePage>
  );
}
