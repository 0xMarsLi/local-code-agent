import { isAbsolute, relative, resolve } from "node:path";

const DENIED_EXECUTABLES = new Set([
  "sudo", "su", "rm", "git", "npm", "npx", "pnpm", "yarn", "curl", "wget",
  "ssh", "scp", "rsync", "brew", "apt", "apt-get", "docker",
  "kubectl", "terraform",
]);

// Only these specific git subcommands are allowed
const ALLOWED_GIT_SUBCOMMANDS = new Set(["status", "diff", "log", "show", "ls-files"]);

// Executables allowed as standalone runners
const ALLOWED_EXECUTABLES = new Set([
  "npm", "pnpm", "yarn", "bun",
  "vitest", "jest",
  "tsc",
  "eslint",
  "cargo",
  "go",
  "pytest",
  "python",
  "mvn",
  "gradle",
  "node",
]);

const ALLOWED_NPM_SUBCOMMANDS = new Set(["test", "run"]);
const ALLOWED_PNPM_SUBCOMMANDS = new Set(["test", "run"]);
const ALLOWED_YARN_SUBCOMMANDS = new Set(["test", "run"]);
const ALLOWED_BUN_SUBCOMMANDS = new Set(["test", "run"]);

export interface CommandPolicyResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Reject arguments that point outside the workspace: absolute paths elsewhere and `..`
 * escapes, including the `--flag=/path` form. Ordinary flags write files
 * (`git diff --output=…`, `eslint -o …`, `tsc --outDir …`) and `node ../x.js` runs code
 * from outside. The OS sandbox enforces this too; this check fails fast with a clear reason.
 */
function pathEscape(args: string[], workspaceRoot: string): string | null {
  for (const a of args.slice(1)) {
    const value = a.startsWith("-") && a.includes("=") ? a.slice(a.indexOf("=") + 1) : a;
    if (!value || value.startsWith("-")) continue;
    const looksLikePath = isAbsolute(value) || value.startsWith("~") || value.split(/[\\/]/).includes("..");
    if (!looksLikePath) continue;
    if (value.startsWith("~")) return a;
    const rel = relative(workspaceRoot, resolve(workspaceRoot, value));
    if (rel.startsWith("..") || isAbsolute(rel)) return a;
  }
  return null;
}

export function validateCommand(args: string[], opts: { workspaceRoot?: string } = {}): CommandPolicyResult {
  if (args.length === 0) return { allowed: false, reason: "Empty command" };

  const exe = args[0];

  // Shell metacharacters are not allowed
  const joined = args.join(" ");
  if (/[|;&$`<>(){}[\]\\!]/.test(joined)) {
    return { allowed: false, reason: "Shell metacharacters are not permitted" };
  }

  if (opts.workspaceRoot) {
    const bad = pathEscape(args, opts.workspaceRoot);
    if (bad) return { allowed: false, reason: `Argument points outside the workspace: ${bad}` };
  }

  // Git — only safe read-only subcommands
  if (exe === "git") {
    const sub = args[1];
    if (!sub || !ALLOWED_GIT_SUBCOMMANDS.has(sub)) {
      return { allowed: false, reason: `git ${sub ?? ""} is not permitted` };
    }
    return { allowed: true };
  }

  // Package managers
  if (exe === "npx") {
    return { allowed: false, reason: "npx is not permitted (it can download and run packages); use npm run <script>" };
  }

  if (exe === "npm") {
    const sub = args[1];
    if (!sub || !ALLOWED_NPM_SUBCOMMANDS.has(sub)) {
      return { allowed: false, reason: `npm ${sub ?? ""} is not permitted` };
    }
    return { allowed: true };
  }

  if (exe === "pnpm") {
    const sub = args[1];
    if (!sub || !ALLOWED_PNPM_SUBCOMMANDS.has(sub)) {
      return { allowed: false, reason: `pnpm ${sub ?? ""} is not permitted` };
    }
    return { allowed: true };
  }

  if (exe === "yarn") {
    const sub = args[1];
    if (!sub || !ALLOWED_YARN_SUBCOMMANDS.has(sub)) {
      return { allowed: false, reason: `yarn ${sub ?? ""} is not permitted` };
    }
    return { allowed: true };
  }

  if (exe === "bun") {
    const sub = args[1];
    if (!sub || !ALLOWED_BUN_SUBCOMMANDS.has(sub)) {
      return { allowed: false, reason: `bun ${sub ?? ""} is not permitted` };
    }
    return { allowed: true };
  }

  if (exe === "python" || exe === "python3") {
    const sub = args[1];
    if (sub !== "-m" || args[2] !== "pytest") {
      return { allowed: false, reason: "Only python -m pytest is permitted" };
    }
    return { allowed: true };
  }

  if (exe === "cargo") {
    if (args[1] !== "test") return { allowed: false, reason: "Only cargo test is permitted" };
    return { allowed: true };
  }

  if (exe === "go") {
    if (args[1] !== "test") return { allowed: false, reason: "Only go test is permitted" };
    return { allowed: true };
  }

  if (exe === "mvn" || exe === "./mvnw") {
    if (args[1] !== "test") return { allowed: false, reason: "Only mvn test is permitted" };
    return { allowed: true };
  }

  if (exe === "gradle" || exe === "./gradlew") {
    if (args[1] !== "test") return { allowed: false, reason: "Only gradle test is permitted" };
    return { allowed: true };
  }

  // Standalone allowed executables (vitest, jest, tsc, eslint)
  if (ALLOWED_EXECUTABLES.has(exe)) {
    return { allowed: true };
  }

  // Default deny
  if (DENIED_EXECUTABLES.has(exe)) {
    return { allowed: false, reason: `${exe} is in the deny list` };
  }

  return { allowed: false, reason: `${exe} is not in the allowed command list` };
}

export function parseCommandString(cmd: string): string[] {
  // Simple whitespace split — no shell interpretation
  const trimmed = cmd.trim();
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/);
}
