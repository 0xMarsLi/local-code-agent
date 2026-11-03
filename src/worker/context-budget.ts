/**
 * Context budget for the worker conversation.
 *
 * Without this the loop only ever appended messages. Once the prompt outgrew num_ctx,
 * Ollama silently dropped the oldest messages, so a long task could lose earlier tool
 * results mid-chain and the model would keep going as if nothing happened.
 *
 * The budget keeps the prompt inside the window on our side, where we decide what goes:
 *   - the system message (objective, criteria, allowed paths) is never touched
 *   - the most recent tool results stay intact (the model is acting on them)
 *   - older tool results are replaced by a short stub that says how to get them back
 *
 * Token counts are estimated, not measured. Ollama's prompt_eval_count only counts the
 * tokens it had to evaluate, so with prompt caching it under-reports the real prompt size
 * and cannot be used for calibration. The estimate is deliberately pessimistic.
 */
import type { OllamaChatMessage, OllamaTool } from "../ollama/client.js";

/** ASCII-heavy code tokenizes at roughly 3–4 chars per token; 3 errs on the safe side. */
const ASCII_CHARS_PER_TOKEN = 3;
/** Per-message template overhead (role markers, separators). */
const MESSAGE_OVERHEAD_TOKENS = 8;

/** Compact when the estimate crosses this share of the budget… */
export const COMPACT_TRIGGER = 0.75;
/** …and keep eliding until it is back under this share (hysteresis: avoids compacting every turn). */
export const COMPACT_TARGET = 0.6;
/** One tool result may use at most this share of the budget. */
export const TOOL_OUTPUT_SHARE = 0.25;
/** The newest tool results the model is acting on are never elided. */
export const KEEP_RECENT_TOOL_RESULTS = 2;

const ELIDED_MARKER = '"elided":true';

export function estimateTextTokens(text: string): number {
  let ascii = 0;
  let wide = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x80) ascii++;
    else wide++; // CJK and other non-ASCII: about one token per character
  }
  return Math.ceil(ascii / ASCII_CHARS_PER_TOKEN) + wide;
}

export function estimateMessageTokens(m: OllamaChatMessage): number {
  const calls = m.tool_calls?.length ? JSON.stringify(m.tool_calls) : "";
  return MESSAGE_OVERHEAD_TOKENS + estimateTextTokens(m.content ?? "") + estimateTextTokens(calls);
}

export interface CompactionResult {
  elided: number;
  beforeTokens: number;
  afterTokens: number;
}

export class ContextBudget {
  /** Tokens available for the prompt: window minus room reserved for the reply. */
  readonly promptBudget: number;
  /** Max tokens one reply may generate (sent as num_predict). */
  readonly maxOutputTokens: number;
  private readonly toolSchemaTokens: number;

  constructor(
    readonly contextWindow: number,
    tools: OllamaTool[],
  ) {
    // Reasoning models think before each tool call; a quarter of the window leaves room for
    // that. The same number caps generation, so one turn cannot run unbounded (measured:
    // an uncapped ornith:9b turn thought for 649 s before a one-line patch).
    const reserveForOutput = Math.min(8192, Math.floor(contextWindow / 4));
    this.maxOutputTokens = reserveForOutput;
    this.toolSchemaTokens = estimateTextTokens(JSON.stringify(tools));
    this.promptBudget = contextWindow - reserveForOutput - this.toolSchemaTokens;
  }

  estimate(messages: OllamaChatMessage[]): number {
    return messages.reduce((s, m) => s + estimateMessageTokens(m), 0);
  }

  /** Largest single tool result, in characters, assuming ASCII-heavy content (the pessimistic case). */
  maxToolOutputChars(): number {
    return Math.max(2_000, Math.floor(this.promptBudget * TOOL_OUTPUT_SHARE * ASCII_CHARS_PER_TOKEN));
  }

  needsCompaction(messages: OllamaChatMessage[]): boolean {
    return this.estimate(messages) > this.promptBudget * COMPACT_TRIGGER;
  }

  fits(messages: OllamaChatMessage[]): boolean {
    return this.estimate(messages) <= this.promptBudget;
  }

  /**
   * Replace the oldest tool results with stubs, in place, until the estimate is under
   * COMPACT_TARGET. Assistant turns are kept as-is, so the tool_call → tool pairing the
   * chat template expects stays intact and the model can still see what it already did.
   */
  compact(messages: OllamaChatMessage[]): CompactionResult {
    const beforeTokens = this.estimate(messages);
    const target = this.promptBudget * COMPACT_TARGET;
    const toolIdx = messages.flatMap((m, i) => (m.role === "tool" ? [i] : []));
    const candidates = toolIdx.slice(0, Math.max(0, toolIdx.length - KEEP_RECENT_TOOL_RESULTS));

    let total = beforeTokens;
    let elided = 0;
    for (const i of candidates) {
      if (total <= target) break;
      const m = messages[i]!;
      if (m.content.includes(ELIDED_MARKER)) continue;
      const before = estimateMessageTokens(m);
      messages[i] = { ...m, content: stubFor(m, toolNameFor(messages, i)) };
      total -= before - estimateMessageTokens(messages[i]!);
      elided++;
    }
    return { elided, beforeTokens, afterTokens: total };
  }
}

/** The assistant tool call that produced the tool message at index i (nearest preceding one). */
function toolNameFor(messages: OllamaChatMessage[], i: number): { name?: string; args?: Record<string, unknown> } {
  for (let j = i - 1; j >= 0; j--) {
    const calls = messages[j]!.tool_calls;
    if (messages[j]!.role === "assistant" && calls?.length) {
      const byId = calls.find((c) => c.id && c.id === messages[i]!.tool_call_id) ?? calls[calls.length - 1]!;
      return { name: byId.function.name, args: byId.function.arguments };
    }
  }
  return {};
}

function stubFor(m: OllamaChatMessage, call: { name?: string; args?: Record<string, unknown> }): string {
  const ref = call.args && typeof call.args.path === "string" ? call.args.path : undefined;
  return JSON.stringify({
    elided: true,
    tool: call.name ?? "unknown",
    ...(ref ? { path: ref } : {}),
    originalChars: m.content.length,
    note: "Earlier tool output removed to stay within the context window. Call the tool again if you still need it.",
  });
}

/**
 * Generic safety net for any tool result: if the serialized result is larger than the
 * per-tool cap, return a valid JSON object carrying a preview instead of a cut-off string.
 */
export function fitToolResult(serialized: string, maxChars: number): string {
  if (serialized.length <= maxChars) return serialized;
  return JSON.stringify({
    truncated: true,
    originalChars: serialized.length,
    preview: serialized.slice(0, Math.max(0, maxChars - 200)),
    note: "Output exceeded the per-call limit. Narrow the request (smaller directory, line range, or more specific query).",
  });
}
