import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeFile, readFile } from "node:fs/promises";
import {
  installManagedBlock,
  removeManagedBlock,
  hasManagedBlock,
} from "../../src/integrations/managed-block.js";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(join(tmpdir(), "lca-test-"));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true });
});

describe("installManagedBlock", () => {
  it("creates file with block when file does not exist", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await installManagedBlock(path);
    const content = await readFile(path, "utf-8");
    expect(hasManagedBlock(content)).toBe(true);
    expect(content).toContain("delegate_implementation");
  });

  it("appends block to existing file", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await writeFile(path, "# Existing content\n", "utf-8");
    await installManagedBlock(path);
    const content = await readFile(path, "utf-8");
    expect(content).toContain("# Existing content");
    expect(hasManagedBlock(content)).toBe(true);
  });

  it("is idempotent — does not duplicate block", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await installManagedBlock(path);
    await installManagedBlock(path);
    const content = await readFile(path, "utf-8");
    const count = (content.match(/local-code-agent:start/g) ?? []).length;
    expect(count).toBe(1);
  });

  it("preserves content outside the block", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await writeFile(path, "# Before\n", "utf-8");
    await installManagedBlock(path);
    const content = await readFile(path, "utf-8");
    expect(content).toContain("# Before");
  });
});

describe("removeManagedBlock", () => {
  it("removes the managed block", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await writeFile(path, "# Header\n", "utf-8");
    await installManagedBlock(path);
    await removeManagedBlock(path);
    const content = await readFile(path, "utf-8");
    expect(hasManagedBlock(content)).toBe(false);
    expect(content).toContain("# Header");
  });

  it("is a no-op on file without block", async () => {
    const path = join(tmpDir, "CLAUDE.md");
    await writeFile(path, "# No block here\n", "utf-8");
    await removeManagedBlock(path);
    const content = await readFile(path, "utf-8");
    expect(content).toBe("# No block here\n");
  });

  it("is a no-op when file does not exist", async () => {
    const path = join(tmpDir, "missing.md");
    await expect(removeManagedBlock(path)).resolves.not.toThrow();
  });
});
