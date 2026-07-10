import pc from "picocolors";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

let currentLevel: LogLevel = "info";

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

function shouldLog(level: LogLevel): boolean {
  return LEVELS[level] >= LEVELS[currentLevel];
}

// All output goes to stderr so stdout remains clean for MCP JSON-RPC
function write(message: string): void {
  process.stderr.write(message + "\n");
}

const CREDENTIAL_PATTERN =
  /(?:password|secret|token|key|auth|credential)[\s=:]+\S+/gi;

function redact(msg: string): string {
  return msg.replace(CREDENTIAL_PATTERN, "[REDACTED]");
}

export const logger = {
  debug(msg: string, ...args: unknown[]): void {
    if (!shouldLog("debug")) return;
    write(pc.gray(`[debug] ${redact(msg)}`) + (args.length ? " " + JSON.stringify(args) : ""));
  },
  info(msg: string): void {
    if (!shouldLog("info")) return;
    write(redact(msg));
  },
  warn(msg: string): void {
    if (!shouldLog("warn")) return;
    write(pc.yellow(`[warn] ${redact(msg)}`));
  },
  error(msg: string, err?: unknown): void {
    if (!shouldLog("error")) return;
    const detail = err instanceof Error ? `: ${err.message}` : err ? `: ${String(err)}` : "";
    write(pc.red(`[error] ${redact(msg)}${detail}`));
  },
  success(msg: string): void {
    write(pc.green(`✓ ${msg}`));
  },
  step(msg: string): void {
    write(pc.cyan(`  ${msg}`));
  },
};
