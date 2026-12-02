import { usePasswordLogin } from '@nocobase/app-plugin-authentication/client/actions';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { AuthLayout } from '#components/dingze/auth-layout';
import { InputPassword } from '#components/dingze/input-password';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '#components/ui/field';
import { Input } from '#components/ui/input';
import { errorMessage } from '#lib/dingze/errors';
import { passwordProblem, trialApi } from '#lib/dingze/invite-api';

// 免费试用注册：填四项、勾一下，马上开好试用企业和项目，自动登录进第 1 步“上传资料”。

const toLogin = (
  <Link
    to='/login'
    className='text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-4'
  >
    已有账号？去登录
  </Link>
);

export function TrialSignUpPage() {
  const [form, setForm] = useState({
    enterpriseName: '',
    nickname: '',
    phone: '',
    password: '',
    confirm: '',
    website: '',
  });
  const [touched, setTouched] = useState<
    Partial<Record<keyof typeof form, boolean>>
  >({});
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [agree, setAgree] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdAccount, setCreatedAccount] = useState<string | null>(null);
  const login = usePasswordLogin();
  const navigate = useNavigate();
  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const markTouched = (key: keyof typeof form) => () =>
    setTouched((t) => (t[key] ? t : { ...t, [key]: true }));

  const rawEnterpriseProblem = !form.enterpriseName.trim()
    ? '请填写企业名称'
    : form.enterpriseName.trim().length < 2
      ? '企业名称至少 2 个字'
      : null;
  const rawNicknameProblem = !form.nickname.trim() ? '请填写你的姓名' : null;
  const rawPhoneProblem = !form.phone.trim()
    ? '请填写手机号'
    : !/^1\d{10}$/.test(form.phone.trim())
      ? '请填写 11 位手机号'
      : null;
  const rawPwProblem = !form.password
    ? '请设置密码'
    : passwordProblem(form.password);
  const rawMismatch = !form.confirm
    ? '请再输一次密码'
    : form.confirm !== form.password
      ? '两次输入的密码不一样'
      : null;
  const rawAgreeProblem = !agree ? '请先勾选同意脱敏资料说明' : null;

  const enterpriseProblem =
    touched.enterpriseName || triedSubmit ? rawEnterpriseProblem : null;
  const nicknameProblem =
    touched.nickname || triedSubmit ? rawNicknameProblem : null;
  const phoneProblem = touched.phone || triedSubmit ? rawPhoneProblem : null;
  const pwProblem = touched.password || triedSubmit ? rawPwProblem : null;
  const mismatch = touched.confirm || triedSubmit ? rawMismatch : null;
  const agreeProblem = triedSubmit ? rawAgreeProblem : null;
  const busy = submitting || login.isPending;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTriedSubmit(true);
    if (
      rawEnterpriseProblem ||
      rawNicknameProblem ||
      rawPhoneProblem ||
      rawPwProblem ||
      rawMismatch ||
      rawAgreeProblem
    )
      return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await trialApi.signUp({
        enterpriseName: form.enterpriseName.trim(),
        nickname: form.nickname.trim(),
        phone: form.phone.trim(),
        password: form.password,
        agree,
        website: form.website || undefined,
      });
      // 注册成功直接登录。试用、邀请、老用户三条路径都落到项目总览，总览第一张卡再带去上传资料。
      try {
        await login.submit({ identifier: r.username, password: form.password });
        void navigate(`/projects/${r.projectId}/overview`, { replace: true });
      } catch {
        setSubmitting(false);
        setCreatedAccount(r.username);
      }
    } catch (e) {
      setError(errorMessage(e));
      setSubmitting(false);
    }
  };

  if (createdAccount) {
    return (
      <AuthLayout title='试用账号已开通' footer={toLogin}>
        <div className='dz-animate-enter flex flex-col gap-4 rounded-xl border bg-card p-4 text-sm'>
          <div className='flex items-start gap-2.5'>
            <CheckCircle2 className='mt-0.5 size-5 shrink-0 text-status-done-foreground' />
            <div className='flex flex-col gap-1'>
              <div className='font-semibold'>试用企业和项目已开好</div>
              <p className='text-muted-foreground'>
                自动登录没有成功，请用登录名{' '}
                <b className='font-mono text-foreground'>{createdAccount}</b>{' '}
                和刚设置的密码登录。
              </p>
            </div>
          </div>
          <Button
            className='w-full'
            nativeButton={false}
            render={<Link to='/login' />}
          >
            前往登录
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title='免费试用' footer={toLogin}>
      <form
        onSubmit={(e) => void submit(e)}
        noValidate
        className='flex flex-col gap-5'
      >
        <FieldGroup className='gap-4'>
          <Field data-invalid={!!enterpriseProblem || undefined}>
            <FieldLabel htmlFor='trial-enterprise'>企业名称</FieldLabel>
            <Input
              id='trial-enterprise'
              value={form.enterpriseName}
              onChange={set('enterpriseName')}
              onBlur={markTouched('enterpriseName')}
              minLength={2}
              maxLength={60}
              autoFocus
              required
            />
            {enterpriseProblem ? (
              <FieldError className='dz-animate-enter'>
                {enterpriseProblem}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={!!nicknameProblem || undefined}>
            <FieldLabel htmlFor='trial-nickname'>你的姓名</FieldLabel>
            <Input
              id='trial-nickname'
              value={form.nickname}
              onChange={set('nickname')}
              onBlur={markTouched('nickname')}
              maxLength={50}
              required
            />
            {nicknameProblem ? (
              <FieldError className='dz-animate-enter'>
                {nicknameProblem}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={!!phoneProblem || undefined}>
            <FieldLabel htmlFor='trial-phone'>手机号</FieldLabel>
            <Input
              id='trial-phone'
              value={form.phone}
              onChange={set('phone')}
              onBlur={markTouched('phone')}
              inputMode='tel'
              autoComplete='tel'
              maxLength={11}
              required
            />
            {phoneProblem ? (
              <FieldError className='dz-animate-enter'>
                {phoneProblem}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={!!pwProblem || undefined}>
            <FieldLabel htmlFor='trial-password'>密码</FieldLabel>
            <InputPassword
              id='trial-password'
              value={form.password}
              onChange={set('password')}
              onBlur={markTouched('password')}
              autoComplete='new-password'
              placeholder='至少 8 位，含字母和数字'
              required
            />
            {pwProblem ? (
              <FieldError className='dz-animate-enter'>
                {pwProblem === '请设置密码' ? pwProblem : `密码${pwProblem}`}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={!!mismatch || undefined}>
            <FieldLabel htmlFor='trial-confirm'>再输一次密码</FieldLabel>
            <InputPassword
              id='trial-confirm'
              value={form.confirm}
              onChange={set('confirm')}
              onBlur={markTouched('confirm')}
              autoComplete='new-password'
              required
            />
            {mismatch ? (
              <FieldError className='dz-animate-enter'>{mismatch}</FieldError>
            ) : null}
          </Field>
          {/* 蜜罐：人看不到也不会填。 */}
          <input
            type='text'
            name='website'
            value={form.website}
            onChange={set('website')}
            tabIndex={-1}
            autoComplete='off'
            aria-hidden
            className='hidden'
          />
          <div className='flex flex-col gap-1.5'>
            <label className='flex cursor-pointer items-start gap-2 text-sm leading-relaxed'>
              <Checkbox
                checked={agree}
                onCheckedChange={(v) => setAgree(v === true)}
                className='mt-0.5'
              />
              <span className='text-muted-foreground'>
                试用版请用脱敏资料，资料和对话会交给大模型处理。
              </span>
            </label>
            {agreeProblem ? (
              <FieldError className='dz-animate-enter'>
                {agreeProblem}
              </FieldError>
            ) : null}
          </div>
        </FieldGroup>
        {error ? (
          <p role='alert' className='dz-animate-enter text-sm text-destructive'>
            {error}
          </p>
        ) : null}
        <Button type='submit' className='w-full' disabled={busy}>
          {busy ? <Loader2 className='animate-spin' /> : null}
          {busy ? '正在开通…' : '开始试用'}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default TrialSignUpPage;
