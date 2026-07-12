import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { createTaskWorkspace } from "../../src/repository/workspace.js";

async function initGitRepo(dir: string): Promise<void> {
  await execa("git", ["init"], { cwd: dir });
  await execa("git", ["config", "user.email", "test@test.com"], { cwd: dir });
  await execa("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "README.md"), "# Test Repo");
  await writeFile(join(dir, "src", "index.ts").replace("src/", ""), "export const x = 1;");
  await execa("git", ["add", "."], { cwd: dir });
  await execa("git", ["commit", "-m", "init"], { cwd: dir });
}

describe("createTaskWorkspace", () => {
  let sourceRepo: string;
  let createdWorkspaces: string[] = [];

  beforeEach(async () => {
    sourceRepo = await mkdtemp(join(tmpdir(), "workspace-test-src-"));
    createdWorkspaces = [];
    await initGitRepo(sourceRepo);
  });

  afterEach(async () => {
    await rm(sourceRepo, { recursive: true, force: true });
  });

  it("creates workspace and baseline directories", async () => {
    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test001" });
    createdWorkspaces.push(workspace.workspaceRoot);

    try {
      const { stat } = await import("node:fs/promises");
      const wsInfo = await stat(workspace.workspaceRoot);
      const blInfo = await stat(workspace.baselineSnapshotDir);
      expect(wsInfo.isDirectory()).toBe(true);
      expect(blInfo.isDirectory()).toBe(true);
    } finally {
      await workspace.cleanup();
    }
  });

  it("returns empty diff when no changes made", async () => {
    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test002" });

    try {
      const diffResult = await workspace.workerDiff();
      expect(diffResult.diff).toBe("");
      expect(diffResult.changedFiles).toHaveLength(0);
      expect(diffResult.truncated).toBe(false);
    } finally {
      await workspace.cleanup();
    }
  });

  it("detects file modification in workspace", async () => {
    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test003" });

    try {
      // Modify a file in workspace
      await writeFile(join(workspace.workspaceRoot, "README.md"), "# Modified Repo\n\nWith changes.");

      const diffResult = await workspace.workerDiff();
      expect(diffResult.diff).toContain("Modified Repo");
      expect(diffResult.changedFiles.length).toBeGreaterThan(0);
    } finally {
      await workspace.cleanup();
    }
  });

  it("detects new file in workspace", async () => {
    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test004" });

    try {
      await writeFile(join(workspace.workspaceRoot, "new-file.ts"), "export const y = 2;");

      const diffResult = await workspace.workerDiff();
      expect(diffResult.diff).toContain("new-file.ts");
      expect(diffResult.changedFiles).toContain("new-file.ts");
    } finally {
      await workspace.cleanup();
    }
  });

  it("cleanup removes the workspace", async () => {
    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test005" });
    const workspaceRoot = workspace.workspaceRoot;

    const result = await workspace.cleanup();
    expect(result.ok).toBe(true);

    // Workspace directory should no longer exist
    const { stat } = await import("node:fs/promises");
    await expect(stat(workspaceRoot)).rejects.toThrow();
  });

  it("captures uncommitted source changes in baseline and workspace", async () => {
    // Add an uncommitted file in the source repo
    await writeFile(join(sourceRepo, "uncommitted.ts"), "// not yet committed");

    const workspace = await createTaskWorkspace({ repositoryRoot: sourceRepo, taskId: "test006" });

    try {
      // The uncommitted file should exist in both baseline and workspace
      const { stat } = await import("node:fs/promises");
      const blFile = await stat(join(workspace.baselineSnapshotDir, "uncommitted.ts"));
      const wsFile = await stat(join(workspace.workspaceRoot, "uncommitted.ts"));
      expect(blFile.isFile()).toBe(true);
      expect(wsFile.isFile()).toBe(true);

      // No diff since both sides have the same file
      const diffResult = await workspace.workerDiff();
      expect(diffResult.diff).toBe("");
    } finally {
      await workspace.cleanup();
    }
  });
});
