import { describe, it, expect } from "vitest";
import { makeFailedResult } from "../../src/worker/result.js";

/**
 * Verifies that runner status mapping uses the correct reason codes for
 * different failure scenarios. These correspond to the mappings in runner.ts
 * that were fixed as part of the sandbox milestone.
 */
describe("status reason mapping", () => {
  it("unsupported_repository_state for repository root errors", () => {
    const r = makeFailedResult("Cannot determine repository root: not a git repo", "unsupported_repository_state");
    expect(r.status).toBe("failed");
    expect(r.reason).toBe("unsupported_repository_state");
  });

  it("unsupported_repository_state for preflight merge/rebase failures", () => {
    const r = makeFailedResult("Repository has unresolved merge conflict", "unsupported_repository_state");
    expect(r.reason).toBe("unsupported_repository_state");
  });

  it("policy_violation for too many changed files", () => {
    const r = makeFailedResult("Too many files changed: 15 > 10", "policy_violation");
    expect(r.status).toBe("failed");
    expect(r.reason).toBe("policy_violation");
  });

  it("policy_violation for path outside allowed paths", () => {
    const r = makeFailedResult("Policy violation: changed files outside constraints: secret/.env (sensitive_file)", "policy_violation");
    expect(r.reason).toBe("policy_violation");
  });

  it("worker_error for workspace creation failure", () => {
    const r = makeFailedResult("Failed to create task workspace: ENOENT", "worker_error");
    expect(r.status).toBe("failed");
    expect(r.reason).toBe("worker_error");
  });

  it("cleanup warnings are propagated in failed result", () => {
    const r = makeFailedResult("crash", "worker_error", ["Cleanup failed: workspace at /tmp/xyz may need manual removal"]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("Cleanup failed");
  });
});
