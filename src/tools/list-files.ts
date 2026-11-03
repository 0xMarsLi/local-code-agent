import fg from "fast-glob";
// Using dynamic require for ignore since it's a CJS-only package
import { createRequire } from "node:module";
const _require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ignoreFactory: (opts?: unknown) => any = _require("ignore");
import { readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";

const MAX_ENTRIES = 500;

export interface ListFilesParams {
  directory?: string;
  pattern?: string;
}

export interface ListFilesResult {
  files: string[];
  truncated: boolean;
}

export async function listFiles(
  params: ListFilesParams,
  policy: PathPolicy
): Promise<ListFilesResult> {
  const relDir = params.directory ?? ".";
  await assertPathAllowed(relDir, policy, "read");

  const absDir = join(policy.repositoryRoot, relDir);
  const pattern = params.pattern ?? "**/*";

  let ig = ignoreFactory();
  const gitignorePath = join(policy.repositoryRoot, ".gitignore");
  try {
    await access(gitignorePath);
    const gitignoreContent = await readFile(gitignorePath, "utf-8");
    ig = ig.add(gitignoreContent);
  } catch {
    // no .gitignore
  }

  const entries = await fg(pattern, {
    cwd: absDir,
    onlyFiles: true,
    dot: false,
    followSymbolicLinks: false,
    ignore: ["node_modules/**", ".git/**", "dist/**", "build/**"],
  });

  // Hide forbidden paths and sensitive files (they cannot be read either).
  const visible = await Promise.all(
    entries.map(async (e) => {
      try {
        await assertPathAllowed(join(relDir, e), policy, "read");
        return true;
      } catch {
        return false;
      }
    }),
  );
  const filtered = entries.filter((e, i) => visible[i] && !ig.ignores(e));
  const truncated = filtered.length > MAX_ENTRIES;

  return {
    files: filtered.slice(0, MAX_ENTRIES),
    truncated,
  };
}
