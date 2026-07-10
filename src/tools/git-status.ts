import { getGitStatus, parseGitStatus } from "../repository/git.js";

export async function toolGetGitStatus(repositoryRoot: string): Promise<{
  status: string;
  modifiedFiles: string[];
}> {
  const raw = await getGitStatus(repositoryRoot);
  const parsed = parseGitStatus(raw);
  return { status: raw, modifiedFiles: parsed.files };
}
