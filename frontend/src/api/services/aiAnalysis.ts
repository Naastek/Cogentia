import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type AiAnalysisSurface = 'workbench' | 'sales';

export interface AiAnalysisStatus extends Record<string, unknown> {
  enabled: boolean;
  model: string | null;
}

export interface AiAnalysisResult extends Record<string, unknown> {
  summary: string;
  highlights: Array<{
    title: string;
    finding: string;
    tone: 'info' | 'warning' | 'opportunity';
    evidence: string[];
  }>;
  suggestedQuestions: string[];
  answer?: string;
  generatedAt: string;
  period: { dateFrom: string; dateTo: string };
  model: string;
  dataBasis: string[];
}

export interface AiConversationEntry {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiAnalysisPageContext {
  title: string;
  path: string;
  contextLabel?: string;
}

export function getAiAnalysisStatus(): Promise<ApiResponse<AiAnalysisStatus>> {
  return apiGet('/ai/status', { cacheTtlMs: 60_000 });
}

export function analyzeBusinessData(input: {
  surface: AiAnalysisSurface;
  filters: Record<string, string | undefined>;
  pageContext?: AiAnalysisPageContext;
  question?: string;
  history?: AiConversationEntry[];
}): Promise<ApiResponse<AiAnalysisResult>> {
  return apiPost('/ai/analyze', input);
}
