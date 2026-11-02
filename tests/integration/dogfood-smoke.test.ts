/**
 * Automated dogfood smoke test.
 * Runs runDelegate end-to-end with a fake client against a real fixture repo
 * to verify that the full path (workspace, policy, tools, verification) returns
 * status: completed without touching Ollama or real hardware.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

const { scriptedClientRef } = vi.hoisted(() => {
  const scriptedClientRef: { current: unknown } = { current: null };
  return { scriptedClientRef };
});

vi.mock("../../src/ollama/client.js", () => ({
  OllamaClient: vi.fn().mockImplementation(() => scriptedClientRef.current),
}));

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
import { createDogfoodRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";

let repo: FixtureRepo;

beforeAll(async () => {
  repo = await createDogfoodRepo();
});

afterAll(async () => {
  await repo.cleanup();
});

function resetRegistry() {
  const r = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
  r.task = null;
  r.accepting = true;
}

describe("dogfood smoke: add multiply function", () => {
  it("returns status: completed after applying patch and running tests", async () => {
    resetRegistry();

    const patch = `--- a/src/math.js
+++ b/src/math.js
@@ -1,3 +1,7 @@
 export function add(a, b) {
   return a + b;
 }
+
+export function multiply(a, b) {
+  return a * b;
+}
`;

    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("list_files", { directory: "src" }),
      toolCallMsg("read_file", { path: "src/math.js" }),
      toolCallMsg("apply_patch", { path: "src/math.js", patch }),
      toolCallMsg("run_command", { command: "npm test" }),
      finishTaskMsg("Added multiply(a,b) using same style as add().", []),
    ]);

    const result = await runDelegate(
      {
        objective: "Add a multiply(a, b) function to src/math.js using the same style as add().",
        acceptanceCriteria: [
          "multiply(2, 3) returns 6",
          "add behavior is unchanged",
          "all tests pass",
        ],
        allowedPaths: ["src/", "test/"],
        verificationCommands: ["npm test"],
        workingDirectory: repo.repoRoot,
      },
      makeTestConfig()
    );

    expect(result.status).toBe("completed");
    expect(result.reason).toBe("completed");
    expect(result.changedFiles).toContain("src/math.js");
    expect(result.diff).toContain("multiply");
  });
});
