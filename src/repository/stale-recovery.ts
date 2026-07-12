import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { logger } from "../observability/logger.js";

/** Schema version for workspace metadata files. */
const METADATA_VERSION = 1;

/** Metadata written alongside each task workspace so recovery can identify owners. */
export interface WorkspaceMetadata {
  version: 1;
  taskId: string;
  sourceRepositoryRoot: string;
  workspaceRoot: string;
  createdAt: string; // ISO timestamp
  ownerPid: number;
}

export interface RecoveryResult {
  recovered: string[];
  skipped: string[];
  warnings: string[];
}

/** Filename used for workspace metadata within the tmp workspace directory. */
const METADATA_FILENAME = ".lca-workspace-meta.json";

/** Prefix used when creating workspace tmp directories. */
const WORKSPACE_PREFIX = "lca-";

/** A workspace older than this is considered stale even if PID check is inconclusive. */
const STALE_AGE_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Writes workspace metadata to a file inside the tmp workspace base directory.
 * Call this after creating the workspace directories.
 */
export async function writeWorkspaceMetadata(
  tmpBase: string,
  meta: WorkspaceMetadata
): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(
    join(tmpBase, METADATA_FILENAME),
    JSON.stringify(meta, null, 2),
    "utf-8"
  );
}

/**
 * Checks whether a PID is currently alive on this OS.
 * Returns false (not alive) on any error, to be conservative.
 */
function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false; // No such process
    // EPERM means the process exists but we can't signal it
    if (code === "EPERM") return true;
    return false;
  }
}

/**
 * Recovers stale task workspaces left behind by crashed processes.
 *
 * A workspace is considered stale when:
 * - Its ownerPid is no longer alive, AND
 * - It was created more than STALE_AGE_MS ago (conservative grace period)
 *
 * Recovery removes the git worktree and cleans up the tmp directory.
 */
export async function recoverStaleWorkspaces(): Promise<RecoveryResult> {
  const result: RecoveryResult = { recovered: [], skipped: [], warnings: [] };
  const tmpBase = tmpdir();

  let entries: string[];
  try {
    entries = await readdir(tmpBase);
  } catch (err) {
    result.warnings.push(`Failed to read tmp dir: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  const candidates = entries.filter((e) => e.startsWith(WORKSPACE_PREFIX));

  for (const entry of candidates) {
    const entryPath = join(tmpBase, entry);

    // Safety: reject any path that is not directly inside the OS tmpdir
    if (!entryPath.startsWith(tmpBase + "/")) {
      result.warnings.push(`Rejected non-standard path: ${entryPath}`);
      continue;
    }

    const metaPath = join(entryPath, METADATA_FILENAME);
    let meta: WorkspaceMetadata;

    try {
      const raw = await readFile(metaPath, "utf-8");
      const parsed = JSON.parse(raw) as WorkspaceMetadata;

      if (parsed.version !== METADATA_VERSION) {
        result.warnings.push(`Skipping ${entry}: unknown metadata version ${String(parsed.version)}`);
        result.skipped.push(entryPath);
        continue;
      }

      meta = parsed;
    } catch {
      // No readable metadata — skip silently (may be an unrelated tmp dir)
      result.skipped.push(entryPath);
      continue;
    }

    const ageMs = Date.now() - new Date(meta.createdAt).getTime();

    // Conservative: only recover if old enough AND owner is dead
    if (ageMs < STALE_AGE_MS) {
      result.skipped.push(entryPath);
      continue;
    }

    if (isPidAlive(meta.ownerPid)) {
      result.skipped.push(entryPath);
      continue;
    }

    // Workspace is stale — attempt recovery
    logger.info(`Recovering stale workspace: ${entryPath} (pid ${meta.ownerPid} dead, age ${Math.round(ageMs / 60_000)}m)`);

    try {
      // Remove worktree from git's tracking
      await execa("git", [
        "-C", meta.sourceRepositoryRoot,
        "worktree", "remove", "--force", meta.workspaceRoot,
      ], { reject: false });

      await execa("git", [
        "-C", meta.sourceRepositoryRoot,
        "worktree", "prune",
      ], { reject: false });

      // Remove the tmp directory
      await rm(entryPath, { recursive: true, force: true });

      result.recovered.push(entryPath);
      logger.info(`Recovered stale workspace: ${entryPath}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.warnings.push(`Failed to recover ${entryPath}: ${msg}`);
    }
  }

  return result;
}
