/**
 * The task log must report the files the worker actually changed.
 *
 * The runner already computes changedFiles (it needs them for the policy gate and the
 * diff), but the task_end event and the tasks.jsonl summary used to hardcode an empty
 * list, so `logs` showed no changed files and `usage` always totalled zero.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { readFile } from "node:fs/promises";

const { scriptedClientRef } = vi.hoisted(() => {
  const scriptedClientRef: { current: unknown } = { current: null };
  return { scriptedClientRef };
});

vi.mock("../../src/ollama/client.js", () => ({
  OllamaClient: vi.fn().mockImplementation(() => scriptedClientRef.current),
}));

vi.mock("../../src/config/store.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/config/store.js")>();
  return { ...original, loadConfig: vi.fn() };
});

vi.mock("../../src/observability/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

vi.mock("../../src/profiles/hardware.js", () => ({
  evaluateMemoryGuard: vi.fn().mockReturnValue({ action: "use_configured" }),
  getHardwareProfile: vi.fn().mockReturnValue(null),
}));

import { runDelegate } from "../../src/worker/runner.js";
import { activeTaskRegistry } from "../../src/worker/active-tasks.js";
import { ScriptedOllamaClient, toolCallMsg, finishTaskMsg } from "../helpers/scripted-client.js";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";

let repo: FixtureRepo;
let result: Awaited<ReturnType<typeof runDelegate>>;

beforeAll(async () => {
  repo = await createMathRepo();
  const anyRegistry = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
  anyRegistry.task = null;
  anyRegistry.accepting = true;

  const patch =
    `--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1,2 @@\n` +
    ` export function add(a: number, b: number): number { return a + b; }\n` +
    `+export function multiply(a: number, b: number): number { return a * b; }\n`;
  scriptedClientRef.current = new ScriptedOllamaClient([
    toolCallMsg("apply_patch", { path: "src/math.ts", patch }),
    finishTaskMsg("Added multiply function"),
  ]);

  result = await runDelegate(
    {
      objective: "Add a multiply function to src/math.ts",
      acceptanceCriteria: ["multiply exists"],
      allowedPaths: ["src/"],
      workingDirectory: repo.repoRoot,
    },
    makeTestConfig()
  );
});

afterAll(async () => {
  await repo.cleanup();
});

describe("changed files reach the task log", () => {
  it("the delegate result lists the changed file", () => {
    expect(result.changedFiles).toContain("src/math.ts");
  });

  it("the task_end event lists the changed file, not an empty array", async () => {
    const path = result.taskLogPath;
    expect(path).toBeTruthy();
    const log = await readFile(path!, "utf8");
    expect(log).toContain("src/math.ts");
  });

  it("the result carries a savings estimate and is returned as compact JSON", () => {
    const sv = result.metrics.savings!;
    expect(sv.offloadedTokens).toBeGreaterThan(0);
    expect(sv.savedTokens).toBe(Math.max(0, sv.offloadedTokens - sv.returnedTokens));
  });

  it("the task JSON records a non-zero filesChanged count", async () => {
    const detail = result.taskLogPath!.replace(/last-task\.log$/, `tasks/${result.taskId}.json`);
    const parsed = JSON.parse(await readFile(detail, "utf8"));
    const end = parsed.events.find((e: { type: string }) => e.type === "task_end");
    expect(end.filesChanged).toContain("src/math.ts");
    expect(parsed.summary.filesChanged).toBeGreaterThan(0);
  });
});
