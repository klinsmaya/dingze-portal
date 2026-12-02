import { Ban, CirclePlay, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';
import { Skeleton } from '#components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import { errorMessage } from '#lib/dingze/errors';
import { type Enterprise, opsApi } from '#lib/dingze/ops-api';
import { useEnterpriseDetail, useOpsMutation } from '#lib/dingze/ops-queries';

import { ConfirmAction } from './confirm-action';
import { EnterpriseStatusBadge } from './labels';
import { InvitesTab, usePendingRegistrations } from './invites-tab';
import { ConsultantsTab, StaffTab } from './members-tab';
import { OpsPageHeader } from './page-header';
import { ProjectsTab } from './projects-tab';

const TABS = ['projects', 'staff', 'consultants', 'invites'];
// 旧链接（通知、书签）里的页签名：成员并入企业成员；组织部门挪到了项目“资料 › 组织与职责”。
const OLD_TABS: Record<string, string> = { members: 'staff', org: 'projects' };

/**
 * 运营（和咨询管理员）管一家企业：项目与分派、企业成员、咨询师、邀请注册，可以停用企业。
 * 企业管理员不进这里：他们在左侧「成员管理」的三个子菜单里（pages/enterprise）。
 * 组织部门不在这里维护：在项目“资料 › 组织与职责”里。
 */
export function EnterpriseManager({ enterpriseId }: { enterpriseId: number }) {
  const detail = useEnterpriseDetail(enterpriseId);
  const [editing, setEditing] = useState(false);
  const update = useOpsMutation(opsApi.updateEnterprise);
  const pendingRegistrations = usePendingRegistrations(enterpriseId);
  const [params, setParams] = useSearchParams();
  const defaultTab = 'projects';
  const asked = params.get('tab') ?? '';
  const tab = TABS.includes(asked) ? asked : (OLD_TABS[asked] ?? defaultTab);

  if (detail.isLoading) return <Skeleton className='h-96 rounded-xl' />;
  if (detail.error || !detail.data) {
    return (
      <Alert variant='destructive'>
        <AlertTitle>企业加载失败</AlertTitle>
        <AlertDescription>{errorMessage(detail.error)}</AlertDescription>
      </Alert>
    );
  }
  const { enterprise } = detail.data;
  const suspended = enterprise.status === 'suspended';

  return (
    <div className='flex flex-col gap-6'>
      <OpsPageHeader
        title={
          <span className='flex flex-wrap items-center gap-3'>
            {enterprise.name}
            <EnterpriseStatusBadge status={enterprise.status} />
          </span>
        }
        actions={
          <>
            <Button variant='outline' onClick={() => setEditing(true)}>
              <Pencil /> 编辑档案
            </Button>
            <ConfirmAction
              trigger={
                <Button
                  variant={suspended ? 'default' : 'outline'}
                  className={suspended ? '' : 'text-destructive'}
                >
                  {suspended ? <CirclePlay /> : <Ban />}{' '}
                  {suspended ? '恢复使用' : '停用企业'}
                </Button>
              }
              title={
                suspended
                  ? `恢复 ${enterprise.shortName}？`
                  : `停用 ${enterprise.shortName}？`
              }
              description={
                suspended
                  ? '企业成员可以重新进入项目。'
                  : '停用后企业成员无法进入任何项目，数据完整保留；运营和咨询管理员仍可查看。'
              }
              confirmLabel={suspended ? '恢复' : '停用'}
              destructive={!suspended}
              onConfirm={() =>
                update.mutateAsync(
                  { enterpriseId, status: suspended ? 'active' : 'suspended' },
                  {
                    onSuccess: () =>
                      toast.success(suspended ? '已恢复' : '已停用'),
                    onError: (error) => toast.error(errorMessage(error)),
                  },
                )
              }
            />
          </>
        }
      />

      {suspended ? (
        <Alert variant='destructive'>
          <AlertTitle>企业已停用</AlertTitle>
          <AlertDescription>企业成员目前无法进入项目。</AlertDescription>
        </Alert>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams(v === defaultTab ? {} : { tab: String(v) }, {
            replace: true,
          })
        }
      >
        <TabsList>
          <TabsTrigger value='projects'>项目与分派</TabsTrigger>
          <TabsTrigger value='staff'>企业成员</TabsTrigger>
          <TabsTrigger value='consultants'>咨询师</TabsTrigger>
          <TabsTrigger value='invites'>
            邀请注册
            {pendingRegistrations ? (
              <Badge className='ml-1 h-4 px-1.5 text-[10px]'>
                {pendingRegistrations}
              </Badge>
            ) : null}
          </TabsTrigger>
        </TabsList>
        <TabsContent value='projects' className='pt-4'>
          <ProjectsTab detail={detail.data} />
        </TabsContent>
        <TabsContent value='staff' className='pt-4'>
          <StaffTab detail={detail.data} asOps />
        </TabsContent>
        <TabsContent value='consultants' className='pt-4'>
          <ConsultantsTab detail={detail.data} asOps />
        </TabsContent>
        <TabsContent value='invites' className='pt-4'>
          <InvitesTab detail={detail.data} />
        </TabsContent>
      </Tabs>

      <EditEnterpriseDialog
        enterprise={enterprise}
        open={editing}
        onOpenChange={setEditing}
      />
    </div>
  );
}

function EditEnterpriseDialog({
  enterprise,
  open,
  onOpenChange,
}: {
  enterprise: Enterprise;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [values, setValues] = useState({
    name: enterprise.name,
    shortName: enterprise.shortName,
    size: enterprise.size,
  });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open)
      setValues({
        name: enterprise.name,
        shortName: enterprise.shortName,
        size: enterprise.size,
      });
  }
  const update = useOpsMutation(opsApi.updateEnterprise);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    update.mutate(
      {
        enterpriseId: enterprise.id,
        name: values.name.trim(),
        shortName: values.shortName.trim(),
        size: values.size,
      },
      {
        onSuccess: () => {
          toast.success('已保存');
          onOpenChange(false);
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <form onSubmit={submit} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>编辑企业档案</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor='edit-ent-name'>企业全称</FieldLabel>
              <Input
                id='edit-ent-name'
                value={values.name}
                onChange={(e) => setValues({ ...values, name: e.target.value })}
                required
              />
            </Field>
            <div className='grid gap-4 sm:grid-cols-2'>
              <Field>
                <FieldLabel htmlFor='edit-ent-short'>简称</FieldLabel>
                <Input
                  id='edit-ent-short'
                  value={values.shortName}
                  maxLength={20}
                  onChange={(e) =>
                    setValues({ ...values, shortName: e.target.value })
                  }
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor='edit-ent-size'>规模</FieldLabel>
                <NativeSelect
                  id='edit-ent-size'
                  className='w-full'
                  value={values.size}
                  onChange={(e) =>
                    setValues({
                      ...values,
                      size: e.target.value as Enterprise['size'],
                    })
                  }
                >
                  <NativeSelectOption value='sme'>中小企业</NativeSelectOption>
                  <NativeSelectOption value='large'>
                    大型企业
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>
          </FieldGroup>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type='submit' disabled={update.isPending}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
