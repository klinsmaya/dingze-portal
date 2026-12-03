import { useTranslation } from '@nocobase/i18n/client';
import { usePageBreadcrumb } from '@nocobase/app-client';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';

import { PageContainer } from '#components/page-container';
import { Button } from '#components/ui/button';
import { useEnterpriseDetail } from '#lib/dingze/ops-queries';

import { EnterpriseManager } from './components/enterprise-manager';

export default function EnterpriseDetailPage() {
  const { t } = useTranslation();
  const enterpriseId = Number(useParams().enterpriseId);
  const detail = useEnterpriseDetail(enterpriseId);
  const label =
    detail.data?.enterprise.shortName || detail.data?.enterprise.name;
  usePageBreadcrumb([
    { label: t('dingze.nav.opsEnterprises'), to: '/ops/enterprises' },
    { label: label ?? `#${enterpriseId}` },
  ]);

  return (
    <PageContainer>
      <div className='flex flex-col gap-4'>
        <Button
          variant='ghost'
          size='sm'
          className='self-start'
          nativeButton={false}
          render={<Link to='/ops/enterprises' />}
        >
          <ArrowLeft /> 企业列表
        </Button>
        <EnterpriseManager key={enterpriseId} enterpriseId={enterpriseId} />
      </div>
    </PageContainer>
  );
}
