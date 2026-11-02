/**
 * ScriptedOllamaClient — a test double that replays pre-scripted responses.
 * Implements the same chat/isAvailable/getLoadedModels interface as OllamaClient
 * so it can be injected wherever production code accepts that class.
 */

import type { OllamaChatMessage, OllamaUsageMetrics, OllamaLoadedModel, OllamaTool } from "../../src/ollama/client.js";
import { TaskCancelledError } from "../../src/worker/cancellation.js";

export type ScriptEntry =
  | { type: "message"; message: OllamaChatMessage }
  | { type: "error"; error: Error }
  | { type: "pending" }; // hangs until signal is aborted

export class ScriptedOllamaClient {
  private index = 0;

  constructor(
    private readonly script: ScriptEntry[] | (() => ScriptEntry[]),
    private readonly metrics: OllamaUsageMetrics = {}
  ) {}

  private get entries(): ScriptEntry[] {
    return typeof this.script === "function" ? this.script() : this.script;
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async getLoadedModels(): Promise<OllamaLoadedModel[]> {
    return [];
  }

  async chat(params: {
    model: string;
    messages: OllamaChatMessage[];
    tools?: OllamaTool[];
    options?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<{ message: OllamaChatMessage; metrics: OllamaUsageMetrics }> {
    const entries = this.entries;
    const entry = entries[this.index];

    if (entry === undefined) {
      throw new Error(`Script exhausted after ${this.index} calls`);
    }

    this.index++;

    if (entry.type === "error") {
      throw entry.error;
    }

    if (entry.type === "pending") {
      // Hang until the signal is aborted
      await new Promise<void>((_, reject) => {
        if (params.signal?.aborted) {
          reject(new TaskCancelledError());
          return;
        }
        params.signal?.addEventListener("abort", () => reject(new TaskCancelledError()), { once: true });
      });
      // Unreachable but satisfies TypeScript
      throw new TaskCancelledError();
    }

    return { message: entry.message, metrics: this.metrics };
  }
}

// ─── Helper factories ─────────────────────────────────────────────────────────

/** Creates a scripted entry that calls a tool */
export function toolCallMsg(name: string, args: Record<string, unknown>): ScriptEntry {
  return {
    type: "message",
    message: {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          type: "function",
          function: { name, arguments: args },
        },
      ],
    },
  };
}

/** Creates a scripted finish_task call */
export function finishTaskMsg(summary: string, knownLimitations: string[] = []): ScriptEntry {
  return toolCallMsg("finish_task", { summary, knownLimitations });
}

/** Creates a scripted escalate_task call */
export function escalateTaskMsg(
  reason: string,
  summary: string,
  observations: string[] = []
): ScriptEntry {
  return toolCallMsg("escalate_task", { reason, summary, observations });
}

/** Creates a scripted plain text message */
export function textMsg(content: string): ScriptEntry {
  return {
    type: "message",
    message: { role: "assistant", content },
  };
}

/** Creates a scripted entry that throws an error */
export function errorEntry(message: string): ScriptEntry {
  return { type: "error", error: new Error(message) };
}

/** Creates a scripted entry that hangs until cancelled */
export function pendingEntry(): ScriptEntry {
  return { type: "pending" };
}
