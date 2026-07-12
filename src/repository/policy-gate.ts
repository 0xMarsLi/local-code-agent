import { resolve, relative, isAbsolute } from "node:path";
import { realpath } from "node:fs/promises";
import { SENSITIVE_PATTERNS } from "../security/sensitive-files.js";

export interface PolicyViolation {
  path: string;
  reason: "outside_allowed_paths" | "forbidden_path" | "sensitive_file" | "traversal";
}

export interface PolicyGateResult {
  ok: boolean;
  violations: PolicyViolation[];
}

/**
 * Validates that all changed paths comply with allowedPaths, forbiddenPaths,
 * sensitive file rules, and traversal constraints relative to the workspace root.
 *
 * Uses filesystem paths from the diff result — not worker self-report — as source of truth.
 */
export async function validateFinalChanges(opts: {
  changedFiles: string[];
  workspaceRoot: string;
  allowedPaths: string[];
  forbiddenPaths: string[];
  denySensitiveFiles: boolean;
}): Promise<PolicyGateResult> {
  const { changedFiles, workspaceRoot, allowedPaths, forbiddenPaths, denySensitiveFiles } = opts;

  let repoReal: string;
  try {
    repoReal = await realpath(workspaceRoot);
  } catch {
    repoReal = resolve(workspaceRoot);
  }

  const violations: PolicyViolation[] = [];

  for (const relPath of changedFiles) {
    const abs = resolve(repoReal, relPath);

    // Traversal check: must stay inside workspace root
    const rel = relative(repoReal, abs);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      violations.push({ path: relPath, reason: "traversal" });
      continue;
    }

    // Forbidden paths check
    let isForbidden = false;
    for (const forbidden of forbiddenPaths) {
      const forbiddenAbs = resolve(repoReal, forbidden);
      if (abs === forbiddenAbs || abs.startsWith(forbiddenAbs + "/")) {
        violations.push({ path: relPath, reason: "forbidden_path" });
        isForbidden = true;
        break;
      }
    }
    if (isForbidden) continue;

    // Allowed paths check
    if (allowedPaths.length > 0) {
      const allowed = allowedPaths.some((ap) => {
        // Support glob-like "src/**" by stripping the trailing "/**"
        const apNorm = ap.endsWith("/**") ? ap.slice(0, -3) : ap;
        const apAbs = resolve(repoReal, apNorm);
        return abs === apAbs || abs.startsWith(apAbs + "/");
      });
      if (!allowed) {
        violations.push({ path: relPath, reason: "outside_allowed_paths" });
        continue;
      }
    }

    // Sensitive file check
    if (denySensitiveFiles) {
      const filename = rel.split("/").pop() ?? rel;
      for (const pattern of SENSITIVE_PATTERNS) {
        if (matchesPattern(filename, pattern) || matchesPattern(rel, pattern)) {
          violations.push({ path: relPath, reason: "sensitive_file" });
          break;
        }
      }
    }
  }

  return { ok: violations.length === 0, violations };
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
