import { useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useLayoutHeaderSlot } from '../header-slot.js';

/**
 * Portals page-specific primary header content (e.g. project switcher & stage tabs)
 * into the shared `LayoutHeader` so project pages and outer shell share one unified top bar.
 */
export function LayoutHeaderMainPortal({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement | null {
  const slot = useLayoutHeaderSlot();
  const setHasCustomMain = slot?.setHasCustomMain;
  useLayoutEffect(() => {
    if (!setHasCustomMain) return;
    setHasCustomMain(true);
    return () => setHasCustomMain(false);
  }, [setHasCustomMain]);
  if (!slot?.mainHost) return null;
  return createPortal(children, slot.mainHost);
}

/**
 * Portals page-specific right-side header controls right before the shared `HeaderActions`.
 */
export function LayoutHeaderActionsPortal({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement | null {
  const slot = useLayoutHeaderSlot();
  if (!slot?.actionsHost) return null;
  return createPortal(children, slot.actionsHost);
}
