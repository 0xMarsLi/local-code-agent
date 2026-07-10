import { execa } from "execa";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";

export class RepositoryRootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryRootError";
  }
}

export async function resolveRepositoryRoot(
  workingDirectory?: string
): Promise<string> {
  const cwd = workingDirectory ? resolve(workingDirectory) : process.cwd();

  // Verify directory exists
  try {
    const s = await stat(cwd);
    if (!s.isDirectory()) {
      throw new RepositoryRootError(`Not a directory: ${cwd}`);
    }
  } catch (err) {
    if (err instanceof RepositoryRootError) throw err;
    throw new RepositoryRootError(`Directory not found: ${cwd}`);
  }

  // Refuse home directory without explicit confirmation
  if (cwd === homedir()) {
    throw new RepositoryRootError(
      "Home directory cannot be used as repository root. Provide a specific project directory."
    );
  }

  // Try to find git root
  try {
    const result = await execa("git", ["rev-parse", "--show-toplevel"], { cwd });
    return result.stdout.trim();
  } catch {
    // Not a git repo — use the provided directory as root
    return cwd;
  }
}
