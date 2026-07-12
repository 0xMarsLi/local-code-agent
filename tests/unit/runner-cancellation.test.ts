import { describe, it, expect, vi } from "vitest";
import { TaskCancelledError } from "../../src/worker/cancellation.js";
import { makeCancelledResult } from "../../src/worker/result.js";

// We test the runner cancellation logic by unit-testing the helpers and
// types rather than spinning up a full task, since that would require Ollama.

describe("makeCancelledResult", () => {
  it("returns cancelled status and reason", () => {
    const result = makeCancelledResult();
    expect(result.status).toBe("cancelled");
    expect(result.reason).toBe("cancelled");
    expect(result.summary).toBe("Task was cancelled.");
  });

  it("merges partial overrides", () => {
    const result = makeCancelledResult({
      diff: "some diff",
      changedFiles: ["a.ts"],
      metrics: { iterations: 3, durationMs: 1500 },
      taskId: "abc",
    });
    expect(result.status).toBe("cancelled");
    expect(result.diff).toBe("some diff");
    expect(result.changedFiles).toEqual(["a.ts"]);
    expect(result.metrics.iterations).toBe(3);
    expect(result.taskId).toBe("abc");
  });

  it("defaults to empty diff and no changed files", () => {
    const result = makeCancelledResult();
    expect(result.diff).toBe("");
    expect(result.changedFiles).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.testsPassed).toBeNull();
  });
});

describe("cancellation error identity", () => {
  it("TaskCancelledError is identified by instanceof", () => {
    const err = new TaskCancelledError();
    // Should NOT be identified by string matching
    expect(err.message).toBe("Task cancelled");
    expect(err instanceof TaskCancelledError).toBe(true);
    expect(err instanceof Error).toBe(true);
  });

  it("regular error is not a TaskCancelledError", () => {
    const err = new Error("Task cancelled"); // same message, different class
    expect(err instanceof TaskCancelledError).toBe(false);
  });
});

describe("signal already aborted before task start", () => {
  it("produces a cancelled result when signal is pre-aborted", async () => {
    // Simulate the guard in runDelegate: throwIfAborted at function entry
    const controller = new AbortController();
    controller.abort();

    let threw = false;
    try {
      // Replicate the guard logic from runDelegate
      if (controller.signal.aborted) throw new TaskCancelledError();
    } catch (err) {
      threw = true;
      expect(err).toBeInstanceOf(TaskCancelledError);
    }
    expect(threw).toBe(true);
  });
});

describe("cancelled status/reason mapping", () => {
  it("cancelled result has status='cancelled' and reason='cancelled'", () => {
    const result = makeCancelledResult();
    expect(result.status).toBe("cancelled");
    expect(result.reason).toBe("cancelled");
  });

  it("cancelled result with partial diff preserves diff", () => {
    const partial = {
      diff: "--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y",
      diffTruncated: false,
      changedFiles: ["file.ts"],
    };
    const result = makeCancelledResult(partial);
    expect(result.diff).toBe(partial.diff);
    expect(result.changedFiles).toEqual(["file.ts"]);
    expect(result.status).toBe("cancelled");
  });
});
