import { type PathPolicy } from "../security/path-policy.js";

export function buildPathPolicy(
  repositoryRoot: string,
  allowedPaths: string[] = [],
  forbiddenPaths: string[] = [],
  denySensitiveFiles = true
): PathPolicy {
  return {
    repositoryRoot,
    allowedPaths,
    forbiddenPaths,
    denySensitiveFiles,
  };
}
