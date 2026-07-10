import { getGitDiff } from "../repository/git.js";

const MAX_DIFF_CHARS = 40_000;

export async function toolGetGitDiff(
  repositoryRoot: string,
  paths?: string[]
): Promise<{ diff: string; truncated: boolean }> {
  const diff = await getGitDiff(repositoryRoot, paths);
  const truncated = diff.length > MAX_DIFF_CHARS;
  return {
    diff: truncated ? diff.slice(0, MAX_DIFF_CHARS) : diff,
    truncated,
  };
}
