/**
 * A long task in a small window: the model reads several large files, then patches and
 * finishes. Before the context budget this conversation grew past num_ctx and Ollama
 * silently dropped the oldest turns, including the task itself (it was a "user" message).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWorkerLoop } from "../../src/worker/loop.js";
import { buildPathPolicy } from "../../src/repository/policy.js";
import { buildLimits } from "../../src/worker/limits.js";
import type { OllamaChatMessage } from "../../src/ollama/client.js";
import { ScriptedOllamaClient, toolCallMsg, finishTaskMsg } from "../helpers/scripted-client.js";
import { estimateTextTokens } from "../../src/worker/context-budget.js";

const WINDOW = 8192;
const FILES = 6;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "lca-ctx-"));
  await mkdir(join(root, "src"));
  // Each file alone is ~40 KB (~13K tokens): bigger than the whole 8K window.
  for (let i = 0; i < FILES; i++) {
    const body = Array.from({ length: 800 }, (_, n) => `export const v${i}_${n} = ${n}; // ${"pad".repeat(14)}`).join("\n");
    await writeFile(join(root, "src", `f${i}.ts`), body);
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Records every prompt the loop sends, so the test can inspect what the model saw. */
class RecordingClient extends ScriptedOllamaClient {
  prompts: OllamaChatMessage[][] = [];
  options: Array<Record<string, unknown> | undefined> = [];
  override async chat(params: Parameters<ScriptedOllamaClient["chat"]>[0]) {
    this.prompts.push(params.messages.map((m) => ({ ...m })));
    this.options.push(params.options);
    return super.chat(params);
  }
}

describe("worker loop under a small context window", () => {
  let client: RecordingClient;
  let state: Awaited<ReturnType<typeof runWorkerLoop>>;
  const TASK = "OBJECTIVE: add multiply to src/f0.ts. ALLOWED PATHS: src/";

  beforeAll(async () => {
    client = new RecordingClient([
      ...Array.from({ length: FILES }, (_, i) => toolCallMsg("read_file", { path: `src/f${i}.ts` })),
      finishTaskMsg("done"),
    ]);
    state = await runWorkerLoop(client as never, TASK, {
      ollamaModel: "test",
      repositoryRoot: root,
      policy: buildPathPolicy(root, ["src/"], [], true),
      limits: buildLimits({ maxIterations: 20 }),
      contextWindow: WINDOW,
    });
  });

  it("finishes instead of overflowing", () => {
    expect(state.termination?.kind).toBe("finish_requested");
  });

  it("sends the task as a system message and keeps it in every prompt", () => {
    for (const p of client.prompts) {
      expect(p[0]).toMatchObject({ role: "system" });
      expect(p[0]!.content).toContain(TASK);
    }
  });

  it("keeps every prompt inside the window", () => {
    for (const p of client.prompts) {
      const tokens = p.reduce((s, m) => s + estimateTextTokens(m.content) + estimateTextTokens(JSON.stringify(m.tool_calls ?? [])), 0);
      expect(tokens).toBeLessThan(WINDOW);
    }
  });

  it("returns large files in chunks with a continuation point", () => {
    const first = JSON.parse(client.prompts[1]!.at(-1)!.content);
    expect(first.truncated).toBe(true);
    expect(first.nextStartLine).toBeGreaterThan(1);
  });

  it("elides older tool results once the budget is tight", () => {
    const last = client.prompts.at(-1)!;
    expect(last.some((m) => m.role === "tool" && m.content.includes('"elided":true'))).toBe(true);
  });

  it("sends num_ctx with every request so a memory-guard cap takes effect", () => {
    for (const o of client.options) expect(o).toMatchObject({ num_ctx: WINDOW });
  });
});
