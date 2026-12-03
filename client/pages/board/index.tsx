import { ArrowRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';

import {
  BOARD_BUCKETS,
  type BoardBucket,
  STAGES,
  type StageKey,
  boardBucket,
  getArtifactDef,
  stageGateCodes,
  waitingDays,
} from '@dingze/shared';

import { PageContainer } from '#components/page-container';
import { EmptyState } from '#components/dingze/empty-state';
import { ErrorAlert } from '#components/dingze/motion';
import { StatusBadge } from '#components/dingze/status-badge';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import { Progress } from '#components/ui/progress';
import { Skeleton } from '#components/ui/skeleton';
import { FilterGroup, FilterItem } from '#components/dingze/filter-group';
import { cn } from '#lib/utils';
import type { BoardArtifact, BoardProject } from '#lib/dingze/api';
import { errorMessage } from '#lib/dingze/errors';
import { workspacePath } from '#lib/dingze/progress';
import { useConsultantBoard } from '#lib/dingze/queries';

type Item = {
  project: BoardProject;
  artifact: BoardArtifact;
  bucket: BoardBucket;
  stage: StageKey;
  name: string;
};

export default function ConsultantBoardPage() {
  const board = useConsultantBoard();
  const [bucket, setBucket] = useState<BoardBucket | null>(null);
  const [enterpriseId, setEnterpriseId] = useState<number | null>(null);
  const [stage, setStage] = useState<StageKey | 'all'>('all');

  const projects = useMemo(() => board.data?.projects ?? [], [board.data]);
  const enterprises = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of projects)
      if (p.enterprise) map.set(p.enterprise.id, p.enterprise.shortName);
    return [...map.entries()];
  }, [projects]);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const project of projects) {
      if (enterpriseId && project.enterprise?.id !== enterpriseId) continue;
      for (const artifact of project.artifacts) {
        const b = boardBucket(artifact.status, artifact.stale);
        const def = getArtifactDef(artifact.code);
        if (!b || !def) continue;
        if (stage !== 'all' && def.stage !== stage) continue;
        out.push({
          project,
          artifact,
          bucket: b,
          stage: def.stage,
          name: def.name,
        });
      }
    }
    // Longest-waiting first inside each bucket.
    return out.sort((a, b) =>
      (a.artifact.updatedAt ?? '').localeCompare(b.artifact.updatedAt ?? ''),
    );
  }, [projects, enterpriseId, stage]);

  const counts = useMemo(() => {
    const map = new Map<BoardBucket, number>();
    for (const item of items)
      map.set(item.bucket, (map.get(item.bucket) ?? 0) + 1);
    return map;
  }, [items]);

  const visibleBuckets = BOARD_BUCKETS.filter((b) =>
    bucket ? b.key === bucket : (counts.get(b.key) ?? 0) > 0,
  );

  return (
    <PageContainer>
      <div className='flex flex-col gap-6'>
        <h1 className='font-heading text-2xl font-bold text-brand'>
          咨询师工作台
        </h1>

        {board.error ? (
          <ErrorAlert
            title='工作台加载失败'
            description={errorMessage(board.error)}
            retrying={board.isFetching}
            onRetry={() => void board.refetch()}
          />
        ) : board.isLoading ? (
          <Skeleton className='h-64 rounded-xl' />
        ) : projects.length === 0 ? (
          <EmptyState className='bg-card' text='还没有负责的项目。' />
        ) : (
          <>
            <div className='grid grid-cols-2 gap-3 md:grid-cols-5'>
              {BOARD_BUCKETS.map((b) => {
                const active = bucket === b.key;
                return (
                  <button
                    key={b.key}
                    type='button'
                    aria-pressed={active}
                    onClick={() => setBucket(active ? null : b.key)}
                    className={cn(
                      'rounded-xl border bg-card p-4 text-left transition-[border-color,background-color,box-shadow,scale] duration-(--duration-fast) ease-(--ease-snappy) hover:border-primary active:scale-[0.985] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                      b.key === 'stale' &&
                        (counts.get('stale') ?? 0) > 0 &&
                        'border-destructive/40',
                      // 选中态要一眼看得出（测试反馈 8）：主色描边加一圈、浅主色底、数字变主色。
                      active &&
                        'border-primary bg-primary/10 ring-2 ring-primary',
                    )}
                  >
                    <div
                      className={cn(
                        'text-2xl font-bold tabular-nums',
                        active && 'text-primary',
                      )}
                    >
                      {counts.get(b.key) ?? 0}
                    </div>
                    <div className='text-sm font-medium'>{b.label}</div>
                  </button>
                );
              })}
            </div>

            <div className='flex flex-wrap items-center gap-3'>
              {enterprises.length > 1 ? (
                <NativeSelect
                  aria-label='按企业筛选'
                  value={enterpriseId ?? ''}
                  onChange={(e) =>
                    setEnterpriseId(
                      e.target.value ? Number(e.target.value) : null,
                    )
                  }
                >
                  <NativeSelectOption value=''>全部企业</NativeSelectOption>
                  {enterprises.map(([id, name]) => (
                    <NativeSelectOption key={id} value={id}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : null}
              <FilterGroup
                value={stage}
                onChange={setStage}
                aria-label='按阶段筛选'
              >
                <FilterItem value='all'>全部阶段</FilterItem>
                {STAGES.map((s) => (
                  <FilterItem key={s.key} value={s.key}>
                    {s.flow}
                  </FilterItem>
                ))}
              </FilterGroup>
              {bucket || enterpriseId || stage !== 'all' ? (
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => {
                    setBucket(null);
                    setEnterpriseId(null);
                    setStage('all');
                  }}
                >
                  重置筛选
                </Button>
              ) : null}
            </div>

            {visibleBuckets.length === 0 ? (
              <EmptyState
                className='bg-card'
                text='没有符合当前筛选条件的待处理成果。'
                action={
                  bucket || enterpriseId || stage !== 'all' ? (
                    <Button
                      variant='outline'
                      onClick={() => {
                        setBucket(null);
                        setEnterpriseId(null);
                        setStage('all');
                      }}
                    >
                      重置筛选
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              visibleBuckets.map((b) => {
                const rows = items.filter((i) => i.bucket === b.key);
                return (
                  <section key={b.key} className='flex flex-col gap-2'>
                    <h2 className='flex items-baseline gap-2 font-heading text-lg font-bold'>
                      {b.label}{' '}
                      <span className='text-sm font-normal text-muted-foreground'>
                        {rows.length}
                      </span>
                    </h2>
                    {rows.length === 0 ? (
                      <p className='rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground'>
                        暂无
                      </p>
                    ) : (
                      <ul className='overflow-hidden rounded-xl border bg-card'>
                        {rows.map((item) => (
                          <BoardRow
                            key={`${item.project.id}-${item.artifact.code}`}
                            item={item}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })
            )}

            <section className='flex flex-col gap-3'>
              <h2 className='font-heading text-lg font-bold'>项目进度</h2>
              <div className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
                {projects
                  .filter(
                    (p) => !enterpriseId || p.enterprise?.id === enterpriseId,
                  )
                  .map((project) => (
                    <ProjectProgressCard key={project.id} project={project} />
                  ))}
              </div>
            </section>
          </>
        )}
      </div>
    </PageContainer>
  );
}

function BoardRow({ item }: { item: Item }) {
  const { project, artifact } = item;
  const days = waitingDays(artifact.updatedAt);
  return (
    <li className='flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0'>
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='font-medium' title={artifact.code}>
            《{item.name}》
          </span>
          <StatusBadge status={artifact.status} stale={artifact.stale} />
        </div>
        <div className='mt-0.5 text-xs text-muted-foreground'>
          {project.enterprise?.shortName ?? '—'} · {project.name}
          {artifact.stale && artifact.staleReason
            ? ` · ${artifact.staleReason}`
            : ''}
        </div>
      </div>
      {days !== null ? (
        <Badge
          variant={days >= 3 ? 'destructive' : 'outline'}
          className='tabular-nums'
        >
          {days === 0 ? '今天' : `已等 ${days} 天`}
        </Badge>
      ) : null}
      <Button
        size='sm'
        variant='outline'
        nativeButton={false}
        render={<Link to={workspacePath(project.id, artifact.code)} />}
      >
        去处理 <ArrowRight />
      </Button>
    </li>
  );
}

function ProjectProgressCard({ project }: { project: BoardProject }) {
  const byCode = new Map(project.artifacts.map((a) => [a.code, a]));
  return (
    <Link
      to={`/projects/${project.id}/overview`}
      className='group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50'
    >
      <Card className='h-full transition-colors group-hover:border-primary'>
        <CardHeader>
          <CardDescription>
            {project.enterprise?.name ?? '—'}
            {project.enterprise?.status === 'suspended' ? ' · 已停用' : ''}
          </CardDescription>
          <CardTitle className='text-brand'>{project.name}</CardTitle>
        </CardHeader>
        <CardContent className='flex flex-col gap-3'>
          {STAGES.map((s) => {
            const gate = stageGateCodes(s.key);
            const locked = gate.filter(
              (code) => byCode.get(code)?.status === 'locked',
            ).length;
            return (
              <div key={s.key} className='flex flex-col gap-1'>
                <div className='flex justify-between text-xs'>
                  <span>{s.flow}</span>
                  <span className='text-muted-foreground tabular-nums'>
                    {locked}/{gate.length} 定版
                  </span>
                </div>
                <Progress
                  value={gate.length ? (locked / gate.length) * 100 : 0}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>
    </Link>
  );
}
