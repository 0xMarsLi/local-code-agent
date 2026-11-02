import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "../../src/tools/read-file.js";
import { buildPathPolicy } from "../../src/repository/policy.js";

let root: string;
const LINES = 5_000;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "lca-read-"));
  // ~300 KB: larger than the old 200 KB cap that was applied before line slicing.
  const body = Array.from({ length: LINES }, (_, i) => `line ${i + 1} ${"x".repeat(50)}`).join("\n");
  await writeFile(join(root, "big.ts"), body);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const policy = () => buildPathPolicy(root, [], [], true);

describe("read_file on a large file", () => {
  it("counts every line of the file, not just the first 200 KB", async () => {
    const r = await readFile({ path: "big.ts", maxChars: 2_000 }, policy());
    expect(r.totalLines).toBe(LINES);
  });

  it("stops at a line boundary and says where to continue", async () => {
    const r = await readFile({ path: "big.ts", maxChars: 2_000 }, policy());
    expect(r.truncated).toBe(true);
    expect(r.content.length).toBeLessThanOrEqual(2_000);
    expect(r.content.endsWith("x")).toBe(true);
    expect(r.nextStartLine).toBe(r.endLine + 1);
  });

  it("can read the end of the file (was unreachable past the old cap)", async () => {
    const r = await readFile({ path: "big.ts", startLine: 4_990, endLine: 5_000 }, policy());
    expect(r.content.startsWith("line 4990 ")).toBe(true);
    expect(r.content).toContain("line 5000 ");
    expect(r.truncated).toBe(false);
  });

  it("continuing from nextStartLine picks up exactly where the previous chunk ended", async () => {
    const a = await readFile({ path: "big.ts", maxChars: 2_000 }, policy());
    const b = await readFile({ path: "big.ts", startLine: a.nextStartLine, maxChars: 2_000 }, policy());
    expect(b.startLine).toBe(a.endLine + 1);
    expect(b.content.startsWith(`line ${a.endLine + 1} `)).toBe(true);
  });
});
