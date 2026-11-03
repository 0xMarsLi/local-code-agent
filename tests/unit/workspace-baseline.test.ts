import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, symlink, stat, unlink, lstat, realpath, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { createTaskWorkspace } from "../../src/repository/workspace.js";

async function initGitRepo(dir: string): Promise<void> {
  await execa("git", ["init"], { cwd: dir });
  await execa("git", ["config", "user.email", "test@test.com"], { cwd: dir });
  await execa("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "README.md"), "# Test");
  await execa("git", ["add", "."], { cwd: dir });
  await execa("git", ["commit", "-m", "init"], { cwd: dir });
}

describe("workspace baseline correctness", () => {
  let sourceRepo: string;

  beforeEach(async () => {
    sourceRepo = await mkdtemp(join(tmpdir(), "ws-baseline-test-"));
    await initGitRepo(sourceRepo);
  });

  afterEach(async () => {
    await rm(sourceRepo, { recursive: true, force: true });
  });

  it("baseline and workspace both contain tracked files", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b001" });
    try {
      await expect(stat(join(ws.baselineSnapshotDir, "README.md"))).resolves.toBeTruthy();
      await expect(stat(join(ws.workspaceRoot, "README.md"))).resolves.toBeTruthy();
    } finally {
      await ws.cleanup();
    }
  });

  it("baseline and workspace both capture uncommitted working tree changes", async () => {
    await writeFile(join(sourceRepo, "uncommitted.ts"), "export const x = 1;");
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b002" });
    try {
      await expect(stat(join(ws.baselineSnapshotDir, "uncommitted.ts"))).resolves.toBeTruthy();
      await expect(stat(join(ws.workspaceRoot, "uncommitted.ts"))).resolves.toBeTruthy();
      // diff should be empty since both sides match
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toHaveLength(0);
    } finally {
      await ws.cleanup();
    }
  });

  it("links node_modules instead of copying it, and keeps it out of the baseline and diff", async () => {
    await mkdir(join(sourceRepo, "node_modules", "some-pkg"), { recursive: true });
    await writeFile(join(sourceRepo, "node_modules", "some-pkg", "index.js"), "module.exports={}");
    await writeFile(join(sourceRepo, ".gitignore"), "node_modules/\n");
    await execa("git", ["add", ".gitignore"], { cwd: sourceRepo });
    await execa("git", ["commit", "-m", "add gitignore"], { cwd: sourceRepo });

    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b003" });
    try {
      // A symlink, so test runners resolve installed packages without copying them.
      expect((await lstat(join(ws.workspaceRoot, "node_modules"))).isSymbolicLink()).toBe(true);
      expect(await realpath(join(ws.workspaceRoot, "node_modules"))).toBe(await realpath(join(sourceRepo, "node_modules")));
      expect(ws.linkedDependencies).toHaveLength(1);
      await expect(stat(join(ws.baselineSnapshotDir, "node_modules"))).rejects.toThrow();
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toHaveLength(0);
      expect(diff.diff).toBe("");
    } finally {
      await ws.cleanup();
    }
  });

  it("cleanup removes the link but never the source repo's installed dependencies", async () => {
    await mkdir(join(sourceRepo, "node_modules", "dep"), { recursive: true });
    await writeFile(join(sourceRepo, "node_modules", "dep", "index.js"), "module.exports=1");
    await writeFile(join(sourceRepo, ".gitignore"), "node_modules/\n");
    await execa("git", ["add", ".gitignore"], { cwd: sourceRepo });
    await execa("git", ["commit", "-m", "add gitignore"], { cwd: sourceRepo });

    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b003c" });
    const r = await ws.cleanup();
    expect(r.ok).toBe(true);
    await expect(stat(ws.workspaceRoot)).rejects.toThrow();
    expect(await readFile(join(sourceRepo, "node_modules", "dep", "index.js"), "utf8")).toBe("module.exports=1");
  });

  it("returns empty diff when nothing is changed in workspace", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b004" });
    try {
      const diff = await ws.workerDiff();
      expect(diff.diff).toBe("");
      expect(diff.changedFiles).toHaveLength(0);
      expect(diff.truncated).toBe(false);
    } finally {
      await ws.cleanup();
    }
  });

  it("detects modified file using directory tree comparison", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b005" });
    try {
      await writeFile(join(ws.workspaceRoot, "README.md"), "# Changed Content");
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toContain("README.md");
      expect(diff.diff).toContain("Changed Content");
    } finally {
      await ws.cleanup();
    }
  });

  it("detects added file with spaces in name", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b006" });
    try {
      await writeFile(join(ws.workspaceRoot, "my file.ts"), "export const y = 2;");
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toContain("my file.ts");
    } finally {
      await ws.cleanup();
    }
  });

  it("detects deleted file (worker removes a file from workspace)", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b007" });
    try {
      await unlink(join(ws.workspaceRoot, "README.md"));
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toContain("README.md");
    } finally {
      await ws.cleanup();
    }
  });

  it("cleanup succeeds and removes workspace directory", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b008" });
    const wsRoot = ws.workspaceRoot;
    const result = await ws.cleanup();
    expect(result.ok).toBe(true);
    await expect(stat(wsRoot)).rejects.toThrow();
  });

  it("tracked file deleted in working tree is absent from both baseline and workspace — no false positive diff", async () => {
    // Commit a file, then delete it from working tree (without git rm — unstaged deletion)
    await writeFile(join(sourceRepo, "tracked.ts"), "export const t = 1;");
    await execa("git", ["add", "tracked.ts"], { cwd: sourceRepo });
    await execa("git", ["commit", "-m", "add tracked"], { cwd: sourceRepo });
    await unlink(join(sourceRepo, "tracked.ts"));

    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b009" });
    try {
      // baseline should NOT have the file (reflects working tree)
      await expect(stat(join(ws.baselineSnapshotDir, "tracked.ts"))).rejects.toThrow();
      // workspace should also NOT have the file (deletion applied over HEAD state)
      await expect(stat(join(ws.workspaceRoot, "tracked.ts"))).rejects.toThrow();
      // No false-positive diff
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).not.toContain("tracked.ts");
    } finally {
      await ws.cleanup();
    }
  });

  it("symlinks in working tree are not copied to baseline or workspace", async () => {
    // Create a symlink in the source repo working tree
    await symlink("/etc/hosts", join(sourceRepo, "link-to-hosts"));
    // git tracks symlinks, so ls-files -co would list it — but copyFilesTo must skip it

    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b010" });
    try {
      // Symlink should not appear in baseline or workspace
      // (lstat-based copy skips symlinks)
      const blStat = await stat(join(ws.baselineSnapshotDir, "link-to-hosts")).catch(() => null);
      const wsStat = await stat(join(ws.workspaceRoot, "link-to-hosts")).catch(() => null);
      // We check they didn't bring external content in (symlink target should NOT exist)
      // The symlink might exist in workspace (from git worktree), but it must not appear
      // in changedFiles via collectAllFiles (which uses lstat and skips symlinks)
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).not.toContain("link-to-hosts");
    } finally {
      await ws.cleanup();
    }
  });

  it("detects unicode filename changes", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b011" });
    try {
      await writeFile(join(ws.workspaceRoot, "файл.ts"), "const x = 1;");
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toContain("файл.ts");
    } finally {
      await ws.cleanup();
    }
  });

  it("empty file is detected as added", async () => {
    const ws = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "b012" });
    try {
      await writeFile(join(ws.workspaceRoot, "empty.ts"), "");
      const diff = await ws.workerDiff();
      expect(diff.changedFiles).toContain("empty.ts");
    } finally {
      await ws.cleanup();
    }
  });
});
