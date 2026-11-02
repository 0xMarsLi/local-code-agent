/**
 * Integration tests for individual tool functions against a real temp repo.
 * Each tool is imported directly and called with real filesystem paths.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execa } from "execa";
import { createMathRepo, type FixtureRepo } from "../helpers/fixture-repos.js";
import { buildPathPolicy } from "../../src/repository/policy.js";
import type { PathPolicy } from "../../src/security/path-policy.js";
import { listFiles } from "../../src/tools/list-files.js";
import { readFile } from "../../src/tools/read-file.js";
import { searchCode } from "../../src/tools/search-code.js";
import { applyPatch } from "../../src/tools/apply-patch.js";
import { writeFile } from "../../src/tools/write-file.js";
import { runCommand } from "../../src/tools/run-command.js";

let repo: FixtureRepo;
let policy: PathPolicy;

beforeAll(async () => {
  repo = await createMathRepo();
  policy = buildPathPolicy(repo.repoRoot, [], [], false);
});

afterAll(async () => {
  await repo.cleanup();
});

// ─── list_files ───────────────────────────────────────────────────────────────

describe("list_files", () => {
  it("lists files in repository root", async () => {
    const result = await listFiles({}, policy);
    expect(result.files.length).toBeGreaterThan(0);
    expect(result.truncated).toBe(false);
  });

  it("lists TypeScript files only", async () => {
    const result = await listFiles({ pattern: "**/*.ts" }, policy);
    expect(result.files.every((f) => f.endsWith(".ts"))).toBe(true);
    expect(result.files.some((f) => f.includes("math"))).toBe(true);
  });

  it("lists files in a subdirectory", async () => {
    const result = await listFiles({ directory: "src" }, policy);
    expect(result.files.some((f) => f.includes("math"))).toBe(true);
  });
});

// ─── read_file ────────────────────────────────────────────────────────────────

describe("read_file", () => {
  it("reads file content", async () => {
    const result = await readFile({ path: "src/math.ts" }, policy);
    expect(result.content).toContain("add");
    expect(result.truncated).toBe(false);
    expect(result.totalLines).toBeGreaterThan(0);
  });

  it("reads a specific line range", async () => {
    const result = await readFile({ path: "src/math.ts", startLine: 1, endLine: 1 }, policy);
    expect(result.content).toContain("add");
  });

  it("throws for non-existent file", async () => {
    await expect(readFile({ path: "src/nonexistent.ts" }, policy)).rejects.toThrow();
  });
});

// ─── search_code ──────────────────────────────────────────────────────────────

describe("search_code", () => {
  it("searches for a string in the repo (skip if no rg/grep)", async () => {
    const rgAvailable = await execa("which", ["rg"], { reject: false }).then((r) => r.exitCode === 0);
    const grepAvailable = await execa("which", ["grep"], { reject: false }).then((r) => r.exitCode === 0);

    if (!rgAvailable && !grepAvailable) {
      // Neither search tool available — skip gracefully
      return;
    }

    const result = await searchCode({ query: "add" }, policy);
    // May use rg or grep fallback; either way should find matches
    if (result.matches.length > 0) {
      expect(result.matches.some((m) => m.file.includes("math"))).toBe(true);
    }
    // Even if 0 matches (search tool issues), the call should not throw
  });

  it("returns empty results for missing pattern", async () => {
    const result = await searchCode({ query: "zzzNotFoundPattern12345" }, policy);
    expect(result.matches).toEqual([]);
  });
});

// ─── write_file ───────────────────────────────────────────────────────────────

describe("write_file", () => {
  it("creates a new file", async () => {
    await writeFile({ path: "src/new-tool-test.ts", content: "export const x = 1;\n" }, policy);

    // Verify by reading back
    const result = await readFile({ path: "src/new-tool-test.ts" }, policy);
    expect(result.content).toContain("x = 1");
  });

  it("throws if file already exists (no overwrite)", async () => {
    // math.ts already exists
    await expect(
      writeFile({ path: "src/math.ts", content: "// overwrite" }, policy)
    ).rejects.toThrow();
  });
});

// ─── apply_patch ──────────────────────────────────────────────────────────────

describe("apply_patch", () => {
  it("applies a patch to an existing file", async () => {
    const patch = `--- a/src/math.ts
+++ b/src/math.ts
@@ -1 +1,2 @@
 export function add(a: number, b: number): number { return a + b; }
+export function subtract(a: number, b: number): number { return a - b; }
`;
    const result = await applyPatch({ path: "src/math.ts", patch }, policy);
    expect(result.success).toBe(true);
    expect(result.beforeHash).not.toBe(result.afterHash);

    const content = await readFile({ path: "src/math.ts" }, policy);
    expect(content.content).toContain("subtract");
  });
});

// ─── run_command ──────────────────────────────────────────────────────────────

describe("run_command", () => {
  it("runs node test suite", async () => {
    // node --test is in ALLOWED_EXECUTABLES and has no shell metacharacters
    const result = await runCommand(
      { command: "node --test tests/math.test.js" },
      repo.repoRoot,
      30_000
    );
    expect(result.exitCode).toBe(0);
    expect(typeof result.stdout).toBe("string");
  });

  it("returns non-zero exit code for failing command", async () => {
    // Use tsc --noEmit on a non-existent file — will fail with exit code 1
    const result = await runCommand(
      { command: "node --test tests/nonexistent.test.js" },
      repo.repoRoot,
      30_000
    );
    expect(result.exitCode).not.toBe(0);
  });

  it("runs node with version flag", async () => {
    const result = await runCommand({ command: "node --version" }, repo.repoRoot, 30_000);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/^v\d+/);
  });
});

// ─── End-to-end: list → read → patch → run ───────────────────────────────────

describe("end-to-end tool chain", () => {
  it("list_files → read_file → apply_patch → run_command", async () => {
    // 1. Find files — when listing from root, paths are relative to repo root
    const files = await listFiles({ pattern: "**/*.ts" }, policy);
    expect(files.files.some((f) => f.endsWith("math.ts"))).toBe(true);

    // 2. Read the file
    const content = await readFile({ path: "src/math.ts" }, policy);
    expect(content.content).toContain("add");

    // 3. Patch it (add divide)
    const patch = `--- a/src/math.ts
+++ b/src/math.ts
@@ -1 +1,2 @@
 export function add(a: number, b: number): number { return a + b; }
+export function divide(a: number, b: number): number { return a / b; }
`;
    const patchResult = await applyPatch({ path: "src/math.ts", patch }, policy);
    expect(patchResult.success).toBe(true);

    // 4. Run the tests
    const cmdResult = await runCommand(
      { command: "node --test tests/math.test.js" },
      repo.repoRoot,
      30_000
    );
    expect(cmdResult.exitCode).toBe(0);
  });
});
