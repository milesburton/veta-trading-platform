import type { ILlmProvider, LlmProviderResponse } from "#veta/types/llm-advisory";

interface OllamaGenerateResponse {
  response: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

export interface OllamaOptions {
  json?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
}

function modelOptions(maxTokens: number | undefined): Record<string, number> {
  const threads = Number(process.env.LLM_OLLAMA_NUM_THREADS) || undefined;
  return {
    ...(threads ? { num_thread: threads } : {}),
    ...(maxTokens ? { num_predict: maxTokens } : {}),
  };
}

export function createOllamaProvider(
  modelId: string,
  baseUrl: string,
  { json = false, maxTokens, timeoutMs = 120_000 }: OllamaOptions = {}
): ILlmProvider {
  const base = baseUrl.replace(/\/$/, "");

  return {
    providerId: "ollama",
    modelId,

    async generate(prompt: string, systemPrompt: string): Promise<LlmProviderResponse> {
      const start = Date.now();
      const options = { ...modelOptions(maxTokens), ...(json ? { temperature: 0 } : {}) };
      const res = await fetch(`${base}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelId,
          prompt,
          system: systemPrompt,
          stream: false,
          ...(json ? { format: "json" } : {}),
          ...(Object.keys(options).length > 0 ? { options } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`Ollama error ${res.status}: ${msg}`);
      }
      const data = (await res.json()) as OllamaGenerateResponse;
      const latencyMs = Date.now() - start;
      return {
        text: data.response,
        promptTokens: data.prompt_eval_count ?? 0,
        completionTokens: data.eval_count ?? 0,
        latencyMs,
        rawResponse: JSON.stringify(data),
      };
    },

    async isAvailable(): Promise<boolean> {
      try {
        const res = await fetch(`${base}/api/tags`, {
          signal: AbortSignal.timeout(3_000),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}
