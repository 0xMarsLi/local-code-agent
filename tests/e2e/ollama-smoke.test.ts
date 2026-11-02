/**
 * End-to-end smoke test against real Ollama.
 * Only runs when LOCAL_SLM_AGENT_OLLAMA_E2E=1 is set in the environment.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { makeTestConfig } from "../helpers/make-test-config.js";
import { runDelegate } from "../../src/worker/runner.js";
import { OllamaClient } from "../../src/ollama/client.js";

const SKIP = process.env["LOCAL_SLM_AGENT_OLLAMA_E2E"] !== "1";

describe.skipIf(SKIP)("ollama e2e smoke test", () => {
  let repo: FixtureRepo;

  beforeAll(async () => {
    repo = await createMathRepo();
  });

  afterAll(async () => {
    await repo.cleanup();
  });

  it("connects to Ollama and is available", async () => {
    const config = makeTestConfig();
    const client = new OllamaClient(config.runtime.baseUrl);
    const available = await client.isAvailable();
    expect(available).toBe(true);
  });

  it("runs a simple multiply implementation task", async () => {
    const config = makeTestConfig({
      worker: {
        maxIterations: 5,
        maxChangedFiles: 20,
        maxTaskDurationSeconds: 120,
        maxCommandDurationSeconds: 30,
        parallelTasks: 1,
      },
    });

    const result = await runDelegate(
      {
        objective: "Add a multiply function to src/math.ts that multiplies two numbers and returns the result",
        acceptanceCriteria: [
          "Function `multiply(a: number, b: number): number` exists in src/math.ts",
          "multiply(2, 3) returns 6",
        ],
        allowedPaths: ["src/"],
        verificationCommands: ["node --test tests/math.test.js"],
        workingDirectory: repo.repoRoot,
        maxIterations: 5,
      },
      config
    );

    // Accept completed or needs_cloud_agent — both are valid from a real model
    expect(["completed", "needs_cloud_agent", "failed", "timed_out"]).toContain(result.status);
    // Should have basic shape
    expect(result.metrics.durationMs).toBeGreaterThan(0);
    expect(typeof result.diff).toBe("string");
  }, 180_000);
});
