import { logger } from "../observability/logger.js";
import { TaskCancelledError } from "../worker/cancellation.js";

export interface OllamaChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_call_id?: string;
}

export interface OllamaToolCall {
  id?: string;
  type: "function";
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface OllamaTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OllamaChatResponse {
  model: string;
  message: OllamaChatMessage;
  done: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  load_duration?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
}

export interface OllamaUsageMetrics {
  promptTokens?: number;
  completionTokens?: number;
  modelLoadDurationMs?: number;
  evaluationDurationMs?: number;
}

export interface OllamaLoadedModel {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt: string;
}

/** Non-2xx response from Ollama. Keeps the status and body so callers can decide to retry. */
export class OllamaHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Ollama chat failed ${status}: ${body}`);
    this.name = "OllamaHttpError";
  }

  /**
   * Ollama returns 500 when it cannot parse the model's tool-call output
   * (e.g. "XML syntax error … element <function> closed by </parameter>"). The request is
   * fine; the sample was malformed, so asking again usually works.
   */
  get isMalformedModelOutput(): boolean {
    return this.status === 500 && /syntax error|failed to parse|error parsing|unmarshal|invalid character|tool call/i.test(this.body);
  }
}

export class OllamaClient {
  constructor(private readonly baseUrl: string) {}

  async getLoadedModels(): Promise<OllamaLoadedModel[]> {
    try {
      const res = await fetch(`${this.baseUrl}/api/ps`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        models: Array<{ name: string; size: number; size_vram: number; expires_at: string }>;
      };
      return (data.models ?? []).map((m) => ({
        name: m.name,
        sizeBytes: m.size,
        sizeVramBytes: m.size_vram,
        expiresAt: m.expires_at,
      }));
    } catch {
      return [];
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.baseUrl}/api/tags`);
    if (!res.ok) throw new Error(`Ollama list failed: ${res.status}`);
    const data = (await res.json()) as { models: Array<{ name: string }> };
    return data.models.map((m) => m.name);
  }

  async chat(params: {
    model: string;
    messages: OllamaChatMessage[];
    tools?: OllamaTool[];
    options?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<{ message: OllamaChatMessage; metrics: OllamaUsageMetrics }> {
    const body = {
      model: params.model,
      messages: params.messages,
      tools: params.tools,
      options: params.options,
      stream: false,
    };

    logger.debug(`Ollama chat: model=${params.model} messages=${params.messages.length}`);

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: params.signal,
      });
    } catch (err) {
      // DOMException name "AbortError" is what fetch throws when aborted
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        throw new TaskCancelledError();
      }
      throw err;
    }

    if (!res.ok) {
      throw new OllamaHttpError(res.status, await res.text());
    }

    const data = (await res.json()) as OllamaChatResponse;

    const metrics: OllamaUsageMetrics = {
      promptTokens: data.prompt_eval_count,
      completionTokens: data.eval_count,
      modelLoadDurationMs: data.load_duration ? Math.round(data.load_duration / 1_000_000) : undefined,
      evaluationDurationMs: data.eval_duration ? Math.round(data.eval_duration / 1_000_000) : undefined,
    };

    return { message: data.message, metrics };
  }
}
