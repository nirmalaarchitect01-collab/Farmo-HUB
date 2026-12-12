import { handleGeminiAnalyze as handleGeminiAnalyzeCore } from './geminiCore.mjs';

export interface GeminiHistoryItem {
  role: 'user' | 'model';
  text: string;
}

export interface GeminiAnalyzePayload {
  prompt: string;
  focus?: string;
  farmSummary?: Record<string, unknown>;
  history?: GeminiHistoryItem[];
}

export interface GeminiHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

export function handleGeminiAnalyze(params: {
  authorizationHeader?: string;
  body: unknown;
}): Promise<GeminiHandlerResult> {
  return handleGeminiAnalyzeCore(params);
}
