/**
 * OS-level sandbox for every command the worker or the supervisor runs.
 *
 * The argv allowlist in command-policy.ts cannot be the boundary on its own: running tests
 * means running code the model just wrote (`node src/x.js`, a test file, `npm run test`),
 * and ordinary tool flags write anywhere (`git diff --output=…`, `eslint -o …`,
 * `tsc --outDir …`). So the boundary is the kernel, via macOS Seatbelt (`sandbox-exec`,
 * the same mechanism Codex CLI uses on macOS):
 *
 *   - file writes: only the task workspace, the temp dirs, and dependency caches
 *   - network: denied (loopback still works for test servers), unix sockets denied
 *     (Docker socket, SSH agent, DNS), unless security.allowNetworkCommands is set
 *   - reads: allowed (compilers and test runners read toolchains from all over)
 *
 * Seatbelt matches resolved paths, so every path is passed through realpath first
 * (on macOS /var and /tmp are symlinks into /private).
 */
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export interface SandboxOptions {
  /** The task workspace; the only project directory commands may write to. */
  workspaceRoot: string;
  /** Extra writable directories (dependency caches such as node_modules/.cache). */
  writable?: string[];
  allowNetwork?: boolean;
}

export function sandboxAvailable(): boolean {
  return process.platform === "darwin" && existsSync(SANDBOX_EXEC);
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/** Seatbelt string literal: escape backslash and double quote. */
function lit(p: string): string {
  return `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function buildSeatbeltProfile(opts: SandboxOptions): string {
  const writable = [
    real(opts.workspaceRoot),
    real(tmpdir()),
    "/private/tmp",
    "/private/var/folders", // per-user temp and cache dirs used by toolchains
    ...(opts.writable ?? []).map(real),
  ];
  const unique = [...new Set(writable)];

  const lines = [
    "(version 1)",
    "(allow default)",
    "",
    ";; Writes: only the workspace, temp dirs, and dependency caches.",
    "(deny file-write*)",
    `(allow file-write* ${unique.map((p) => `(subpath ${lit(p)})`).join(" ")})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))',
  ];
  if (!opts.allowNetwork) {
    lines.push(
      "",
      ";; Network: denied, except connections to and servers on loopback (test servers).",
      ";; Unix sockets stay denied on purpose: allowing them lets DNS through mDNSResponder,",
      ";; and exposes the Docker socket (root-equivalent) and the SSH agent.",
      "(deny network*)",
      '(allow network-outbound (remote ip "localhost:*"))',
      '(allow network-bind network-inbound (local ip "localhost:*"))',
    );
  }
  return lines.join("\n") + "\n";
}

/** Prefix argv so it runs inside the sandbox. */
export function sandboxArgs(args: string[], opts: SandboxOptions): string[] {
  return [SANDBOX_EXEC, "-p", buildSeatbeltProfile(opts), ...args];
}

/** Common dependency cache locations inside a linked node_modules that tools write to. */
export function dependencyCacheDirs(linkedDirs: string[]): string[] {
  return linkedDirs.flatMap((d) =>
    d.endsWith("node_modules") ? [join(d, ".cache"), join(d, ".vite"), join(d, ".vitest")] : [],
  );
}
