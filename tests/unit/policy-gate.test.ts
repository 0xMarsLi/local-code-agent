import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateFinalChanges } from "../../src/repository/policy-gate.js";

describe("validateFinalChanges", () => {
  let workspaceRoot: string;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "policy-gate-test-"));
    await mkdir(join(workspaceRoot, "src"), { recursive: true });
    await mkdir(join(workspaceRoot, "tests"), { recursive: true });
    await mkdir(join(workspaceRoot, "secret"), { recursive: true });
    await writeFile(join(workspaceRoot, "src", "index.ts"), "export const x = 1;");
    await writeFile(join(workspaceRoot, "tests", "index.test.ts"), "test('x', () => {})");
    await writeFile(join(workspaceRoot, "secret", "creds.json"), "{}");
  });

  afterEach(async () => {
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it("passes when all changed files are within allowedPaths", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "tests/index.test.ts"],
      workspaceRoot,
      allowedPaths: ["src", "tests"],
      forbiddenPaths: [],
      denySensitiveFiles: true,
    });
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it("fails when a changed file is outside allowedPaths", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "secret/creds.json"],
      workspaceRoot,
      allowedPaths: ["src"],
      forbiddenPaths: [],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(false);
    const violation = result.violations.find((v) => v.path === "secret/creds.json");
    expect(violation?.reason).toBe("outside_allowed_paths");
  });

  it("fails when a changed file is in a forbidden path", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "secret/creds.json"],
      workspaceRoot,
      allowedPaths: ["src", "secret"],
      forbiddenPaths: ["secret"],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(false);
    const violation = result.violations.find((v) => v.path === "secret/creds.json");
    expect(violation?.reason).toBe("forbidden_path");
  });

  it("fails when a changed file matches sensitive file patterns", async () => {
    await mkdir(join(workspaceRoot, "config"), { recursive: true });
    await writeFile(join(workspaceRoot, "config", ".env"), "SECRET=abc");
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "config/.env"],
      workspaceRoot,
      allowedPaths: ["src", "config"],
      forbiddenPaths: [],
      denySensitiveFiles: true,
    });
    expect(result.ok).toBe(false);
    const violation = result.violations.find((v) => v.path === "config/.env");
    expect(violation?.reason).toBe("sensitive_file");
  });

  it("allows sensitive files when denySensitiveFiles is false", async () => {
    await mkdir(join(workspaceRoot, "config"), { recursive: true });
    await writeFile(join(workspaceRoot, "config", ".env"), "SECRET=abc");
    const result = await validateFinalChanges({
      changedFiles: ["config/.env"],
      workspaceRoot,
      allowedPaths: ["config"],
      forbiddenPaths: [],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(true);
  });

  it("blocks traversal attempts (../ in path)", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["../outside-repo.ts"],
      workspaceRoot,
      allowedPaths: [],
      forbiddenPaths: [],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(false);
    const violation = result.violations.find((v) => v.path === "../outside-repo.ts");
    expect(violation?.reason).toBe("traversal");
  });

  it("passes when no files are changed", async () => {
    const result = await validateFinalChanges({
      changedFiles: [],
      workspaceRoot,
      allowedPaths: ["src"],
      forbiddenPaths: [],
      denySensitiveFiles: true,
    });
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it("passes when allowedPaths is empty (no restriction)", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "tests/index.test.ts"],
      workspaceRoot,
      allowedPaths: [],
      forbiddenPaths: [],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(true);
  });

  it("supports glob-like allowedPaths with /**", async () => {
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts"],
      workspaceRoot,
      allowedPaths: ["src/**"],
      forbiddenPaths: [],
      denySensitiveFiles: false,
    });
    expect(result.ok).toBe(true);
  });

  it("reports multiple violations in one pass", async () => {
    await mkdir(join(workspaceRoot, "config"), { recursive: true });
    await writeFile(join(workspaceRoot, "config", ".env"), "SECRET=abc");
    const result = await validateFinalChanges({
      changedFiles: ["src/index.ts", "config/.env", "secret/creds.json"],
      workspaceRoot,
      allowedPaths: ["src"],
      forbiddenPaths: [],
      denySensitiveFiles: true,
    });
    expect(result.ok).toBe(false);
    expect(result.violations.length).toBeGreaterThanOrEqual(2);
  });

  it("detects .pem files as sensitive", async () => {
    await mkdir(join(workspaceRoot, "certs"), { recursive: true });
    await writeFile(join(workspaceRoot, "certs", "server.pem"), "-----BEGIN CERT-----");
    const result = await validateFinalChanges({
      changedFiles: ["certs/server.pem"],
      workspaceRoot,
      allowedPaths: ["certs"],
      forbiddenPaths: [],
      denySensitiveFiles: true,
    });
    expect(result.ok).toBe(false);
    expect(result.violations[0].reason).toBe("sensitive_file");
  });
});
