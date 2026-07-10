import { describe, it, expect } from "vitest";
import { compactResult, makeRejectedResult, makeFailedResult } from "../../src/worker/result.js";
import { type ImplementationResult } from "../../src/worker/session.js";

function makeResult(overrides: Partial<ImplementationResult> = {}): ImplementationResult {
  return {
    status: "completed",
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
});

describe("makeRejectedResult", () => {
  it("has rejected status", () => {
    const r = makeRejectedResult("too ambiguous");
    expect(r.status).toBe("rejected");
    expect(r.summary).toBe("too ambiguous");
  });
});

describe("makeFailedResult", () => {
  it("has failed status", () => {
    const r = makeFailedResult("crash");
    expect(r.status).toBe("failed");
  });
});
