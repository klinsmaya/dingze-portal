import { useTranslation } from '@nocobase/i18n/client';
import {
  Activity,
  ArrowRight,
  Building2,
  ClipboardList,
  Eye,
  FolderKanban,
  LifeBuoy,
  MessagesSquare,
  Settings,
  Sparkles,
  Tent,
  UsersRound,
} from 'lucide-react';
import { type ReactElement } from 'react';
import { Link } from 'react-router';

import { STAGES } from '@dingze/shared';
import { PageContainer } from '#components/page-container';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { useCurrentUser } from '#lib/dingze/account-api';
import {
  PORTAL_ROLE_LABELS,
  portalRoleFromSystem,
} from '#lib/dingze/portal-role';
import { useMyProjects } from '#lib/dingze/queries';
import { useSystemRoles } from '#lib/dingze/system-roles';

const FLOW_STEPS = [
  {
    no: '1',
    title: '上传资料',
    desc: '企业简介、组织架构与上年经营复盘，确认企业画像与部门职责',
  },
  {
    no: '2',
    title: '战略解码',
    desc: '定战略责：战略一页纸、战略地图、策略逻辑与 3—5 年 KPI',
  },
  {
    no: '3',
    title: '目标分解',
    desc: '定目标责：公司目标路径、年度解码图、RACI、部门承接与计分卡',
  },
  {
    no: '4',
    title: '计划制定',
    desc: '定行动责：项目任务书、推进计划、资源清单与年度经营计划书',
  },
] as const;

const ROLE_QUICK_ACTIONS = {
  consultant: [
    {
      to: '/board',
      icon: ClipboardList,
      title: '咨询师工作台',
      description: '查看待复核、待确认与上游已变更的成果，按等待时长优先处理。',
    },
    {
      to: '/projects?all=1',
      icon: FolderKanban,
      title: '全部项目',
      description: '进入获分派的企业咨询项目，审阅资料、加批注并推进复核。',
    },
    {
      to: '/expert',
      icon: MessagesSquare,
      title: '专家咨询',
      description: '查看并受理企业提交的战略取舍与资源分配咨询请求。',
    },
    {
      to: '/sample',
      icon: Eye,
      title: '示例项目（瀚川燃气）',
      description: '随时对照标准案例的 17 张示范表，与客户对齐填写口径。',
    },
  ],
  lead: [
    {
      to: '/projects',
      icon: FolderKanban,
      title: '进入我的项目',
      description: '推进本企业战略解码、目标分解与年度经营计划书定版。',
    },
    {
      to: '/enterprise/members',
      icon: UsersRound,
      title: '成员与邀请管理',
      description: '开通企业成员账号、生成邀请码并维护部门归属。',
    },
    {
      to: '/sample',
      icon: Eye,
      title: '先看示范样例',
      description: '浏览瀚川燃气完整 17 张填好的示范表，快速看懂每一步怎么填。',
    },
    {
      to: '/help',
      icon: LifeBuoy,
      title: '企业负责人指南',
      description: '查看从资料准备、提交复核到确认定版的全流程操作说明。',
    },
  ],
  employee: [
    {
      to: '/projects',
      icon: FolderKanban,
      title: '进入我的项目',
      description: '打开当前负责填写的表格，随时保存草稿或 @ 同事批注讨论。',
    },
    {
      to: '/sample',
      icon: Eye,
      title: '先看示范样例',
      description: '参考瀚川燃气完整示范表，直接了解每栏应填什么内容。',
    },
    {
      to: '/help',
      icon: LifeBuoy,
      title: '操作指南',
      description: '查看填表、上传附件、批注讨论与按退回原因修改的说明。',
    },
  ],
} as const;

export default function HomePage(): ReactElement {
  const { t } = useTranslation();
  const me = useCurrentUser();
  const { roles } = useSystemRoles();
  const portalRole = portalRoleFromSystem(roles);
  const isOpsOrAdmin =
    roles.includes('root') ||
    roles.includes('dz_consult_admin') ||
    roles.includes('dz_ops');
  const projects = useMyProjects();
  const activeProjects = (projects.data ?? []).filter(
    (p) => p.status !== 'archived',
  );

  const primaryCta = isOpsOrAdmin
    ? { to: '/ops/board', label: '进入运营看板' }
    : portalRole === 'consultant'
      ? { to: '/board', label: '打开咨询师工作台' }
      : activeProjects.length === 1
        ? {
            to: `/projects/${activeProjects[0].id}/overview`,
            label: `继续项目：${activeProjects[0].name}`,
          }
        : { to: '/projects', label: '进入我的项目' };

  const roleBadgeLabel = roles.includes('root')
    ? '系统管理员'
    : roles.includes('dz_consult_admin')
      ? '咨询管理员'
      : roles.includes('dz_ops')
        ? '运营管理员'
        : PORTAL_ROLE_LABELS[portalRole];

  const cards = isOpsOrAdmin
    ? [
        {
          to: '/ops/board',
          icon: Activity,
          title: '运营看板',
          description:
            '总览全部企业与项目的定版进度、待办积压与数字咨询师用量。',
        },
        {
          to: '/board',
          icon: ClipboardList,
          title: '咨询师工作台',
          description:
            '查看待复核、待确认与上游已变更的成果，按等待时长优先处理。',
        },
        {
          to: '/expert',
          icon: MessagesSquare,
          title: '专家咨询',
          description: '查看并受理企业提交的战略取舍与资源分配咨询请求。',
        },
        {
          to: '/sample',
          icon: Eye,
          title: '示例项目（瀚川燃气）',
          description: '随时对照标准案例的 17 张示范表，与客户对齐填写口径。',
        },
      ]
    : ROLE_QUICK_ACTIONS[portalRole];

  return (
    <PageContainer>
      <section className='rounded-2xl border bg-brand p-6 text-brand-foreground md:p-8'>
        <div className='flex flex-wrap items-center gap-2 text-xs text-band-muted'>
          <Sparkles className='size-3.5 text-gold' aria-hidden />
          <span>{t('app.title')}</span>
          <Badge
            variant='outline'
            className='border-white/25 text-brand-foreground'
          >
            {roleBadgeLabel}
          </Badge>
        </div>
        <h1 className='mt-3 font-heading text-2xl font-bold tracking-tight md:text-3xl'>
          {me.name
            ? `${me.name}，欢迎回到定三责工作台`
            : '欢迎回到自驱战略 · 定三责'}
        </h1>
        <p className='mt-2 max-w-2xl text-sm leading-6 text-band-muted'>
          沿着「定战略责 → 定目标责 →
          定行动责」逐表共创、复核与定版，最终生成公司与部门年度经营计划书。
        </p>
        <div className='mt-5 flex flex-wrap items-center gap-3'>
          <Button
            size='lg'
            className='bg-gold text-brand hover:bg-gold/90'
            nativeButton={false}
            render={<Link to={primaryCta.to} />}
          >
            {primaryCta.label} <ArrowRight />
          </Button>
          {isOpsOrAdmin ? (
            <>
              <Button
                variant='outline'
                className='border-white/30 bg-transparent text-brand-foreground hover:bg-white/10'
                nativeButton={false}
                render={<Link to='/ops/enterprises' />}
              >
                <Building2 /> 企业与开通
              </Button>
              <Button
                variant='outline'
                className='border-white/30 bg-transparent text-brand-foreground hover:bg-white/10'
                nativeButton={false}
                render={<Link to='/ops/camps' />}
              >
                <Tent /> 训练营批次
              </Button>
              <Button
                variant='outline'
                className='border-white/30 bg-transparent text-brand-foreground hover:bg-white/10'
                nativeButton={false}
                render={<Link to='/settings/workflows/definitions' />}
              >
                <Settings /> 流程与模型配置
              </Button>
            </>
          ) : (
            <Button
              variant='outline'
              className='border-white/30 bg-transparent text-brand-foreground hover:bg-white/10'
              nativeButton={false}
              render={<Link to='/sample' />}
            >
              <Eye /> 先看示范样例
            </Button>
          )}
        </div>
      </section>

      {activeProjects.length > 0 ? (
        <section className='flex flex-col gap-3'>
          <div className='flex items-center justify-between gap-2'>
            <h2 className='font-heading text-lg font-bold text-brand'>
              进行中的项目
            </h2>
            <Button
              size='sm'
              variant='ghost'
              nativeButton={false}
              render={<Link to='/projects?all=1' />}
            >
              全部项目 <ArrowRight />
            </Button>
          </div>
          <div className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
            {activeProjects.slice(0, 6).map((p) => (
              <Link
                key={p.id}
                to={`/projects/${p.id}/overview`}
                className='group block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50'
              >
                <Card className='h-full transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md'>
                  <CardHeader className='pb-2'>
                    <div className='text-xs text-muted-foreground'>
                      {p.enterprise?.shortName || p.enterprise?.name || '企业'}{' '}
                      · {p.year} 年度
                    </div>
                    <CardTitle className='text-base group-hover:text-brand'>
                      {p.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className='flex flex-wrap gap-1.5 text-xs'>
                    {STAGES.map((s) => {
                      const stat = p.progress?.[s.key];
                      if (!stat) return null;
                      return (
                        <Badge
                          key={s.key}
                          variant='secondary'
                          className='font-normal tabular-nums'
                        >
                          {s.flow} {stat.locked}/{stat.total}
                        </Badge>
                      );
                    })}
                  </CardContent>
                  <CardFooter className='justify-between text-xs text-muted-foreground'>
                    <span>点击进入工作台</span>
                    <ArrowRight className='size-3.5 transition-transform group-hover:translate-x-1' />
                  </CardFooter>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className='flex flex-col gap-3'>
        <h2 className='font-heading text-lg font-bold text-brand'>常用入口</h2>
        <div
          className={
            cards.length === 3
              ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'
              : 'grid gap-4 sm:grid-cols-2 xl:grid-cols-4'
          }
        >
          {cards.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className='group block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50'
              >
                <Card className='h-full transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md'>
                  <CardHeader className='gap-2'>
                    <span className='flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary'>
                      <Icon className='size-4' aria-hidden />
                    </span>
                    <CardTitle className='text-base'>{item.title}</CardTitle>
                    <CardDescription className='leading-relaxed'>
                      {item.description}
                    </CardDescription>
                  </CardHeader>
                  <CardFooter className='mt-auto justify-between text-xs text-muted-foreground group-hover:text-foreground'>
                    <span>立即前往</span>
                    <ArrowRight className='size-3.5 transition-transform group-hover:translate-x-1' />
                  </CardFooter>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      <section className='flex flex-col gap-3'>
        <h2 className='font-heading text-lg font-bold text-brand'>
          定三责实施路线
        </h2>
        <ol className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
          {FLOW_STEPS.map((step) => (
            <li
              key={step.no}
              className='flex gap-3 rounded-xl border bg-card p-4'
            >
              <span className='flex size-7 shrink-0 items-center justify-center rounded-lg bg-gold font-heading text-sm font-bold text-brand'>
                {step.no}
              </span>
              <div className='flex flex-col gap-1'>
                <span className='font-heading text-sm font-bold text-brand'>
                  {step.title}
                </span>
                <span className='text-xs leading-relaxed text-muted-foreground'>
                  {step.desc}
                </span>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </PageContainer>
  );
}
