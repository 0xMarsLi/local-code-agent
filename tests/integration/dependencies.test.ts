/**
 * A repo whose tests import an installed package. node_modules is gitignored, so before the
 * workspace linked it, the supervisor's `npm test` failed in every real Node project with
 * ERR_MODULE_NOT_FOUND / "command not found" while the fixture repos (no deps) passed.
 * This runs the whole path: workspace → worker → sandboxed verification.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";

const { scriptedClientRef } = vi.hoisted(() => ({ scriptedClientRef: { current: null as unknown } }));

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
import { makeTestConfig } from "../helpers/make-test-config.js";

let repoRoot: string;

beforeAll(async () => {
  repoRoot = await mkdtemp(join(tmpdir(), "lca-deps-"));
  await mkdir(join(repoRoot, "src"));
  await mkdir(join(repoRoot, "test"));
  // An "installed" dependency, gitignored like a real one.
  await mkdir(join(repoRoot, "node_modules", "tiny-sum"), { recursive: true });
  await writeFile(join(repoRoot, "node_modules", "tiny-sum", "package.json"), JSON.stringify({ name: "tiny-sum", main: "index.js" }));
  await writeFile(join(repoRoot, "node_modules", "tiny-sum", "index.js"), "module.exports = (a, b) => a + b;\n");
  await writeFile(join(repoRoot, ".gitignore"), "node_modules/\n");
  await writeFile(join(repoRoot, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  await writeFile(join(repoRoot, "src", "calc.js"), "const sum = require('tiny-sum');\nexports.add = sum;\n");
  await writeFile(
    join(repoRoot, "test", "calc.test.js"),
    "const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../src/calc.js');\ntest('add', () => assert.strictEqual(add(2, 3), 5));\n",
  );
  await execa("git", ["init", "-q", "--initial-branch=main"], { cwd: repoRoot });
  await execa("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"], { cwd: repoRoot });
  await execa("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], { cwd: repoRoot });
});

afterAll(async () => {
  await rm(repoRoot, { recursive: true, force: true });
});

describe("tests that need installed dependencies", () => {
  it("pass inside the workspace, under the sandbox", async () => {
    const anyRegistry = activeTaskRegistry as unknown as { task: unknown; accepting: boolean };
    anyRegistry.task = null;
    anyRegistry.accepting = true;

    const patch =
      "--- a/src/calc.js\n+++ b/src/calc.js\n@@ -1,2 +1,3 @@\n const sum = require('tiny-sum');\n exports.add = sum;\n+exports.double = (x) => sum(x, x);\n";
    scriptedClientRef.current = new ScriptedOllamaClient([
      toolCallMsg("run_command", { command: "npm test" }),
      toolCallMsg("apply_patch", { path: "src/calc.js", patch }),
      finishTaskMsg("Added double"),
    ]);

    const result = await runDelegate(
      {
        objective: "Add double() to src/calc.js",
        acceptanceCriteria: ["double exists", "tests pass"],
        allowedPaths: ["src/"],
        verificationCommands: ["npm test"],
        workingDirectory: repoRoot,
      },
      makeTestConfig(),
    );

    // The worker's own test run (before the patch) found the dependency too.
    expect(result.commandsRun[0]?.exitCode).toBe(0);
    expect(result.status).toBe("completed");
    expect(result.testsPassed).toBe(true);
    expect(result.changedFiles).toEqual(["src/calc.js"]);
  });
});
