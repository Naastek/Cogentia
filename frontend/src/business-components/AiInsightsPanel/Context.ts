import { createContext, useContext, useEffect } from 'react';
import type { AiAnalysisSurface } from '../../api/services/aiAnalysis';

export type AiInsightsPageContext = {
  surface: AiAnalysisSurface;
  filters: Record<string, string | undefined>;
  pageTitle: string;
  pagePath: string;
  contextLabel: string;
};

export type AiInsightsContextValue = {
  context: AiInsightsPageContext;
  setPageContext: (context: AiInsightsPageContext | null) => void;
};

export const AiInsightsContext = createContext<AiInsightsContextValue | null>(null);

export function useAiInsightsContext() {
  return useContext(AiInsightsContext)?.context ?? null;
}

export function useProvideAiInsightsContext(context: AiInsightsPageContext | null) {
  const setPageContext = useContext(AiInsightsContext)?.setPageContext;
  const contextKey = JSON.stringify(context);

  useEffect(() => {
    if (!setPageContext || contextKey === 'null') return undefined;
    setPageContext(JSON.parse(contextKey) as AiInsightsPageContext);
    return () => setPageContext(null);
  }, [contextKey, setPageContext]);
}
