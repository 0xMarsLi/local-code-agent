import { describe, expect, it } from "vitest";
import {
  COMPACT_TARGET,
  ContextBudget,
  estimateTextTokens,
  fitToolResult,
  KEEP_RECENT_TOOL_RESULTS,
} from "../../src/worker/context-budget.js";
import type { OllamaChatMessage } from "../../src/ollama/client.js";

const TOOLS = [{ type: "function" as const, function: { name: "read_file", description: "x", parameters: {} } }];

function call(name: string, path: string, id: string): OllamaChatMessage {
  return { role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name, arguments: { path } } }] };
}
function result(id: string, chars: number): OllamaChatMessage {
  return { role: "tool", content: JSON.stringify({ content: "x".repeat(chars) }), tool_call_id: id };
}

describe("estimateTextTokens", () => {
  it("counts ASCII at ~3 chars per token and CJK at one token per character", () => {
    expect(estimateTextTokens("abcabc")).toBe(2);
    expect(estimateTextTokens("避難所")).toBe(3);
  });
});

describe("ContextBudget", () => {
  it("reserves a quarter of the window (max 8K) for the reply, plus the tool schema", () => {
    const b = new ContextBudget(32768, TOOLS);
    expect(b.maxOutputTokens).toBe(8192);
    expect(b.promptBudget).toBeLessThan(32768 - 8192);
    expect(b.promptBudget).toBeGreaterThan(32768 - 8192 - 200);
    expect(new ContextBudget(16384, TOOLS).maxOutputTokens).toBe(4096);
  });

  it("caps a single tool result at a quarter of the budget", () => {
    const b = new ContextBudget(32768, TOOLS);
    expect(b.maxToolOutputChars()).toBeGreaterThan(15_000);
    // The old read_file cap (200 KB) was ~174% of the window on its own.
    expect(b.maxToolOutputChars()).toBeLessThan(200_000 / 5);
  });

  it("shrinks the per-call cap with the window (memory guard capped at 8K)", () => {
    expect(new ContextBudget(8192, TOOLS).maxToolOutputChars()).toBeLessThan(new ContextBudget(32768, TOOLS).maxToolOutputChars());
  });

  it("never elides the system message or the newest tool results", () => {
    const b = new ContextBudget(8192, TOOLS);
    const msgs: OllamaChatMessage[] = [{ role: "system", content: "OBJECTIVE: add multiply; ALLOWED: src/" }];
    for (let i = 0; i < 6; i++) msgs.push(call("read_file", `src/f${i}.ts`, `c${i}`), result(`c${i}`, 4_000));
    const system = msgs[0]!.content;

    expect(b.needsCompaction(msgs)).toBe(true);
    const r = b.compact(msgs);

    expect(r.elided).toBeGreaterThan(0);
    expect(msgs[0]!.content).toBe(system);
    const tools = msgs.filter((m) => m.role === "tool");
    for (const t of tools.slice(-KEEP_RECENT_TOOL_RESULTS)) expect(t.content).not.toContain('"elided":true');
    expect(r.afterTokens).toBeLessThanOrEqual(b.promptBudget * COMPACT_TARGET + 2_000);
    expect(b.fits(msgs)).toBe(true);
  });

  it("keeps the tool_call → tool pairing: stubs say which call and path they replaced", () => {
    const b = new ContextBudget(8192, TOOLS);
    const msgs: OllamaChatMessage[] = [{ role: "system", content: "task" }];
    for (let i = 0; i < 6; i++) msgs.push(call("read_file", `src/f${i}.ts`, `c${i}`), result(`c${i}`, 4_000));
    b.compact(msgs);
    const stub = JSON.parse(msgs[2]!.content);
    expect(stub).toMatchObject({ elided: true, tool: "read_file", path: "src/f0.ts" });
    expect(msgs[2]!.tool_call_id).toBe("c0");
    expect(msgs.filter((m) => m.role === "assistant")).toHaveLength(6);
  });

  it("does nothing while the conversation is small", () => {
    const b = new ContextBudget(32768, TOOLS);
    const msgs: OllamaChatMessage[] = [{ role: "system", content: "task" }, call("read_file", "a.ts", "c0"), result("c0", 500)];
    expect(b.needsCompaction(msgs)).toBe(false);
  });
});

describe("fitToolResult", () => {
  it("passes small results through unchanged", () => {
    expect(fitToolResult('{"a":1}', 100)).toBe('{"a":1}');
  });
  it("replaces oversized results with valid JSON carrying a preview", () => {
    const out = fitToolResult(JSON.stringify({ files: "y".repeat(10_000) }), 1_000);
    expect(out.length).toBeLessThanOrEqual(1_200);
    expect(JSON.parse(out)).toMatchObject({ truncated: true });
  });
});
