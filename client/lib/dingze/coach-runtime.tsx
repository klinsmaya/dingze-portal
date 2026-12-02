import { useQuery } from '@tanstack/react-query';
import {
  type PropsWithChildren,
  type RefObject,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';

import { dingzeGet } from './http.js';

export interface CoachFrontendTool {
  name: string;
  title: string;
  description: string;
  permission?: 'ASK' | 'ALLOW';
  inputSchema?: Record<string, unknown>;
  execute: (args: unknown) => Promise<{ status: string; content: string }>;
}

export interface CoachPageContextValue {
  id: string;
  title: string;
  kind?: string;
  tools: readonly CoachFrontendTool[];
  getContext: () => Record<string, unknown>;
}

const CoachPageContext = createContext<CoachPageContextValue | null>(null);

export function defineCoachTool(tool: CoachFrontendTool): CoachFrontendTool {
  return tool;
}

export function useCoachPageHandle(config: CoachPageContextValue): {
  ref: RefObject<HTMLDivElement | null>;
  context: CoachPageContextValue;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const getContextRef = useRef(config.getContext);
  const toolsRef = useRef(config.tools);
  useEffect(() => {
    getContextRef.current = config.getContext;
    toolsRef.current = config.tools;
  }, [config.getContext, config.tools]);
  const context = useMemo<CoachPageContextValue>(
    () => ({
      id: config.id,
      title: config.title,
      kind: config.kind,
      get tools() {
        return toolsRef.current;
      },
      getContext: () => getContextRef.current(),
    }),
    [config.id, config.title, config.kind],
  );
  return { ref, context };
}

export function CoachContextScope({
  context,
  children,
}: PropsWithChildren<{ context: CoachPageContextValue }>) {
  return (
    <CoachPageContext.Provider value={context}>
      {children}
    </CoachPageContext.Provider>
  );
}

export function useCoachPageContext(): CoachPageContextValue | null {
  return useContext(CoachPageContext);
}

export interface CoachCatalogResponse {
  available: boolean;
  models: { service: string; model: string; label?: string }[];
  coaches: {
    scope: string;
    stage: 'strategy' | 'goal' | 'action';
    nickname: string;
    position: string;
    greeting: string;
  }[];
}

export function useCoachCatalog() {
  return useQuery({
    queryKey: ['dingze', 'coaches'],
    queryFn: () => dingzeGet<CoachCatalogResponse>('coaches'),
    staleTime: 60_000,
    retry: false,
  });
}
