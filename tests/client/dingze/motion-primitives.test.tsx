import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ErrorAlert, SmoothCollapse } from '#components/dingze/motion';
import {
  scrollIntoViewSmooth,
  useCopyFeedback,
  useRetainedValue,
} from '#lib/dingze/motion';

function RetainedProbe({ value }: { value: string | null }) {
  const retained = useRetainedValue(value);
  return <div data-testid='retained'>{retained ?? 'empty'}</div>;
}

function CopyProbe() {
  const { isCopied, copy } = useCopyFeedback(500);
  return (
    <button type='button' onClick={() => void copy('hello', 'k1')}>
      {isCopied('k1') ? '已复制' : '复制'}
    </button>
  );
}
describe('motion primitives', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      value: originalMatchMedia,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('scrollIntoViewSmooth respects prefers-reduced-motion', () => {
    const scrollIntoView = vi.fn();
    const el = { scrollIntoView } as unknown as Element;
    const mockMatchMedia = (reduce: boolean) => {
      Object.defineProperty(window, 'matchMedia', {
        value: (query: string) => ({
          matches: reduce && query === '(prefers-reduced-motion: reduce)',
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }),
        configurable: true,
        writable: true,
      });
    };

    mockMatchMedia(true);
    scrollIntoViewSmooth(el, { block: 'center' });
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      block: 'center',
      behavior: 'auto',
    });

    mockMatchMedia(false);
    scrollIntoViewSmooth(el, { block: 'nearest' });
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      block: 'nearest',
      behavior: 'smooth',
    });
  });
  it('useRetainedValue preserves last non-null value across closing transition', () => {
    const { rerender } = render(<RetainedProbe value='item-1' />);
    expect(screen.getByTestId('retained').textContent).toBe('item-1');

    rerender(<RetainedProbe value={null} />);
    expect(screen.getByTestId('retained').textContent).toBe('item-1');

    rerender(<RetainedProbe value='item-2' />);
    expect(screen.getByTestId('retained').textContent).toBe('item-2');
  });

  it('useRetainedValue with explicit open retains while closing but clears stale data when reopening for a loading entity', () => {
    function OpenProbe({
      value,
      open,
    }: {
      value: string | null;
      open: boolean;
    }) {
      const retained = useRetainedValue(value, open);
      return <div data-testid='retained-open'>{retained ?? 'loading'}</div>;
    }
    const { rerender } = render(<OpenProbe value='project-A' open />);
    expect(screen.getByTestId('retained-open').textContent).toBe('project-A');

    // Closing keeps project-A visible during exit animation
    rerender(<OpenProbe value={null} open={false} />);
    expect(screen.getByTestId('retained-open').textContent).toBe('project-A');

    // Reopening for project-B while query is still loading must NOT leak project-A
    rerender(<OpenProbe value={null} open />);
    expect(screen.getByTestId('retained-open').textContent).toBe('loading');

    rerender(<OpenProbe value='project-B' open />);
    expect(screen.getByTestId('retained-open').textContent).toBe('project-B');
  });
  it('useCopyFeedback flips copied state and resets after duration', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<CopyProbe />);
    const btn = screen.getByRole('button');
    expect(btn.textContent).toBe('复制');

    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(btn.textContent).toBe('已复制');

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(btn.textContent).toBe('复制');
  });

  it('ErrorAlert triggers onRetry and disables while retrying', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <ErrorAlert
        title='列表加载失败'
        description='网络超时'
        onRetry={onRetry}
        retrying={false}
      />,
    );
    const retry = screen.getByRole('button', { name: '重试' });
    expect(retry.hasAttribute('disabled')).toBe(false);
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <ErrorAlert
        title='列表加载失败'
        description='网络超时'
        onRetry={onRetry}
        retrying
      />,
    );
    const busy = screen.getByRole('button', { name: '重试中…' });
    expect(busy.hasAttribute('disabled')).toBe(true);
  });

  it('SmoothCollapse toggles data-open, aria-hidden, inert, and optional unmountWhenClosed', () => {
    const { container, rerender } = render(
      <SmoothCollapse open={false} unmountWhenClosed>
        <span>隐藏内容</span>
      </SmoothCollapse>,
    );
    const slot = container.querySelector('[data-slot="smooth-collapse"]')!;
    expect(slot.getAttribute('data-open')).toBeNull();
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.hasAttribute('inert')).toBe(true);
    expect(screen.queryByText('隐藏内容')).toBeNull();

    rerender(
      <SmoothCollapse open unmountWhenClosed>
        <span>隐藏内容</span>
      </SmoothCollapse>,
    );
    expect(slot.getAttribute('data-open')).toBe('');
    expect(slot.getAttribute('aria-hidden')).toBeNull();
    expect(slot.hasAttribute('inert')).toBe(false);
    expect(screen.getByText('隐藏内容')).toBeTruthy();
  });
});
