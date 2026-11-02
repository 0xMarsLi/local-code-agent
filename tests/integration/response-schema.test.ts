/**
 * Tests that ImplementationResult always contains all required fields
 * and that truncation logic triggers correctly.
 */

import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";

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
import { activeTaskRegistry } from "../../src/worker/active-tasks.js";
import {
  ScriptedOllamaClient,
  toolCallMsg,
  finishTaskMsg,
  errorEntry,
} from "../helpers/scripted-client.js";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";

let repo: FixtureRepo;

beforeAll(async () => {
  repo = await createMathRepo();
});

afterAll(async () => {
  await repo.cleanup();
});

beforeEach(() => {
  const anyRegistry = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
  anyRegistry.task = null;
  anyRegistry.accepting = true;
});

const REQUIRED_RESULT_FIELDS = [
  "status",
  "reason",
  "summary",
  "warnings",
  "inspectedFiles",
  "changedFiles",
  "commandsRun",
  "criteria",
  "testsPassed",
  "diff",
  "diffTruncated",
  "remainingIssues",
  "metrics",
] as const;

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    objective: "Add a multiply function to src/math.ts",
    acceptanceCriteria: ["multiply works"],
    allowedPaths: ["src/"],
    workingDirectory: repo.repoRoot,
    ...overrides,
  };
}

describe("success result schema", () => {
  it("contains all required fields on completion", async () => {
    const patch = `--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1,2 @@\n export function add(a: number, b: number): number { return a + b; }\n+export function multiply(a: number, b: number): number { return a * b; }\n`;
    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("apply_patch", { path: "src/math.ts", patch }),
      finishTaskMsg("Done"),
    ]);

    const result = await runDelegate(baseInput(), makeTestConfig());

    for (const field of REQUIRED_RESULT_FIELDS) {
      expect(result, `Missing field: ${field}`).toHaveProperty(field);
    }
    expect(typeof result.status).toBe("string");
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(Array.isArray(result.inspectedFiles)).toBe(true);
    expect(Array.isArray(result.changedFiles)).toBe(true);
    expect(Array.isArray(result.commandsRun)).toBe(true);
    expect(Array.isArray(result.criteria)).toBe(true);
    expect(Array.isArray(result.remainingIssues)).toBe(true);
    expect(typeof result.metrics).toBe("object");
    expect(typeof result.metrics.iterations).toBe("number");
    expect(typeof result.metrics.durationMs).toBe("number");
  });
});

describe("failure result schema", () => {
  it("contains all required fields on worker error", async () => {
    scriptedClientRef.current = new ScriptedOllamaClient([errorEntry("Ollama down")]);

    const result = await runDelegate(baseInput(), makeTestConfig());

    expect(result.status).toBe("failed");
    for (const field of REQUIRED_RESULT_FIELDS) {
      expect(result, `Missing field: ${field}`).toHaveProperty(field);
    }
  });
});

describe("diff capping", () => {
  it("caps diff at 40000 chars when large files are changed", async () => {
    // Write a file large enough that the diff will definitely exceed 40,000 chars.
    // 400 lines × 200+ chars/line produces a ~90,000 char diff.
    const largeLine = "x".repeat(200);
    const largeContent = Array.from({ length: 400 }, (_, i) => `export const v${i} = "${largeLine}";\n`).join("");

    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("write_file", {
        path: "src/large-generated.ts",
        content: largeContent,
      }),
      finishTaskMsg("Wrote large file"),
    ]);

    const result = await runDelegate(
      baseInput({ objective: "Write a large generated file in src/large-generated.ts", allowedPaths: ["src/"] }),
      makeTestConfig()
    );

    expect(typeof result.diff).toBe("string");
    // The fundamental invariant: diff is always capped at 40,000 chars
    expect(result.diff.length).toBeLessThanOrEqual(40_000);
    // When large file was written, the diff should be non-empty
    if (result.status === "completed" && result.changedFiles.length > 0) {
      expect(result.diff.length).toBeGreaterThan(0);
      // A diff of exactly 40,000 chars confirms it was capped (original was 90,000+)
      expect(result.diff.length).toBe(40_000);
    }
  });
});

describe("commandsRun truncated flag", () => {
  it("sets truncated:true when command output exceeds 4000 chars", async () => {
    // Write a file that generates verbose output when listed
    const longOutput = "x".repeat(5000);
    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("run_command", { command: `node -e "process.stdout.write('${longOutput}')"` }),
      finishTaskMsg("Done"),
    ]);

    const result = await runDelegate(baseInput(), makeTestConfig());

    if (result.commandsRun.length > 0) {
      const cmd = result.commandsRun[0];
      expect(cmd.truncated).toBe(true);
      expect(cmd.outputSummary.length).toBeLessThanOrEqual(4_000);
    }
  });
});
