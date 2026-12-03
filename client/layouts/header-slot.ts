import { createContext, useContext } from 'react';

export interface LayoutHeaderSlotContextValue {
  readonly mainHost: HTMLElement | null;
  readonly actionsHost: HTMLElement | null;
  readonly setHasCustomMain: (active: boolean) => void;
}

const LayoutHeaderSlotContext =
  createContext<LayoutHeaderSlotContextValue | null>(null);

export const LayoutHeaderSlotProvider = LayoutHeaderSlotContext.Provider;

export function useLayoutHeaderSlot(): LayoutHeaderSlotContextValue | null {
  return useContext(LayoutHeaderSlotContext);
}
