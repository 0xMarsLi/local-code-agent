import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPathAllowed } from "../../src/security/path-policy.js";
import { buildPathPolicy } from "../../src/repository/policy.js";
import { searchCode } from "../../src/tools/search-code.js";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "lca-access-"));
  await mkdir(join(root, "src"));
  await mkdir(join(root, "srcx"));
  await writeFile(join(root, "src", "retry.js"), "// SECRET_MARKER usage\n");
  await writeFile(join(root, "src", "timeout.js"), "// helper\n");
  await writeFile(join(root, "srcx", "other.js"), "x\n");
  await writeFile(join(root, ".env"), "API_KEY=SECRET_MARKER\n");
});
afterAll(() => rm(root, { recursive: true, force: true }));

const policy = () => buildPathPolicy(root, ["src/retry.js"], [], true);

describe("read vs write access", () => {
  it("can read files outside allowedPaths (surrounding code)", async () => {
    await expect(assertPathAllowed("src/timeout.js", policy(), "read")).resolves.toBe("src/timeout.js");
  });
  it("still cannot write outside allowedPaths", async () => {
    await expect(assertPathAllowed("src/timeout.js", policy(), "write")).rejects.toThrow(/allowed paths/);
  });
  it("cannot read sensitive files", async () => {
    await expect(assertPathAllowed(".env", policy(), "read")).rejects.toThrow(/sensitive/);
  });
  it("an allowed path is a directory boundary, not a string prefix (src ≠ srcx)", async () => {
    const p = buildPathPolicy(root, ["src"], [], true);
    await expect(assertPathAllowed("srcx/other.js", p, "write")).rejects.toThrow(/allowed paths/);
  });
  it("search_code never returns lines from sensitive files", async () => {
    const r = await searchCode({ query: "SECRET_MARKER" }, policy());
    expect(r.matches.map((m) => m.file)).toEqual(["src/retry.js"]);
  });
});
