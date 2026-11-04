import { describe, expect, it } from "vitest";
import { compactResult } from "../../src/worker/result.js";
import { toGitStyleDiff } from "../../src/repository/workspace.js";
import type { ImplementationResult } from "../../src/worker/session.js";

const base = (commandsRun: ImplementationResult["commandsRun"]): ImplementationResult => ({
  status: "completed", reason: "completed", summary: "s", warnings: [], inspectedFiles: [], changedFiles: [],
  commandsRun, criteria: [], testsPassed: true, diff: "", diffTruncated: false, remainingIssues: [],
  metrics: { iterations: 1, durationMs: 1 },
} as ImplementationResult);

describe("result size", () => {
  it("keeps only the tail of passing command output, the head of failing output", () => {
    const out = "line\n".repeat(400) + "# pass 4\n# fail 0";
    const r = compactResult(base([
      { command: "ok", exitCode: 0, durationMs: 1, outputSummary: out, truncated: false },
      { command: "bad", exitCode: 1, durationMs: 1, outputSummary: "Error: boom\n" + out, truncated: false },
    ]));
    expect(r.commandsRun[0]!.outputSummary.length).toBeLessThanOrEqual(301);
    expect(r.commandsRun[0]!.outputSummary).toContain("# fail 0");
    expect(r.commandsRun[1]!.outputSummary.startsWith("Error: boom")).toBe(true);
  });

  it("rewrites diff headers to git form: no temp paths or timestamps", () => {
    const b = "/var/folders/x/T/lca-1/baseline", w = "/var/folders/x/T/lca-1/workspace";
    const raw = `diff -ruN --no-dereference --exclude=.git ${b}/src/a.js ${w}/src/a.js\n--- ${b}/src/a.js\t2026-11-04 00:04:01\n+++ ${w}/src/a.js\t2026-11-04 00:04:35\n@@ -1 +1 @@\n-x\n+y`;
    const d = toGitStyleDiff(raw, b, w);
    expect(d).toBe("diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-x\n+y");
  });
});
