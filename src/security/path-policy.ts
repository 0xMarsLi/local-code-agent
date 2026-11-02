import { resolve, relative, isAbsolute } from "node:path";
import { realpath, lstat } from "node:fs/promises";
import { SENSITIVE_PATTERNS } from "./sensitive-files.js";

export interface PathPolicy {
  repositoryRoot: string;
  allowedPaths: string[];
  forbiddenPaths: string[];
  denySensitiveFiles: boolean;
}

export class PathPolicyError extends Error {
  constructor(
    message: string,
    public readonly path: string
  ) {
    super(message);
    this.name = "PathPolicyError";
  }
}

export async function canonicalize(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    // Path may not exist yet (new file). Resolve without following symlinks.
    return resolve(p);
  }
}

export async function assertPathAllowed(
  requestedPath: string,
  policy: PathPolicy
): Promise<string> {
  // Resolve the repository root first so any symlinks (e.g. /var → /private/var on macOS)
  // are followed consistently before constructing the absolute path for the requested file.
  const repoReal = await canonicalize(policy.repositoryRoot);

  // Build the absolute path relative to the real (symlink-resolved) repository root.
  // This ensures that for new files (which realpath cannot resolve), the path is
  // already under repoReal and the containment check below is consistent.
  const abs = isAbsolute(requestedPath)
    ? requestedPath
    : resolve(repoReal, requestedPath);

  // For existing paths, follow symlinks to detect symlink escapes.
  // For new paths, abs is already canonical relative to repoReal.
  let canonical: string;
  try {
    canonical = await realpath(abs);
  } catch {
    // File does not exist yet — abs is already anchored to repoReal, so use it directly.
    canonical = abs;
  }

  // Must be inside repository root
  const rel = relative(repoReal, canonical);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new PathPolicyError(`Path escapes repository root`, requestedPath);
  }

  // Check symlink escape
  try {
    const stat = await lstat(canonical);
    if (stat.isSymbolicLink()) {
      const linked = await realpath(canonical);
      const linkedRel = relative(repoReal, linked);
      if (linkedRel.startsWith("..") || isAbsolute(linkedRel)) {
        throw new PathPolicyError(`Symlink escapes repository root`, requestedPath);
      }
    }
  } catch (err) {
    if (err instanceof PathPolicyError) throw err;
    // File doesn't exist — OK for new files
  }

  // Check forbidden paths
  for (const forbidden of policy.forbiddenPaths) {
    const forbiddenAbs = resolve(repoReal, forbidden);
    if (canonical.startsWith(forbiddenAbs)) {
      throw new PathPolicyError(`Path is forbidden`, requestedPath);
    }
  }

  // Check allowed paths (if specified, must match one)
  if (policy.allowedPaths.length > 0) {
    const allowed = policy.allowedPaths.some((ap) => {
      const apAbs = resolve(repoReal, ap);
      return canonical.startsWith(apAbs);
    });
    if (!allowed) {
      throw new PathPolicyError(`Path not in allowed paths`, requestedPath);
    }
  }

  // Check sensitive files
  if (policy.denySensitiveFiles) {
    const filename = canonical.split("/").pop() ?? "";
    const relPath = relative(repoReal, canonical);
    for (const pattern of SENSITIVE_PATTERNS) {
      if (matchesPattern(filename, pattern) || matchesPattern(relPath, pattern)) {
        throw new PathPolicyError(`Path matches sensitive file denylist`, requestedPath);
      }
    }
  }

  return relative(repoReal, canonical);
}

function matchesPattern(name: string, pattern: string): boolean {
  if (pattern.endsWith("/**")) {
    const dir = pattern.slice(0, -3);
    return name.startsWith(dir + "/") || name === dir;
  }
  if (pattern.startsWith("*.")) {
    const ext = pattern.slice(1);
    return name.endsWith(ext);
  }
  return name === pattern || name.endsWith("/" + pattern);
}
