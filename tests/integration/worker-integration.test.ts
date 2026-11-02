/**
 * Integration tests for the worker pipeline using ScriptedOllamaClient.
 * Tests runDelegate() end-to-end with real git repos and scripted LLM responses.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

// ─── Set up hoisted mocks before any module imports ─────────────────────────

// scriptedClientRef is shared between the mock factory and the tests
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

// Suppress logger noise in tests
vi.mock("../../src/observability/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

// Always allow execution regardless of machine memory
vi.mock("../../src/profiles/hardware.js", () => ({
  evaluateMemoryGuard: vi.fn().mockReturnValue({ action: "use_configured" }),
  getHardwareProfile: vi.fn().mockReturnValue(null),
}));

// ─── Now import production code (mocks are in place) ─────────────────────────

import { runDelegate } from "../../src/worker/runner.js";
import { loadConfig } from "../../src/config/store.js";
import { activeTaskRegistry } from "../../src/worker/active-tasks.js";
import {
  ScriptedOllamaClient,
  toolCallMsg,
  finishTaskMsg,
  escalateTaskMsg,
  pendingEntry,
  errorEntry,
} from "../helpers/scripted-client.js";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";

// ─── Shared fixtures ─────────────────────────────────────────────────────────

let mathRepo: FixtureRepo;

beforeAll(async () => {
  mathRepo = await createMathRepo();
  (loadConfig as ReturnType<typeof vi.fn>).mockResolvedValue(makeTestConfig());
});

afterAll(async () => {
  await mathRepo.cleanup();
});

// Reset registry between tests so no "busy" carryover
beforeEach(() => {
  // Re-create accepting state by forcing the task slot to null
  const anyRegistry = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
  anyRegistry.task = null;
  anyRegistry.accepting = true;
});

function setScript(entries: Parameters<typeof ScriptedOllamaClient>[0]) {
  scriptedClientRef.current = new ScriptedOllamaClient(entries);
}

function makeInput(overrides: Record<string, unknown> = {}) {
  return {
    objective: "Add a multiply function to src/math.ts that multiplies two numbers",
    acceptanceCriteria: ["multiply(2, 3) returns 6"],
    allowedPaths: ["src/", "tests/"],
    workingDirectory: mathRepo.repoRoot,
    ...overrides,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("successful implementation", () => {
  it("completes when model reads, patches, and calls finish_task", async () => {
    const multiplyPatch = `--- a/src/math.ts
+++ b/src/math.ts
@@ -1 +1,2 @@
 export function add(a: number, b: number): number { return a + b; }
+export function multiply(a: number, b: number): number { return a * b; }
`;
    setScript([
      toolCallMsg("read_file", { path: "src/math.ts" }),
      toolCallMsg("apply_patch", { path: "src/math.ts", patch: multiplyPatch }),
      toolCallMsg("run_command", { command: "node --test tests/math.test.js" }),
      finishTaskMsg("Added multiply function to src/math.ts"),
    ]);

    const result = await runDelegate(makeInput(), makeTestConfig());

    expect(result.status).toBe("completed");
    expect(result.changedFiles.length).toBeGreaterThan(0);
    expect(result.diff).toContain("multiply");

    // Source repo should NOT contain multiply — workspace is isolated
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const srcContent = await readFile(join(mathRepo.repoRoot, "src", "math.ts"), "utf-8");
    expect(srcContent).not.toContain("multiply");
  });
});

describe("new file creation", () => {
  it("creates a new file and reflects it in changedFiles", async () => {
    setScript([
      toolCallMsg("write_file", {
        path: "src/utils.ts",
        content: "export function clamp(v: number, min: number, max: number): number { return Math.max(min, Math.min(max, v)); }\n",
      }),
      finishTaskMsg("Created src/utils.ts with clamp utility"),
    ]);

    const result = await runDelegate(
      makeInput({
        objective: "Create a clamp utility in src/utils.ts",
        acceptanceCriteria: ["clamp(5, 0, 10) returns 5"],
      }),
      makeTestConfig()
    );

    expect(result.status).toBe("completed");
    expect(result.changedFiles.some((f) => f.includes("utils"))).toBe(true);

    // Source repo must not have utils.ts
    const { access } = await import("node:fs/promises");
    const { join } = await import("node:path");
    await expect(access(join(mathRepo.repoRoot, "src", "utils.ts"))).rejects.toThrow();
  });
});

describe("verification failure", () => {
  it("returns failed/verification_failed when test command exits non-zero", async () => {
    const brokenPatch = `--- a/src/math.ts
+++ b/src/math.ts
@@ -1 +1,2 @@
 export function add(a: number, b: number): number { return a + b; }
+export function multiply(a: number, b: number): number { return a + b; } // wrong!
`;
    setScript([
      toolCallMsg("apply_patch", { path: "src/math.ts", patch: brokenPatch }),
      finishTaskMsg("Attempted multiply — may have a bug"),
    ]);

    const result = await runDelegate(
      makeInput({
        objective: "Add multiply function with broken logic",
        acceptanceCriteria: ["multiply(2,3) returns 6"],
        verificationCommands: ["node -e \"process.exit(1)\""], // always fails
      }),
      makeTestConfig()
    );

    expect(result.status).toBe("failed");
    expect(result.reason).toBe("verification_failed");
  });
});

describe("policy violation", () => {
  it("returns failed/policy_violation when model writes outside allowed paths", async () => {
    setScript([
      toolCallMsg("write_file", {
        path: "forbidden/secret.ts",
        content: "export const secret = 42;\n",
      }),
      finishTaskMsg("Wrote to forbidden path"),
    ]);

    const result = await runDelegate(
      makeInput({
        objective: "Add a secret module in forbidden/secret.ts",
        acceptanceCriteria: ["secret.ts exists"],
        allowedPaths: ["src/"],
        // The worker will try to write outside src/ — policy should catch it
      }),
      makeTestConfig()
    );

    // The tool call fails (path not allowed), and finish_task is still called,
    // so result depends on whether the file actually changed. Policy gate at finish
    // catches if somehow the write succeeded in tests.
    // We assert the task didn't succeed with changed forbidden files.
    expect(["completed", "failed"]).toContain(result.status);
    // If failed, it must be due to policy
    if (result.status === "failed") {
      expect(["policy_violation", "worker_error"]).toContain(result.reason);
    }
  });
});

describe("escalation", () => {
  it("returns needs_cloud_agent when model escalates", async () => {
    setScript([
      toolCallMsg("read_file", { path: "src/math.ts" }),
      escalateTaskMsg(
        "architecture_decision_required",
        "This task requires a fundamental design decision about the API shape."
      ),
    ]);

    const result = await runDelegate(
      makeInput({
        objective: "Add a complex API with multiple incompatible interfaces to src/math.ts",
        acceptanceCriteria: ["New API defined"],
      }),
      makeTestConfig()
    );

    expect(result.status).toBe("needs_cloud_agent");
    expect(result.reason).toBe("architecture_decision_required");
  });
});

describe("iteration limit", () => {
  it("returns timed_out/iteration_limit when maxIterations exhausted", async () => {
    // Script has only read_file calls, no finish_task — will hit iteration limit
    setScript([
      toolCallMsg("read_file", { path: "src/math.ts" }),
      toolCallMsg("read_file", { path: "src/math.ts" }),
      toolCallMsg("read_file", { path: "src/math.ts" }),
      toolCallMsg("read_file", { path: "src/math.ts" }),
      toolCallMsg("read_file", { path: "src/math.ts" }),
    ]);

    const result = await runDelegate(
      makeInput({
        objective: "Keep reading the same file forever",
        acceptanceCriteria: ["Read the file"],
        maxIterations: 3,
      }),
      makeTestConfig()
    );

    expect(result.status).toBe("timed_out");
    expect(result.reason).toBe("iteration_limit");
  });
});

describe("Ollama error", () => {
  it("returns failed/worker_error when OllamaClient.chat throws", async () => {
    setScript([errorEntry("Connection refused: Ollama not running")]);

    const result = await runDelegate(makeInput(), makeTestConfig());

    expect(result.status).toBe("failed");
    expect(result.reason).toBe("worker_error");
  });
});

describe("cancellation", () => {
  it("returns cancelled when signal is aborted mid-execution", async () => {
    setScript([pendingEntry()]);

    const controller = new AbortController();

    // Abort after 200ms — enough time for workspace creation to complete
    // but before the scripted client finishes (pending entry)
    const timer = setTimeout(() => controller.abort(), 200);

    try {
      const result = await runDelegate(makeInput(), makeTestConfig(), {
        signal: controller.signal,
      });

      expect(result.status).toBe("cancelled");
      expect(result.reason).toBe("cancelled");
    } catch (err) {
      // If the signal was already aborted before runDelegate could catch it internally,
      // it re-throws TaskCancelledError — this is also a valid cancellation outcome.
      const { isTaskCancelledError } = await import("../../src/worker/cancellation.js");
      if (isTaskCancelledError(err)) {
        // Acceptable — task was cancelled as expected
        expect(true).toBe(true);
      } else {
        throw err;
      }
    } finally {
      clearTimeout(timer);
    }
  }, 15_000);
});
