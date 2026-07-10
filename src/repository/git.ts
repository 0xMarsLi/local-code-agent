import { execa } from "execa";

export async function getGitStatus(repoRoot: string): Promise<string> {
  const result = await execa("git", ["status", "--porcelain"], { cwd: repoRoot });
  return result.stdout;
}

export async function getGitDiff(repoRoot: string, paths?: string[]): Promise<string> {
  const args = ["diff", "--", ...(paths ?? [])];
  const result = await execa("git", args, { cwd: repoRoot });
  return result.stdout;
}

export interface PreExistingChanges {
  files: string[];
  raw: string;
}

export function parseGitStatus(statusOutput: string): PreExistingChanges {
  const files = statusOutput
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
  return { files, raw: statusOutput };
}
