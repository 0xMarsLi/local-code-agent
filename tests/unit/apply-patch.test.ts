import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyPatch } from "../../src/tools/apply-patch.js";
import { buildPathPolicy } from "../../src/repository/policy.js";
import { ChangeJournal } from "../../src/repository/change-journal.js";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "lca-patch-test-"));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true });
});

describe("applyPatch", () => {
  it("applies a unified diff to an existing file", async () => {
    await writeFile(join(tmpDir, "util.ts"), [
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
    ].join("\n"), "utf-8");

    const patch = [
      "--- a/util.ts",
      "+++ b/util.ts",
      "@@ -1,3 +1,7 @@",
      " export function add(a: number, b: number): number {",
      "   return a + b;",
      " }",
      "+",
      "+export function subtract(a: number, b: number): number {",
      "+  return a - b;",
      "+}",
    ].join("\n");

    const policy = buildPathPolicy(tmpDir);
    const journal = new ChangeJournal();
    const result = await applyPatch({ path: "util.ts", patch }, policy, journal);

    expect(result.success).toBe(true);
    expect(result.beforeHash).not.toBe(result.afterHash);

    const content = await readFile(join(tmpDir, "util.ts"), "utf-8");
    expect(content).toContain("subtract");
  });

  it("records file in change journal", async () => {
    await writeFile(join(tmpDir, "a.ts"), "const x = 1;\n", "utf-8");

    const patch = [
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1 @@",
      "-const x = 1;",
      "+const x = 2;",
    ].join("\n");

    const policy = buildPathPolicy(tmpDir);
    const journal = new ChangeJournal();
    await applyPatch({ path: "a.ts", patch }, policy, journal);

    expect(journal.getChangedPaths().some((p) => p.endsWith("a.ts"))).toBe(true);
  });

  it("rejects paths outside repo root", async () => {
    const policy = buildPathPolicy(tmpDir);
    const journal = new ChangeJournal();

    await expect(
      applyPatch({ path: "../escape.ts", patch: "" }, policy, journal)
    ).rejects.toThrow();
  });
});
