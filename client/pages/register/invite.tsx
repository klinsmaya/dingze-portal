import { usePasswordLogin } from '@nocobase/app-plugin-authentication/client/actions';
import { CheckCircle2, Loader2, Ticket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { AuthLayout } from '#components/dingze/auth-layout';
import { InputPassword } from '#components/dingze/input-password';
import { Alert, AlertDescription, AlertTitle } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '#components/ui/field';
import { Input } from '#components/ui/input';
import { errorMessage } from '#lib/dingze/errors';
import {
  type InviteScope,
  inviteApi,
  passwordProblem,
} from '#lib/dingze/invite-api';

// 凭邀请码申请加入（审核制）：先核对邀请码，看清是哪家企业、哪个项目，再填自己的信息和密码。
// 提交后不会马上有账号，要等企业管理员或运营审核通过。

const toLogin = (
  <Link
    to='/login'
    className='text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-4'
  >
    已有账号？去登录
  </Link>
);

export function InviteRegister() {
  const [params] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [scope, setScope] = useState<InviteScope | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [form, setForm] = useState({
    nickname: '',
    username: '',
    password: '',
    confirm: '',
    phone: '',
    email: '',
    remark: '',
  });
  const [touched, setTouched] = useState<
    Partial<Record<keyof typeof form, boolean>>
  >({});
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    enterprise: string;
    username: string;
    approved?: boolean;
  } | null>(null);
  const login = usePasswordLogin();
  const navigate = useNavigate();
  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const markTouched = (key: keyof typeof form) => () =>
    setTouched((t) => (t[key] ? t : { ...t, [key]: true }));
  const check = async (value = code) => {
    if (!value.trim()) return;
    setChecking(true);
    setCodeError(null);
    try {
      setScope(await inviteApi.checkInvite(value.trim()));
    } catch (e) {
      setScope(null);
      setCodeError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  // 从链接进来时自动核对一次。
  useEffect(() => {
    const initial = params.get('code')?.trim();
    if (!initial) return;
    let active = true;
    void (async () => {
      setChecking(true);
      setCodeError(null);
      try {
        const res = await inviteApi.checkInvite(initial);
        if (active) setScope(res);
      } catch (e) {
        if (active) {
          setScope(null);
          setCodeError(errorMessage(e));
        }
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rawPwProblem = form.password ? passwordProblem(form.password) : null;
  const rawMismatch =
    form.confirm && form.confirm !== form.password
      ? '两次输入的密码不一样'
      : null;
  const pwProblem = touched.password || triedSubmit ? rawPwProblem : null;
  const mismatch = touched.confirm || triedSubmit ? rawMismatch : null;
  const busy = submitting || login.isPending;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTriedSubmit(true);
    if (rawPwProblem || rawMismatch) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await inviteApi.register({
        code: code.trim(),
        nickname: form.nickname.trim(),
        username: form.username.trim(),
        password: form.password,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        remark: form.remark.trim() || undefined,
      });
      if (r.status === 'approved') {
        // 免审核的码：账号已开好，直接登录进项目。
        try {
          await login.submit({
            identifier: form.username.trim(),
            password: form.password,
          });
          void navigate(
            r.projectId ? `/projects/${r.projectId}/overview` : '/projects',
            { replace: true },
          );
        } catch {
          setSubmitting(false);
          setDone({
            enterprise: r.enterprise,
            username: form.username.trim(),
            approved: true,
          });
        }
        return;
      }
      setDone({ enterprise: r.enterprise, username: form.username.trim() });
      setSubmitting(false);
    } catch (e) {
      setError(errorMessage(e));
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <AuthLayout
        title={done.approved ? '账号已开通' : '申请已提交'}
        footer={toLogin}
      >
        <Alert className='dz-animate-enter'>
          <CheckCircle2 />
          <AlertTitle>
            {done.approved
              ? `已加入 ${done.enterprise}`
              : `已提交给 ${done.enterprise} 审核`}
          </AlertTitle>
          <AlertDescription className='flex flex-col gap-3'>
            <span>
              {done.approved ? (
                <>
                  自动登录没有成功。请用登录名{' '}
                  <b className='font-mono text-foreground'>{done.username}</b>{' '}
                  和刚设的密码登录。
                </>
              ) : (
                <>
                  审核由本企业管理员或平台运营完成。通过后用登录名{' '}
                  <b>{done.username}</b>{' '}
                  和你刚设的密码登录；审核结果出来之前登录会提示“还在审核中”。
                </>
              )}
            </span>
            {done.approved ? (
              <Button
                className='w-full'
                nativeButton={false}
                render={<Link to='/login' />}
              >
                前往登录
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title='凭邀请码加入' footer={toLogin}>
      <div className='flex flex-col gap-5'>
        <form
          className='flex items-end gap-2'
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          <Field className='flex-1'>
            <FieldLabel htmlFor='invite-code'>邀请码</FieldLabel>
            <Input
              id='invite-code'
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                setScope(null);
              }}
              autoComplete='off'
              className='font-mono tracking-widest'
              autoFocus={!code}
              required
            />
          </Field>
          <Button
            type='submit'
            variant='outline'
            disabled={checking || !code.trim()}
          >
            {checking ? '核对中…' : '核对'}
          </Button>
        </form>
        {codeError ? (
          <p className='text-sm text-destructive'>{codeError}</p>
        ) : null}

        {scope ? (
          <>
            <div className='flex items-start gap-3 rounded-lg border bg-muted/40 p-3 text-sm'>
              <Ticket className='mt-0.5 size-4 text-brand' />
              <div>
                <div className='font-medium'>加入 {scope.enterprise}</div>
                <div className='text-muted-foreground'>
                  {[
                    scope.project && `项目「${scope.project}」`,
                    scope.role,
                    scope.dept,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '加入企业，项目由管理员再分派'}
                  {scope.autoApprove ? '' : ' · 提交后需审核'}
                </div>
              </div>
            </div>
            <form
              onSubmit={(e) => void submit(e)}
              className='flex flex-col gap-5'
            >
              <FieldGroup className='gap-4'>
                <Field>
                  <FieldLabel htmlFor='reg-nickname'>姓名</FieldLabel>
                  <Input
                    id='reg-nickname'
                    autoFocus
                    value={form.nickname}
                    onChange={set('nickname')}
                    maxLength={50}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor='reg-username'>登录名</FieldLabel>
                  <Input
                    id='reg-username'
                    value={form.username}
                    onChange={set('username')}
                    autoComplete='username'
                    pattern='[A-Za-z0-9_.@\-]{3,50}'
                    placeholder='字母或数字，至少 3 位'
                    required
                  />
                </Field>
                <Field data-invalid={!!pwProblem || undefined}>
                  <FieldLabel htmlFor='reg-password'>密码</FieldLabel>
                  <InputPassword
                    id='reg-password'
                    value={form.password}
                    onChange={set('password')}
                    onBlur={markTouched('password')}
                    autoComplete='new-password'
                    placeholder='至少 8 位，含字母和数字'
                    required
                  />
                  {pwProblem ? <FieldError>密码{pwProblem}</FieldError> : null}
                </Field>
                <Field data-invalid={!!mismatch || undefined}>
                  <FieldLabel htmlFor='reg-confirm'>再输一次密码</FieldLabel>
                  <InputPassword
                    id='reg-confirm'
                    value={form.confirm}
                    onChange={set('confirm')}
                    onBlur={markTouched('confirm')}
                    autoComplete='new-password'
                    required
                  />
                  {mismatch ? <FieldError>{mismatch}</FieldError> : null}
                </Field>
                <div className='grid gap-4 sm:grid-cols-2'>
                  <Field>
                    <FieldLabel htmlFor='reg-phone'>手机（选填）</FieldLabel>
                    <Input
                      id='reg-phone'
                      value={form.phone}
                      onChange={set('phone')}
                      inputMode='tel'
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor='reg-email'>邮箱（选填）</FieldLabel>
                    <Input
                      id='reg-email'
                      type='email'
                      value={form.email}
                      onChange={set('email')}
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor='reg-remark'>
                    部门 / 岗位（选填）
                  </FieldLabel>
                  <Input
                    id='reg-remark'
                    value={form.remark}
                    onChange={set('remark')}
                    maxLength={100}
                  />
                </Field>
              </FieldGroup>
              {error ? (
                <p
                  role='alert'
                  className='dz-animate-enter text-sm text-destructive'
                >
                  {error}
                </p>
              ) : null}
              <Button type='submit' className='w-full' disabled={busy}>
                {busy ? <Loader2 className='animate-spin' /> : null}
                {busy ? '提交中…' : scope.autoApprove ? '加入' : '提交申请'}
              </Button>
            </form>
          </>
        ) : null}
      </div>
    </AuthLayout>
  );
}

export default InviteRegister;
