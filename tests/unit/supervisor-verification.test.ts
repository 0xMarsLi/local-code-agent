import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { repositoryPreflight } from "../../src/repository/preflight.js";

async function initGitRepo(dir: string): Promise<void> {
  await execa("git", ["init"], { cwd: dir });
  await execa("git", ["config", "user.email", "test@test.com"], { cwd: dir });
  await execa("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "README.md"), "# Test");
  await execa("git", ["add", "."], { cwd: dir });
  await execa("git", ["commit", "-m", "init"], { cwd: dir });
}

describe("repositoryPreflight", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "preflight-test-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("passes a clean git repository", async () => {
    await initGitRepo(tmpDir);
    const result = await repositoryPreflight(tmpDir);
    expect(result.ok).toBe(true);
  });

  it("fails for a non-git directory", async () => {
    const nonGit = join(tmpDir, "not-a-repo");
    await mkdir(nonGit, { recursive: true });
    const result = await repositoryPreflight(nonGit);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/git/i);
  });

  it("fails when rebase-merge directory exists", async () => {
    await initGitRepo(tmpDir);
    // Simulate an active rebase by creating the marker directory
    await mkdir(join(tmpDir, ".git", "rebase-merge"), { recursive: true });
    const result = await repositoryPreflight(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/rebase/i);
  });

  it("fails when MERGE_HEAD file exists", async () => {
    await initGitRepo(tmpDir);
    await writeFile(join(tmpDir, ".git", "MERGE_HEAD"), "abc123");
    const result = await repositoryPreflight(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/merge/i);
  });

  it("fails when CHERRY_PICK_HEAD file exists", async () => {
    await initGitRepo(tmpDir);
    await writeFile(join(tmpDir, ".git", "CHERRY_PICK_HEAD"), "abc123");
    const result = await repositoryPreflight(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/cherry-pick/i);
  });
});
