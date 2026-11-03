import { execa } from "execa";
import { validateCommand, parseCommandString } from "../security/command-policy.js";
import { TaskCancelledError } from "../worker/cancellation.js";
import { logger } from "../observability/logger.js";
import { sandboxArgs, type SandboxOptions } from "../security/sandbox.js";

const MAX_OUTPUT_BYTES = 200_000;

export interface RunCommandParams {
  command: string;
  timeoutMs?: number;
}

export interface CommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
}

export interface CommandResultExtended extends CommandResult {
  timedOut: boolean;
  cancelled: boolean;
}

interface TerminateOptions {
  gracePeriodMs: number;
}

/**
 * Sends SIGTERM to the process group, waits for the grace period,
 * then sends SIGKILL if the process is still running.
 * Handles ESRCH (already dead) gracefully; logs EPERM as a warning.
 */
/**
 * Sends SIGTERM to the process group identified by pid, waits for the grace period,
 * then sends SIGKILL if the process group is still running.
 * Handles ESRCH (already dead) gracefully; logs EPERM as a warning.
 */
async function terminateProcessTree(
  pid: number | undefined,
  opts: TerminateOptions
): Promise<void> {
  if (pid === undefined) return;

  const pgid = -pid;

  // Send SIGTERM to the entire process group
  try {
    process.kill(pgid, "SIGTERM");
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return; // Already dead
    if (code === "EPERM") {
      logger.warn(`terminateProcessTree: no permission to signal pgid ${pgid}`);
      return;
    }
    throw err;
  }

  // Wait for grace period, then escalate to SIGKILL
  await new Promise<void>((resolve) => setTimeout(resolve, opts.gracePeriodMs));

  try {
    process.kill(pgid, "SIGKILL");
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return; // Already dead — good
    if (code === "EPERM") {
      logger.warn(`terminateProcessTree: no permission to SIGKILL pgid ${pgid}`);
      return;
    }
    throw err;
  }
}

export async function runCommand(
  params: RunCommandParams,
  repositoryRoot: string,
  defaultTimeoutMs = 600_000,
  signal?: AbortSignal,
  /** When set, the command runs under the OS sandbox (macOS Seatbelt). */
  sandbox?: SandboxOptions
): Promise<CommandResultExtended> {
  const args = parseCommandString(params.command);
  const check = validateCommand(args, { workspaceRoot: repositoryRoot });

  if (!check.allowed) {
    throw new Error(`Command not permitted: ${check.reason}`);
  }

  const timeout = params.timeoutMs ?? defaultTimeoutMs;
  const start = Date.now();

  // If already cancelled before we start, bail early
  if (signal?.aborted) {
    throw new TaskCancelledError();
  }

  const argv = sandbox ? sandboxArgs(args, sandbox) : args;
  const child = execa(argv[0]!, argv.slice(1), {
    cwd: repositoryRoot,
    reject: false,
    all: true,
    // detached so we can kill the whole process group
    detached: true,
  });

  let settled = false;
  let timedOut = false;
  let cancelled = false;

  // Timeout timer
  const timeoutHandle = setTimeout(async () => {
    if (settled) return;
    timedOut = true;
    await terminateProcessTree(child.pid, { gracePeriodMs: 2000 }).catch(() => undefined);
  }, timeout);

  // Abort signal listener
  const onAbort = async () => {
    if (settled) return;
    cancelled = true;
    await terminateProcessTree(child.pid, { gracePeriodMs: 2000 }).catch(() => undefined);
  };

  if (signal) {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const result = await child;

    settled = true;
    clearTimeout(timeoutHandle);
    if (signal) signal.removeEventListener("abort", onAbort);

    if (cancelled) {
      throw new TaskCancelledError();
    }

    const truncated = (result.all?.length ?? 0) > MAX_OUTPUT_BYTES;

    return {
      exitCode: result.exitCode ?? null,
      stdout: result.stdout.slice(0, MAX_OUTPUT_BYTES),
      stderr: result.stderr.slice(0, MAX_OUTPUT_BYTES),
      durationMs: Date.now() - start,
      truncated,
      timedOut,
      cancelled: false,
    };
  } catch (err) {
    settled = true;
    clearTimeout(timeoutHandle);
    if (signal) signal.removeEventListener("abort", onAbort);

    if (err instanceof TaskCancelledError) throw err;

    if (cancelled) {
      throw new TaskCancelledError();
    }

    return {
      exitCode: null,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
      truncated: false,
      timedOut,
      cancelled: false,
    };
  }
}
