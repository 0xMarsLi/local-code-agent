#!/usr/bin/env node
/**
 * Dogfood runner — execute a delegate_implementation task against a real repo
 * without applying changes back to the source tree.
 *
 * Usage:
 *   node scripts/dogfood.mjs --repo <path> --task <task.json>
 *   node scripts/dogfood.mjs --repo <path> --task <task.json> --fake-model [--script <script.json>]
 *
 * --fake-model: deterministic local development smoke test; does not call Ollama.
 *               Uses a scripted client injected via WorkerRuntimeDeps.
 * default:      real configured Ollama model + hardware readiness check.
 *
 * The source workspace is never modified. The diff is displayed but not applied.
 */

import { readFile, access, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { execa } from "../node_modules/execa/index.js";

const { values: args } = parseArgs({
  options: {
    repo: { type: "string" },
    task: { type: "string" },
    "fake-model": { type: "boolean", default: false },
    "smoke": { type: "boolean", default: false },
    script: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: false,
  strict: false,
});

if (args.help) {
  console.log(`
Usage: node scripts/dogfood.mjs --repo <path> --task <task.json> [options]
       node scripts/dogfood.mjs --smoke --fake-model   # run built-in smoke test

Options:
  --repo          Path to the repository to run the task against
  --task          Path to a JSON file with task definition
  --fake-model    Use a scripted fake client instead of real Ollama
  --smoke         Create a fresh temp repo and run a built-in multiply task
  --script        (with --fake-model) Path to script JSON for custom sequence
  -h, --help      Show this help
`);
  process.exit(0);
}

// ─── Smoke mode: create a temp dogfood repo ────────────────────────────────────

let smokeRepoPath;
let smokeTaskPath;

if (args.smoke) {
  const repoRoot = await mkdtemp(join(tmpdir(), "lca-dogfood-"));
  smokeRepoPath = repoRoot;

  await mkdir(join(repoRoot, "src"), { recursive: true });
  await mkdir(join(repoRoot, "test"), { recursive: true });

  await writeFile(
    join(repoRoot, "package.json"),
    JSON.stringify({ scripts: { test: "node --test" }, type: "module" }, null, 2)
  );

  await writeFile(
    join(repoRoot, "src", "math.js"),
    "export function add(a, b) {\n  return a + b;\n}\n"
  );

  await writeFile(
    join(repoRoot, "test", "math.test.js"),
    `import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { add } from "../src/math.js";

describe("add", () => {
  it("returns sum", () => assert.strictEqual(add(2, 3), 5));
});
`
  );

  await writeFile(join(repoRoot, ".gitignore"), "node_modules/\n");

  // git init + commit
  await execa("git", ["init"], { cwd: repoRoot, reject: false });
  await execa("git", ["config", "user.email", "test@test.com"], { cwd: repoRoot });
  await execa("git", ["config", "user.name", "Test"], { cwd: repoRoot });
  await execa("git", ["add", "-A"], { cwd: repoRoot });
  await execa("git", ["commit", "-m", "initial"], { cwd: repoRoot });

  // Write task JSON
  const taskJson = {
    objective: "Add a multiply(a, b) function using the existing style.",
    acceptanceCriteria: [
      "multiply(2, 3) returns 6",
      "add behavior is unchanged",
      "all tests pass"
    ],
    allowedPaths: ["src/**", "test/**"],
    verificationCommands: ["npm test"],
    workingDirectory: repoRoot,
  };

  smokeTaskPath = join(tmpdir(), `lca-dogfood-task-${Date.now()}.json`);
  await writeFile(smokeTaskPath, JSON.stringify(taskJson, null, 2));

  args.repo = repoRoot;
  args.task = smokeTaskPath;
  if (!args["fake-model"]) {
    args["fake-model"] = true; // default smoke to fake model
  }

  console.log(`Smoke repo: ${repoRoot}`);
}

if (!args.repo) {
  console.error("Error: --repo is required (or use --smoke)");
  process.exit(1);
}

if (!args.task) {
  console.error("Error: --task is required (or use --smoke)");
  process.exit(1);
}

const repoPath = resolve(args.repo);
const taskPath = resolve(args.task);

try { await access(repoPath); } catch {
  console.error(`Error: repo path does not exist: ${repoPath}`);
  process.exit(1);
}

try { await access(taskPath); } catch {
  console.error(`Error: task file does not exist: ${taskPath}`);
  process.exit(1);
}

let taskDef;
try {
  taskDef = JSON.parse(await readFile(taskPath, "utf-8"));
} catch (err) {
  console.error(`Error: failed to parse task JSON: ${err.message}`);
  process.exit(1);
}

for (const field of ["objective", "acceptanceCriteria", "allowedPaths"]) {
  if (!taskDef[field]) {
    console.error(`Error: task JSON missing required field: ${field}`);
    process.exit(1);
  }
}

if (!taskDef.workingDirectory) {
  taskDef.workingDirectory = repoPath;
}

// ─── Cancellation ─────────────────────────────────────────────────────────────

const controller = new AbortController();
let shutdownRequested = false;

process.once("SIGINT", () => {
  if (shutdownRequested) { console.log("\nForce exiting..."); process.exit(1); }
  shutdownRequested = true;
  console.log("\nCancelling task (Ctrl+C again to force exit)...");
  controller.abort();
});

// ─── Dynamic imports ──────────────────────────────────────────────────────────

const { runDelegate, makeProductionDeps } = await import("../dist/worker/runner.js");
const { loadConfig } = await import("../dist/config/store.js");

let config;
try {
  config = await loadConfig();
} catch (err) {
  console.error(`Error: failed to load config: ${err.message}`);
  console.error("Run: local-slm-agent init");
  process.exit(1);
}

// ─── Runtime deps ─────────────────────────────────────────────────────────────

let runtimeDeps;

if (args["fake-model"]) {
  console.log("⚠  Using fake model (scripted client — Ollama not required)");

  // Build scripted tool-call sequence
  const makeMsg = (name, args_) => ({
    type: "message",
    message: {
      role: "assistant",
      content: "",
      tool_calls: [{ type: "function", function: { name, arguments: args_ } }],
    },
  });

  let scriptEntries;

  if (args.script) {
    const scriptDef = JSON.parse(await readFile(resolve(args.script), "utf-8"));
    scriptEntries = (scriptDef.entries ?? []).map((e) => {
      if (e.type === "finish_task") return makeMsg("finish_task", { summary: e.summary ?? "Done", knownLimitations: [] });
      if (e.type === "tool_call") return makeMsg(e.name, e.args ?? {});
      return e;
    });
    if (scriptEntries.length === 0) {
      scriptEntries = [makeMsg("finish_task", { summary: "No-op", knownLimitations: [] })];
    }
  } else if (args.smoke) {
    // Smoke: realistic sequence — list, read, patch, run, finish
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
    scriptEntries = [
      makeMsg("list_files", { directory: "src" }),
      makeMsg("read_file", { path: "src/math.js" }),
      makeMsg("apply_patch", { path: "src/math.js", patch }),
      makeMsg("run_command", { command: "npm test" }),
      makeMsg("finish_task", { summary: "Added multiply(a,b) using same style as add().", knownLimitations: [] }),
    ];
  } else {
    scriptEntries = [makeMsg("finish_task", { summary: "Fake model: acknowledged (no implementation).", knownLimitations: [] })];
  }

  let index = 0;
  const fakeClient = {
    async isAvailable() { return true; },
    async getLoadedModels() { return []; },
    async listModels() { return ["fake-model"]; },
    async chat(params) {
      const entry = scriptEntries[index];
      if (!entry) throw new Error(`Script exhausted after ${index} calls`);
      index++;
      if (params.signal?.aborted) {
        const { TaskCancelledError } = await import("../dist/worker/cancellation.js");
        throw new TaskCancelledError();
      }
      return { message: entry.message, metrics: {} };
    },
  };

  runtimeDeps = {
    client: fakeClient,
    async checkRuntimeReadiness() { return { ready: true }; },
  };
} else {
  runtimeDeps = makeProductionDeps(config);
}

// ─── Run ──────────────────────────────────────────────────────────────────────

console.log("─".repeat(60));
console.log("Local Code Agent — Dogfood Runner");
console.log("─".repeat(60));
console.log(`Repo:      ${repoPath}`);
console.log(`Model:     ${args["fake-model"] ? "fake (scripted)" : config.model?.ollamaModel ?? "configured"}`);
console.log(`Objective: ${taskDef.objective.slice(0, 120)}`);
console.log("─".repeat(60));
console.log();

const startMs = Date.now();

let result;
try {
  result = await runDelegate(taskDef, config, { signal: controller.signal, deps: runtimeDeps });
} catch (err) {
  console.error(`Fatal error: ${err.message}`);
  process.exit(1);
}

const durationMs = Date.now() - startMs;

// ─── Report ───────────────────────────────────────────────────────────────────

console.log();
console.log("═".repeat(60));
console.log("RESULT");
console.log("═".repeat(60));
console.log(`Status:         ${result.status}`);
console.log(`Reason:         ${result.reason}`);
console.log(`Summary:        ${result.summary.slice(0, 200)}`);
console.log(`Duration:       ${(durationMs / 1000).toFixed(1)}s`);
console.log(`Iterations:     ${result.metrics.iterations}`);
console.log();

if (result.changedFiles.length > 0) {
  console.log("Changed files:");
  for (const f of result.changedFiles) console.log(`  + ${f}`);
  console.log();
}

if (result.commandsRun.length > 0) {
  console.log("Commands run:");
  for (const cmd of result.commandsRun) {
    const icon = cmd.exitCode === 0 ? "✓" : "✗";
    console.log(`  ${icon} [exit ${cmd.exitCode ?? "?"}] ${cmd.command}`);
    if (cmd.outputSummary) {
      const preview = cmd.outputSummary.slice(0, 200).replace(/\n/g, "\n    ");
      console.log(`    ${preview}${cmd.truncated ? "\n    [truncated]" : ""}`);
    }
  }
  console.log();
}

if (result.criteria.length > 0) {
  console.log("Acceptance criteria:");
  for (const c of result.criteria) {
    const icon = c.status === "passed" ? "✓" : c.status === "failed" ? "✗" : "?";
    console.log(`  ${icon} [${c.status}] ${c.criterion}`);
  }
  console.log();
}

if (result.diff) {
  const MAX_DIFF_DISPLAY = 3000;
  const truncated = result.diff.length > MAX_DIFF_DISPLAY;
  console.log("Diff (compact):");
  console.log(result.diff.slice(0, MAX_DIFF_DISPLAY));
  if (truncated) console.log(`  ... [${result.diff.length} chars total]`);
  console.log();
}

if (result.taskLogPath) {
  console.log(`Task log: ${result.taskLogPath}`);
  console.log();
}

if (result.warnings.length > 0) {
  console.log("Warnings:");
  for (const w of result.warnings) console.log(`  ⚠  ${w}`);
  console.log();
}

console.log("─".repeat(60));
console.log("⚠  Source workspace not modified");
console.log("─".repeat(60));

// Cleanup smoke repo
if (smokeRepoPath) {
  await rm(smokeRepoPath, { recursive: true, force: true }).catch(() => undefined);
}
if (smokeTaskPath) {
  await rm(smokeTaskPath, { force: true }).catch(() => undefined);
}
