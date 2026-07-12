import { describe, it, expect } from "vitest";
import { compactResult, makeInvalidInputResult, makeNeedsCloudAgentResult, makeFailedResult } from "../../src/worker/result.js";
import { type ImplementationResult } from "../../src/worker/session.js";

function makeResult(overrides: Partial<ImplementationResult> = {}): ImplementationResult {
  return {
    status: "completed",
    reason: "completed",
    warnings: [],
    summary: "done",
    inspectedFiles: [],
    changedFiles: [],
    commandsRun: [],
    criteria: [],
    testsPassed: true,
    diff: "",
    diffTruncated: false,
    remainingIssues: [],
    metrics: { iterations: 1, durationMs: 100 },
    ...overrides,
  };
}

describe("compactResult", () => {
  it("truncates diff exceeding 40K chars", () => {
    const longDiff = "x".repeat(50_000);
    const r = compactResult(makeResult({ diff: longDiff }));
    expect(r.diff.length).toBe(40_000);
    expect(r.diffTruncated).toBe(true);
  });

  it("preserves diff within limit", () => {
    const r = compactResult(makeResult({ diff: "small" }));
    expect(r.diff).toBe("small");
    expect(r.diffTruncated).toBe(false);
  });

  it("caps remaining issues at 20", () => {
    const issues = Array.from({ length: 30 }, (_, i) => `issue ${i}`);
    const r = compactResult(makeResult({ remainingIssues: issues }));
    expect(r.remainingIssues.length).toBe(20);
  });

  it("passes through reason and warnings", () => {
    const r = compactResult(makeResult({ reason: "completed", warnings: ["w1", "w2"] }));
    expect(r.reason).toBe("completed");
    expect(r.warnings).toEqual(["w1", "w2"]);
  });
});

describe("makeInvalidInputResult", () => {
  it("has failed status and invalid_task reason", () => {
    const r = makeInvalidInputResult("missing required field");
    expect(r.status).toBe("failed");
    expect(r.reason).toBe("invalid_task");
    expect(r.summary).toBe("missing required field");
  });
});

describe("makeNeedsCloudAgentResult", () => {
  it("has needs_cloud_agent status with escalation reason", () => {
    const r = makeNeedsCloudAgentResult("scope_too_large", "Task is too big");
    expect(r.status).toBe("needs_cloud_agent");
    expect(r.reason).toBe("scope_too_large");
    expect(r.summary).toBe("Task is too big");
  });
});

describe("makeFailedResult", () => {
  it("has failed status with default worker_error reason", () => {
    const r = makeFailedResult("crash");
    expect(r.status).toBe("failed");
    expect(r.reason).toBe("worker_error");
  });

  it("accepts custom reason", () => {
    const r = makeFailedResult("preflight failed", "unsupported_repository_state");
    expect(r.reason).toBe("unsupported_repository_state");
  });

  it("accepts warnings", () => {
    const r = makeFailedResult("crash", "worker_error", ["warning1"]);
    expect(r.warnings).toEqual(["warning1"]);
  });
});
