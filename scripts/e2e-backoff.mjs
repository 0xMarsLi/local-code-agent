import { runDelegate } from "../dist/worker/runner.js";
import { loadConfig } from "../dist/config/store.js";

const config = await loadConfig();

const result = await runDelegate(
  {
    task: "Fix the backoff function: add a maxDelayMs parameter (default 30000) that caps the computed delay. The function must never return more than maxDelayMs.",
    plan: [
      "Read src/backoff.ts to understand the current implementation",
      "Add a maxDelayMs parameter with default 30000",
      "Cap the returned value with Math.min(delay + jitter, maxDelayMs)",
      "Run the test suite to verify correctness",
    ],
    acceptanceCriteria: [
      "backoff(100, 100) returns at most 30000",
      "backoff(0, 100) still returns ~100ms",
      "npm test passes",
    ],
    verificationCommands: ["npm test"],
    workingDirectory: "/Users/mars/Documents/workspace/mars/local-code-agent/tests/fixtures/backoff-repo",
    maxIterations: 8,
  },
  config
);

console.log("\n=== RESULT ===");
console.log("status:", result.status);
console.log("summary:", result.summary);
console.log("changed:", result.changedFiles);
console.log("testsPassed:", result.testsPassed);
console.log("iterations:", result.metrics.iterations, "duration:", Math.round(result.metrics.durationMs / 1000) + "s");
if (result.taskLogPath) console.log("log:", result.taskLogPath);
if (result.diff) {
  console.log("\n=== DIFF ===");
  console.log(result.diff.slice(0, 2000));
}
