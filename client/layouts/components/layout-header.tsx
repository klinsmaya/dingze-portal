import type { ComponentProps } from 'react';
import { cn } from 'cn';

export function LayoutHeader({
  className,
  ...props
}: ComponentProps<'header'>) {
  return (
    <header
      className={cn(
        'flex h-14 shrink-0 items-center border-b-2 border-gold/65 bg-card/90 px-3 backdrop-blur-xl md:px-4',
        className,
      )}
      {...props}
    />
  );
}
