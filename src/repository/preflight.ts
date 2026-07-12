import { stat } from "node:fs/promises";
import { join } from "node:path";
import { execa } from "execa";

export type PreflightResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Checks that a repository root is in a clean-enough state for task workspace creation.
 * Rejects repos that are mid-merge, mid-rebase, mid-cherry-pick, or have unresolved conflicts.
 */
export async function repositoryPreflight(repoRoot: string): Promise<PreflightResult> {
  // 1. Verify this is a git repository
  try {
    await execa("git", ["rev-parse", "--show-toplevel"], { cwd: repoRoot });
  } catch {
    return { ok: false, reason: `Not a git repository: ${repoRoot}` };
  }

  // 2. No unresolved merge conflicts
  try {
    const result = await execa("git", ["ls-files", "--unmerged"], { cwd: repoRoot });
    if (result.stdout.trim().length > 0) {
      return { ok: false, reason: "Repository has unresolved merge conflicts. Resolve them before delegating." };
    }
  } catch {
    // If the command fails for unexpected reasons, treat it as a warning-but-proceed is risky; reject.
    return { ok: false, reason: "Could not check for merge conflicts." };
  }

  // 3. No active rebase
  const gitDir = join(repoRoot, ".git");
  const rebaseMergeDir = join(gitDir, "rebase-merge");
  const rebaseApplyDir = join(gitDir, "rebase-apply");
  if (await pathExists(rebaseMergeDir) || await pathExists(rebaseApplyDir)) {
    return { ok: false, reason: "Repository has an active rebase in progress. Complete or abort it first." };
  }

  // 4. No active merge
  const mergeHead = join(gitDir, "MERGE_HEAD");
  if (await pathExists(mergeHead)) {
    return { ok: false, reason: "Repository has an active merge in progress. Complete or abort it first." };
  }

  // 5. No active cherry-pick
  const cherryPickHead = join(gitDir, "CHERRY_PICK_HEAD");
  if (await pathExists(cherryPickHead)) {
    return { ok: false, reason: "Repository has an active cherry-pick in progress. Complete or abort it first." };
  }

  return { ok: true };
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
