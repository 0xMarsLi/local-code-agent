import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editFile } from "../../src/tools/edit-file.js";
import { applyPatch } from "../../src/tools/apply-patch.js";
import { buildPathPolicy } from "../../src/repository/policy.js";

let root: string;
const SRC = "function total(items) {\n  let sum = 0;\n  return sum;\n}\n";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lca-edit-"));
  await writeFile(join(root, "a.js"), SRC);
});
afterEach(() => rm(root, { recursive: true, force: true }));
const policy = () => buildPathPolicy(root, ["a.js"], [], true);

describe("edit_file", () => {
  it("replaces one exact block", async () => {
    const r = await editFile({ path: "a.js", oldText: "  return sum;", newText: "  return Math.round(sum * 100) / 100;" }, policy());
    expect(r.replacedAtLine).toBe(3);
    expect(await readFile(join(root, "a.js"), "utf8")).toContain("Math.round");
  });
  it("refuses when old_text is not in the file, and says how to fix it", async () => {
    await expect(editFile({ path: "a.js", oldText: "return  sum", newText: "x" }, policy())).rejects.toThrow(/not found.*Read the file again/s);
  });
  it("refuses an ambiguous match", async () => {
    await writeFile(join(root, "a.js"), "x\nx\n");
    await expect(editFile({ path: "a.js", oldText: "x", newText: "y" }, policy())).rejects.toThrow(/more than once/);
  });
  it("still respects write policy", async () => {
    await writeFile(join(root, "b.js"), SRC);
    await expect(editFile({ path: "b.js", oldText: "sum", newText: "s" }, policy())).rejects.toThrow(/allowed paths/);
  });
});

describe("apply_patch no longer reports success for a patch that changed nothing", () => {
  it("throws when no hunk matches", async () => {
    const bad = "--- a/a.js\n+++ b/a.js\n@@ -1,3 +1,3 @@\n function total(items) {\n-  let total = 0;\n+  let total = 1;\n";
    await expect(applyPatch({ path: "a.js", patch: bad }, policy())).rejects.toThrow(/did not change/);
    expect(await readFile(join(root, "a.js"), "utf8")).toBe(SRC);
  });
});
