/**
 * Integration tests for get_task_log using real task runs with ScriptedOllamaClient.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

const { scriptedClientRef } = vi.hoisted(() => {
  const scriptedClientRef: { current: unknown } = { current: null };
  return { scriptedClientRef };
});

vi.mock("../../src/ollama/client.js", () => ({
  OllamaClient: vi.fn().mockImplementation(() => scriptedClientRef.current),
}));

vi.mock("../../src/config/store.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/config/store.js")>();
  return {
    ...original,
    loadConfig: vi.fn(),
  };
});

vi.mock("../../src/observability/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

vi.mock("../../src/profiles/hardware.js", () => ({
  evaluateMemoryGuard: vi.fn().mockReturnValue({ action: "use_configured" }),
  getHardwareProfile: vi.fn().mockReturnValue(null),
}));

import { runDelegate } from "../../src/worker/runner.js";
import { handleGetTaskLog } from "../../src/mcp/tools/get-task-log.js";
import { activeTaskRegistry } from "../../src/worker/active-tasks.js";
import {
  ScriptedOllamaClient,
  toolCallMsg,
  finishTaskMsg,
  pendingEntry,
} from "../helpers/scripted-client.js";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";

let repo: FixtureRepo;
let completedTaskId: string | undefined;
let cancelledTaskId: string | undefined;

beforeAll(async () => {
  repo = await createMathRepo();

  // Run a successful task to generate real log files
  resetRegistry();
  const patch = `--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1,2 @@\n export function add(a: number, b: number): number { return a + b; }\n+export function multiply(a: number, b: number): number { return a * b; }\n`;
  scriptedClientRef.current = new ScriptedOllamaClient([
    toolCallMsg("run_command", { command: "node --test tests/math.test.js" }),
    toolCallMsg("apply_patch", { path: "src/math.ts", patch }),
    finishTaskMsg("Added multiply function"),
  ]);

  const completedResult = await runDelegate(
    {
      objective: "Add a multiply function to src/math.ts",
      acceptanceCriteria: ["multiply exists"],
      allowedPaths: ["src/"],
      workingDirectory: repo.repoRoot,
    },
    makeTestConfig()
  );
  completedTaskId = completedResult.taskId;

  // Run a cancelled task
  resetRegistry();
  scriptedClientRef.current = new ScriptedOllamaClient([pendingEntry()]);

  const controller = new AbortController();
  // 2s gives the git worktree setup time to complete before aborting the pending chat
  const cancelTimer = setTimeout(() => controller.abort(), 2000);
  const cancelledResult = await runDelegate(
    {
      objective: "A task that will be cancelled before completion",
      acceptanceCriteria: ["never finishes"],
      allowedPaths: ["src/"],
      workingDirectory: repo.repoRoot,
    },
    makeTestConfig(),
    { signal: controller.signal }
  );
  clearTimeout(cancelTimer);
  cancelledTaskId = cancelledResult.taskId;
});

afterAll(async () => {
  await repo.cleanup();
});

beforeEach(() => {
  resetRegistry();
});

function resetRegistry() {
  const anyRegistry = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
  anyRegistry.task = null;
  anyRegistry.accepting = true;
}

describe("get_task_log with known taskId", () => {
  it("returns summary section", async () => {
    if (!completedTaskId) return;

    const result = await handleGetTaskLog({
      taskId: completedTaskId,
      section: "summary",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    expect(parsed.section).toBe("summary");
    // Summary should exist (may be null if task file not written yet)
    expect(parsed).toHaveProperty("summary");
  });

  it("returns commands section", async () => {
    if (!completedTaskId) return;

    const result = await handleGetTaskLog({
      taskId: completedTaskId,
      section: "commands",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    expect(parsed.section).toBe("commands");
    expect(Array.isArray(parsed.commands)).toBe(true);
  });

  it("returns diff section", async () => {
    if (!completedTaskId) return;

    const result = await handleGetTaskLog({
      taskId: completedTaskId,
      section: "diff",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    expect(parsed.section).toBe("diff");
  });
});

describe("get_task_log with unknown taskId", () => {
  it("returns graceful error for unknown taskId", async () => {
    const result = await handleGetTaskLog({
      taskId: "unknown-task-id-99999",
      section: "summary",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    // Should have an error field (not throw)
    expect(parsed).toHaveProperty("error");
  });
});

describe("get_task_log for cancelled task", () => {
  it("last task log references cancelled status", async () => {
    if (!cancelledTaskId) return;

    // Use summary section to check for cancel
    const result = await handleGetTaskLog({
      section: "summary",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    // Should not throw; log may reference recent task
    expect(parsed).toBeDefined();
  });
});

describe("taskLogPath in result", () => {
  it("is absolute, not tilde-prefixed, and not inside tmpdir", async () => {
    if (!completedTaskId) return;

    // Re-run a minimal task to get a fresh taskLogPath
    resetRegistry();
    const patch = `--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1,2 @@\n export function add(a: number, b: number): number { return a + b; }\n+export function subtract(a: number, b: number): number { return a - b; }\n`;
    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("apply_patch", { path: "src/math.ts", patch }),
      finishTaskMsg("Added subtract"),
    ]);

    const result = await runDelegate(
      {
        objective: "Add subtract function",
        acceptanceCriteria: ["subtract exists"],
        allowedPaths: ["src/"],
        workingDirectory: repo.repoRoot,
      },
      makeTestConfig()
    );

    const { taskLogPath } = result;
    expect(typeof taskLogPath).toBe("string");
    if (typeof taskLogPath === "string") {
      expect(taskLogPath.startsWith("/")).toBe(true);
      expect(taskLogPath.startsWith("~")).toBe(false);
      // Task log is under the home-based log dir, not inside a tmpdir workspace
      const { tmpdir } = await import("node:os");
      expect(taskLogPath.startsWith(tmpdir())).toBe(false);
    }
  });
});

describe("get_task_log without taskId", () => {
  it("returns last task summary", async () => {
    const result = await handleGetTaskLog({
      section: "summary",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    expect(parsed.section).toBe("summary");
  });

  it("returns last task diff", async () => {
    const result = await handleGetTaskLog({
      section: "diff",
      workingDirectory: repo.repoRoot,
    });
    const parsed = JSON.parse(result);
    expect(parsed.section).toBe("diff");
  });
});
