import { useMemo, useState, type ReactNode } from 'react';
import { AiInsightsContext, type AiInsightsPageContext } from './Context';

export function AiInsightsProvider({ baseContext, children }: { baseContext: AiInsightsPageContext; children: ReactNode }) {
  const [pageContext, setPageContext] = useState<AiInsightsPageContext | null>(null);
  const context = pageContext?.pagePath === baseContext.pagePath ? pageContext : baseContext;
  const value = useMemo(() => ({ context, setPageContext }), [context]);

  return <AiInsightsContext.Provider value={value}>{children}</AiInsightsContext.Provider>;
}
