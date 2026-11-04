import { mkdtemp, rm, mkdir, copyFile, lstat, readdir, unlink, symlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { writeWorkspaceMetadata } from "./stale-recovery.js";

export interface TaskWorkspace {
  sourceRepositoryRoot: string;
  workspaceRoot: string;
  baselineSnapshotDir: string;
  /** Dependency directories linked from the source repo (absolute source paths), e.g. node_modules. */
  linkedDependencies: string[];
  cleanup(): Promise<CleanupResult>;
  workerDiff(): Promise<WorkerDiffResult>;
}

export interface WorkerDiffResult {
  diff: string;
  changedFiles: string[];
  truncated: boolean;
}

export interface CleanupResult {
  ok: boolean;
  warning?: string;
}

const MAX_DIFF_CHARS = 40_000;

/**
 * Creates an isolated task workspace using a git worktree.
 *
 * Directory layout:
 *   /tmp/lca-<taskId>-<random>/
 *     workspace/   — git worktree starting at HEAD, then overlaid with source working tree state
 *     baseline/    — immutable snapshot of source working tree state (no .git)
 *
 * Inventory uses `git ls-files -co --exclude-standard` to enumerate tracked and
 * untracked-non-ignored files. Ignored directories (node_modules etc.) are excluded.
 *
 * Symlinks are not followed and not copied. Executable-bit-only changes are not detected
 * (content identity is used for diff). These are documented limitations.
 *
 * Tracked files that are deleted in the working tree (present in HEAD, absent in worktree)
 * are also removed from the workspace so the baseline accurately reflects actual working tree state.
 */
export async function createTaskWorkspace(opts: {
  repositoryRoot: string;
  taskId: string;
}): Promise<TaskWorkspace> {
  const { repositoryRoot, taskId } = opts;

  const tmpBase = await mkdtemp(join(tmpdir(), `lca-${taskId}-`));
  const workspaceRoot = join(tmpBase, "workspace");
  const baselineSnapshotDir = join(tmpBase, "baseline");

  // Create git worktree at HEAD
  await execa("git", ["worktree", "add", "--detach", workspaceRoot, "HEAD"], {
    cwd: repositoryRoot,
  });

  // Create baseline snapshot directory
  await mkdir(baselineSnapshotDir, { recursive: true });

  // Enumerate only tracked + untracked-non-ignored files to avoid copying node_modules etc.
  const workingTreeFiles = await listWorkingTreeFiles(repositoryRoot);

  // Copy working tree files into both baseline and workspace.
  // This overlays uncommitted modifications and new untracked files onto the HEAD state.
  await copyFilesTo(repositoryRoot, baselineSnapshotDir, workingTreeFiles);
  await copyFilesTo(repositoryRoot, workspaceRoot, workingTreeFiles);

  // Remove files that are tracked in HEAD but deleted in the working tree.
  // The worktree starts from HEAD (file present), but working tree has deleted it,
  // so workspace must also reflect the deletion to match baseline.
  const deletedTrackedFiles = await listDeletedTrackedFiles(repositoryRoot);
  for (const relPath of deletedTrackedFiles) {
    try {
      await unlink(join(workspaceRoot, relPath));
    } catch {
      // Already absent or unremovable — proceed
    }
  }

  // Link installed dependencies (node_modules, Python venvs) from the source repo. They are
  // gitignored, so the copy above skips them, and without them `npm test` in the workspace
  // fails with "vitest: command not found". They are symlinks: never copied, excluded from
  // the inventory and diff, and read-only in practice (path policy resolves the link to a
  // path outside the workspace, and the command sandbox only allows writes to caches).
  const linkedDependencies = await linkDependencyDirs(repositoryRoot, workspaceRoot);

  // Write metadata so stale recovery can identify and clean up this workspace
  // if the process is killed before cleanup runs.
  await writeWorkspaceMetadata(tmpBase, {
    version: 1,
    taskId,
    sourceRepositoryRoot: repositoryRoot,
    workspaceRoot,
    createdAt: new Date().toISOString(),
    ownerPid: process.pid,
  }).catch(() => undefined); // non-fatal if write fails

  return {
    sourceRepositoryRoot: repositoryRoot,
    workspaceRoot,
    baselineSnapshotDir,
    linkedDependencies,

    async workerDiff(): Promise<WorkerDiffResult> {
      // Changed files: compare directory trees rather than parsing diff +++ headers.
      // This correctly handles paths with spaces, unicode, and other special characters.
      const changedFiles = await compareDirectoryTrees(baselineSnapshotDir, workspaceRoot);

      if (changedFiles.length === 0) {
        return { diff: "", changedFiles: [], truncated: false };
      }

      // -N: treat absent files as empty (enables unified diff for new/deleted files)
      // --exclude=.git: exclude the .git pointer file present in git worktrees
      const result = await execa(
        "diff",
        ["-ruN", "--no-dereference", "--exclude=.git", ...DEPENDENCY_DIR_NAMES.map((n) => `--exclude=${n}`), baselineSnapshotDir, workspaceRoot],
        { reject: false }
      );

      // exit code 0 = identical, 1 = differences found, 2 = error
      if (result.exitCode === 2) {
        return { diff: "", changedFiles: [], truncated: false };
      }

      const rawDiff = toGitStyleDiff(result.stdout, baselineSnapshotDir, workspaceRoot);
      const truncated = rawDiff.length > MAX_DIFF_CHARS;
      const diff = rawDiff.slice(0, MAX_DIFF_CHARS);

      return { diff, changedFiles, truncated };
    },

    async cleanup(): Promise<CleanupResult> {
      try {
        await execa(
          "git",
          ["worktree", "remove", "--force", workspaceRoot],
          { cwd: repositoryRoot, reject: false }
        );
        await execa("git", ["worktree", "prune"], { cwd: repositoryRoot, reject: false });
        await rm(tmpBase, { recursive: true, force: true });
        return { ok: true };
      } catch {
        return {
          ok: false,
          warning: `Cleanup failed: workspace at ${workspaceRoot} may need manual removal`,
        };
      }
    },
  };
}

/**
 * `diff -ruN` headers carry the temp directories and timestamps
 * (`--- /var/folders/…/baseline/src/a.ts\t2026-11-04 00:04:01`). That is noise the cloud agent
 * pays tokens for, and `git apply` rejects it. Rewrite to the git form: a/ and b/ paths.
 */
export function toGitStyleDiff(raw: string, baselineDir: string, workspaceDir: string): string {
  const rel = (p: string, root: string) => (p.startsWith(root + "/") ? p.slice(root.length + 1) : p);
  return raw
    .split("\n")
    .map((line) => {
      const head = line.match(/^diff -ruN .* (\S+) (\S+)$/);
      if (head) return `diff --git a/${rel(head[1]!, baselineDir)} b/${rel(head[2]!, workspaceDir)}`;
      const minus = line.match(/^--- (\S+)(\t.*)?$/);
      if (minus && minus[1]!.startsWith(baselineDir)) return `--- a/${rel(minus[1]!, baselineDir)}`;
      const plus = line.match(/^\+\+\+ (\S+)(\t.*)?$/);
      if (plus && plus[1]!.startsWith(workspaceDir)) return `+++ b/${rel(plus[1]!, workspaceDir)}`;
      return line;
    })
    .join("\n");
}

/** Ignored directories that hold installed dependencies (not project sources). */
const DEPENDENCY_DIR_NAMES = ["node_modules", ".venv", "venv"];

/**
 * Symlink every ignored dependency directory (top level and in monorepo packages) from the
 * source repo into the workspace at the same relative path. Returns the source paths linked.
 */
async function linkDependencyDirs(repositoryRoot: string, workspaceRoot: string): Promise<string[]> {
  // --directory lists an ignored directory once instead of every file inside it.
  const result = await execa("git", ["ls-files", "-oi", "--exclude-standard", "--directory"], {
    cwd: repositoryRoot,
    reject: false,
  });
  const dirs = result.stdout
    .split("\n")
    .map((l) => l.replace(/\/$/, ""))
    .filter((rel) => rel && DEPENDENCY_DIR_NAMES.includes(rel.split("/").pop()!))
    // a dependency dir nested inside another one (node_modules/x/node_modules) is already covered
    .filter((rel) => !rel.split("/").slice(0, -1).some((seg) => DEPENDENCY_DIR_NAMES.includes(seg)));

  const linked: string[] = [];
  for (const rel of dirs) {
    const target = join(workspaceRoot, rel);
    try {
      await mkdir(dirname(target), { recursive: true });
      await symlink(join(repositoryRoot, rel), target, "dir");
      linked.push(join(repositoryRoot, rel));
    } catch {
      // Already present or not linkable: the task still runs, tests may just lack deps.
    }
  }
  return linked;
}

/**
 * Lists all tracked files and untracked-but-not-ignored files in the repository.
 * Returns relative paths from the repository root.
 */
async function listWorkingTreeFiles(repositoryRoot: string): Promise<string[]> {
  const result = await execa(
    "git",
    ["ls-files", "-co", "--exclude-standard"],
    { cwd: repositoryRoot }
  );
  return result.stdout.split("\n").filter(Boolean);
}

/**
 * Lists files that are tracked in the index but absent from the working tree.
 * These represent locally-deleted (but not yet staged) tracked files.
 */
async function listDeletedTrackedFiles(repositoryRoot: string): Promise<string[]> {
  const result = await execa(
    "git",
    ["ls-files", "-d"],
    { cwd: repositoryRoot }
  );
  return result.stdout.split("\n").filter(Boolean);
}

/**
 * Copies a list of relative file paths from src root to dest root,
 * creating intermediate directories as needed. Skips symlinks.
 */
async function copyFilesTo(srcRoot: string, destRoot: string, files: string[]): Promise<void> {
  for (const relPath of files) {
    const srcPath = join(srcRoot, relPath);
    const destPath = join(destRoot, relPath);

    try {
      // lstat does not follow symlinks — we skip symlinks intentionally
      const info = await lstat(srcPath);
      if (info.isSymbolicLink() || !info.isFile()) continue;
    } catch {
      // File absent from working tree (e.g. tracked-deleted) — skip
      continue;
    }

    await mkdir(dirname(destPath), { recursive: true });
    await copyFile(srcPath, destPath);
  }
}

/**
 * Compares two directory trees and returns the relative paths of all files
 * that differ (added, modified, or deleted). Symlinks are not followed.
 */
async function compareDirectoryTrees(baselineDir: string, workspaceDir: string): Promise<string[]> {
  const changedFiles: string[] = [];

  const baselineFiles = await collectAllFiles(baselineDir);
  const workspaceFiles = await collectAllFiles(workspaceDir);

  const allPaths = new Set([...baselineFiles.keys(), ...workspaceFiles.keys()]);

  for (const relPath of allPaths) {
    const inBaseline = baselineFiles.has(relPath);
    const inWorkspace = workspaceFiles.has(relPath);

    if (!inBaseline || !inWorkspace) {
      // Added or deleted
      changedFiles.push(relPath);
      continue;
    }

    // Both exist — compare sizes first (fast check), then content
    const baselineSize = baselineFiles.get(relPath)!;
    const workspaceSize = workspaceFiles.get(relPath)!;
    if (baselineSize !== workspaceSize) {
      changedFiles.push(relPath);
      continue;
    }

    // Same size — compare content
    const diffResult = await execa(
      "diff",
      [join(baselineDir, relPath), join(workspaceDir, relPath)],
      { reject: false }
    );
    if (diffResult.exitCode !== 0) {
      changedFiles.push(relPath);
    }
  }

  return changedFiles.sort();
}

/**
 * Recursively walks a directory and returns a map of relative path → file size.
 * Uses lstat to avoid following symlinks. Skips .git entries and symlinks.
 */
async function collectAllFiles(root: string, prefix = ""): Promise<Map<string, number>> {
  const result = new Map<string, number>();

  let entries: string[];
  try {
    entries = await readdir(join(root, prefix));
  } catch {
    return result;
  }

  for (const entry of entries) {
    if (entry === ".git") continue;

    const relPath = prefix ? `${prefix}/${entry}` : entry;
    const absPath = join(root, relPath);

    try {
      // lstat does not follow symlinks — symlinks are excluded from diff
      const info = await lstat(absPath);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        const sub = await collectAllFiles(root, relPath);
        for (const [k, v] of sub) result.set(k, v);
      } else if (info.isFile()) {
        result.set(relPath, info.size);
      }
    } catch {
      // Skip unreadable entries
    }
  }

  return result;
}
