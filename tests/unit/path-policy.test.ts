import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assertPathAllowed, PathPolicyError } from "../../src/security/path-policy.js";
import { buildPathPolicy } from "../../src/repository/policy.js";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "lca-policy-"));
  await writeFile(join(tmpDir, "file.ts"), "content");
  await mkdir(join(tmpDir, "src"), { recursive: true });
  await writeFile(join(tmpDir, "src", "index.ts"), "content");
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true });
});

describe("assertPathAllowed", () => {
  it("allows file inside repo root", async () => {
    const policy = buildPathPolicy(tmpDir);
    await expect(assertPathAllowed("file.ts", policy)).resolves.toBe("file.ts");
  });

  it("rejects path traversal", async () => {
    const policy = buildPathPolicy(tmpDir);
    await expect(assertPathAllowed("../outside.ts", policy)).rejects.toBeInstanceOf(PathPolicyError);
  });

  it("rejects path outside allowed list", async () => {
    const policy = buildPathPolicy(tmpDir, ["src"]);
    await expect(assertPathAllowed("file.ts", policy)).rejects.toBeInstanceOf(PathPolicyError);
  });

  it("allows path inside allowed list", async () => {
    const policy = buildPathPolicy(tmpDir, ["src"]);
    await expect(assertPathAllowed("src/index.ts", policy)).resolves.toBeTruthy();
  });

  it("rejects sensitive file .env", async () => {
    await writeFile(join(tmpDir, ".env"), "SECRET=1");
    const policy = buildPathPolicy(tmpDir, [], [], true);
    await expect(assertPathAllowed(".env", policy)).rejects.toBeInstanceOf(PathPolicyError);
  });

  it("rejects forbidden path", async () => {
    await mkdir(join(tmpDir, "infra"), { recursive: true });
    await writeFile(join(tmpDir, "infra", "main.tf"), "");
    const policy = buildPathPolicy(tmpDir, [], ["infra"]);
    await expect(assertPathAllowed("infra/main.tf", policy)).rejects.toBeInstanceOf(PathPolicyError);
  });
});
