import { execa } from "execa";
import { validateCommand, parseCommandString } from "../security/command-policy.js";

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

export async function runCommand(
  params: RunCommandParams,
  repositoryRoot: string,
  defaultTimeoutMs = 600_000
): Promise<CommandResult> {
  const args = parseCommandString(params.command);
  const check = validateCommand(args);

  if (!check.allowed) {
    throw new Error(`Command not permitted: ${check.reason}`);
  }

  const timeout = params.timeoutMs ?? defaultTimeoutMs;
  const start = Date.now();

  try {
    const result = await execa(args[0], args.slice(1), {
      cwd: repositoryRoot,
      timeout,
      reject: false,
      all: true,
    });

    const truncated = (result.all?.length ?? 0) > MAX_OUTPUT_BYTES;

    return {
      exitCode: result.exitCode ?? null,
      stdout: result.stdout.slice(0, MAX_OUTPUT_BYTES),
      stderr: result.stderr.slice(0, MAX_OUTPUT_BYTES),
      durationMs: Date.now() - start,
      truncated,
    };
  } catch (err) {
    return {
      exitCode: null,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
      truncated: false,
    };
  }
}
