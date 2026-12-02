import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { CopyIconSwap } from '#components/dingze/motion';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { useCopyFeedback, useRetainedValue } from '#lib/dingze/motion';

export type IssuedPassword = {
  username: string;
  nickname?: string;
  password: string;
  reason: 'created' | 'reset';
};

/** Shows a generated initial password once; the server never returns it again. */
export function AccountPasswordDialog({
  issued,
  onClose,
}: {
  issued: IssuedPassword | null;
  onClose: () => void;
}) {
  const shown = useRetainedValue(issued);
  const { isCopied, copy: copyClipboard } = useCopyFeedback();
  const [savedOnce, setSavedOnce] = useState(false);
  const [lastIssued, setLastIssued] = useState(issued);
  if (issued && issued !== lastIssued) {
    setLastIssued(issued);
    setSavedOnce(false);
  }
  const text = shown
    ? `登录名：${shown.username}\n初始密码：${shown.password}`
    : '';
  const copyKey = `${shown?.username ?? ''}:${shown?.password ?? ''}`;
  const copied = isCopied(copyKey);

  const copy = async () => {
    const ok = await copyClipboard(text, copyKey);
    if (ok) {
      setSavedOnce(true);
      toast.success('已复制登录名和初始密码');
    } else {
      toast.error('复制失败，请手动选中复制');
    }
  };

  return (
    <Dialog
      open={!!issued}
      onOpenChange={(open) => {
        if (!open) {
          if (!savedOnce) {
            toast.info('请先复制登录信息，或点「我已记下」关闭');
            return;
          }
          onClose();
        }
      }}
    >
      <DialogContent className='sm:max-w-md' showCloseButton={savedOnce}>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <KeyRound className='size-4' />
            {shown?.reason === 'reset' ? '密码已重置' : '账号已开通'}
            {shown?.nickname ? ` · ${shown.nickname}` : ''}
          </DialogTitle>
          <DialogDescription>
            请通过安全渠道发给本人，并提醒首次登录后修改密码。
          </DialogDescription>
        </DialogHeader>
        <dl className='grid grid-cols-[5rem_1fr] gap-y-2 rounded-lg border bg-muted/40 p-4 text-sm'>
          <dt className='text-muted-foreground'>登录名</dt>
          <dd className='font-mono select-all'>{shown?.username}</dd>
          <dt className='text-muted-foreground'>初始密码</dt>
          <dd className='font-mono text-base font-semibold tracking-wider select-all'>
            {shown?.password}
          </dd>
        </dl>
        <Alert>
          <AlertDescription>
            关闭后无法再次查看这个密码；忘记了只能重新重置。
          </AlertDescription>
        </Alert>
        <DialogFooter>
          <Button variant='outline' onClick={() => void copy()}>
            <CopyIconSwap copied={copied} />{' '}
            {copied ? '已复制' : '复制登录信息'}
          </Button>
          <Button onClick={onClose}>我已记下</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
