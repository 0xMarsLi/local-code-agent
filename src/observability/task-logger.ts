import { writeFile, appendFile, mkdir, readdir, unlink, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { getConfigDir } from "../config/store.js";
import { redactSensitive } from "../security/redaction.js";

// ─── Event types ────────────────────────────────────────────────────────────

export type ToolEventKind =
  | "list_files"
  | "search_code"
  | "read_file"
  | "edit_file"
  | "apply_patch"
  | "write_file"
  | "run_command"
  | "get_git_status"
  | "get_git_diff"
  | "finish_task"
  | "escalate_task";

export interface TaskStartEvent {
  type: "task_start";
  ts: number;
  taskId: string;
  task: string;
  model: string;
  maxIterations: number;
  repoRoot: string;
}

export interface IterationEvent {
  type: "iteration";
  ts: number;
  iteration: number;
  tool: ToolEventKind;
  // tool-specific slim payload (no file contents)
  detail: Record<string, unknown>;
}

export interface CommandResultEvent {
  type: "command_result";
  ts: number;
  iteration: number;
  command: string;
  exitCode: number | null;
  durationMs: number;
  // truncated for human log; full stored in task file
  outputPreview: string;
}

export interface ModelTurnEvent {
  type: "model_turn";
  ts: number;
  iteration: number;
  role: "assistant" | "tool";
  // full content including tool_calls
  content: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
}

export interface ContextCompactedEvent {
  type: "context_compacted";
  ts: number;
  iteration: number;
  /** Tool results replaced by stubs in this pass. */
  elided: number;
  beforeTokens: number;
  afterTokens: number;
  budgetTokens: number;
}

export interface TaskEndEvent {
  type: "task_end";
  ts: number;
  taskId: string;
  status: "completed" | "failed" | "timed_out" | "needs_cloud_agent" | "cancelled";
  summary: string;
  iterations: number;
  durationMs: number;
  filesChanged: string[];
  filesInspected: string[];
  commandsRun: number;
  testsPassed: boolean | null;
  promptTokens?: number;
  completionTokens?: number;
}

export type TaskEvent =
  | TaskStartEvent
  | IterationEvent
  | CommandResultEvent
  | ModelTurnEvent
  | ContextCompactedEvent
  | TaskEndEvent;

// Summary stored in tasks.jsonl — one line per completed task
export interface TaskSummary {
  ts: number;
  taskId: string;
  repo: string;
  repoName: string;
  status: "completed" | "failed" | "timed_out" | "needs_cloud_agent" | "cancelled";
  task: string;
  iterations: number;
  durationMs: number;
  filesChanged: number;
  commandsRun: number;
  testsPassed: boolean | null;
  promptTokens?: number;
  completionTokens?: number;
}

// ─── Paths ──────────────────────────────────────────────────────────────────

export function repoHash(repoRoot: string): string {
  return createHash("sha1").update(repoRoot).digest("hex").slice(0, 8);
}

export function projectLogDir(repoRoot: string): string {
  return join(getConfigDir(), "logs", "projects", repoHash(repoRoot));
}

export function globalLogDir(): string {
  return join(getConfigDir(), "logs", "global");
}

// ─── TaskLogger ─────────────────────────────────────────────────────────────

const TASK_RETENTION_DAYS = 7;

export class TaskLogger {
  private events: TaskEvent[] = [];
  private projectDir: string;
  private taskFile: string;
  private lastTaskLog: string;
  private lastTaskDiff: string;
  private summaryFile: string;
  private globalUsageFile: string;

  constructor(
    taskId: string,
    private readonly repoRoot: string,
    private readonly repoName: string
  ) {
    this.projectDir = projectLogDir(repoRoot);
    this.taskFile = join(this.projectDir, "tasks", `${taskId}.json`);
    this.lastTaskLog = join(this.projectDir, "last-task.log");
    this.lastTaskDiff = join(this.projectDir, "last-task.diff");
    this.summaryFile = join(this.projectDir, "tasks.jsonl");
    this.globalUsageFile = join(globalLogDir(), "usage.jsonl");
  }

  async init(): Promise<void> {
    await mkdir(join(this.projectDir, "tasks"), { recursive: true });
    await mkdir(globalLogDir(), { recursive: true });

    // Write project meta
    await writeFile(
      join(this.projectDir, "meta.json"),
      JSON.stringify({ path: this.repoRoot, name: this.repoName }, null, 2),
      "utf-8"
    );

    // Clear last-task.log
    await writeFile(this.lastTaskLog, "", "utf-8");

    // Prune old task files
    await this.pruneOldTasks();
  }

  emit(event: TaskEvent): void {
    this.events.push(event);
    // Fire-and-forget append to human log
    void this.appendHumanLine(event);
  }

  private async appendHumanLine(event: TaskEvent): Promise<void> {
    const line = formatHumanLine(event);
    if (line) {
      await appendFile(this.lastTaskLog, line + "\n", "utf-8");
    }
  }

  async writeDiff(diff: string): Promise<void> {
    await writeFile(this.lastTaskDiff, diff, "utf-8");
  }

  async flush(summary: TaskSummary): Promise<void> {
    // Write full task JSON (model dialogue + all events)
    await writeFile(
      this.taskFile,
      JSON.stringify({ summary, events: this.events }, null, 2),
      "utf-8"
    );

    // Append summary line to project tasks.jsonl
    await appendFile(
      this.summaryFile,
      JSON.stringify(summary) + "\n",
      "utf-8"
    );

    // Append to global usage
    const usageLine = {
      ts: summary.ts,
      status: summary.status,
      iterations: summary.iterations,
      durationMs: summary.durationMs,
      filesChanged: summary.filesChanged,
      promptTokens: summary.promptTokens,
      completionTokens: summary.completionTokens,
    };
    await appendFile(
      this.globalUsageFile,
      JSON.stringify(usageLine) + "\n",
      "utf-8"
    );
  }

  getLastTaskLogPath(): string {
    return this.lastTaskLog;
  }

  getLastTaskDiffPath(): string {
    return this.lastTaskDiff;
  }

  getTaskFilePath(): string {
    return this.taskFile;
  }

  private async pruneOldTasks(): Promise<void> {
    const tasksDir = join(this.projectDir, "tasks");
    const cutoff = Date.now() - TASK_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    try {
      const files = await readdir(tasksDir);
      for (const f of files) {
        const p = join(tasksDir, f);
        try {
          const raw = await readFile(p, "utf-8");
          const data = JSON.parse(raw) as { summary?: { ts?: number } };
          if ((data.summary?.ts ?? 0) < cutoff) {
            await unlink(p);
          }
        } catch {
          // skip unreadable files
        }
      }
    } catch {
      // tasksDir may not exist yet
    }
  }
}

// ─── Human-readable formatter ────────────────────────────────────────────────

function ts(event: TaskEvent): string {
  return new Date(event.ts).toISOString().slice(11, 19);
}

const TOOL_ICON: Record<ToolEventKind, string> = {
  list_files: "📂",
  search_code: "🔍",
  read_file: "📖",
  edit_file: "✏️ ",
  apply_patch: "✏️ ",
  write_file: "📝",
  run_command: "⚙️ ",
  get_git_status: "🔀",
  get_git_diff: "🔀",
  finish_task: "✅",
  escalate_task: "⬆️ ",
};

function formatHumanLine(event: TaskEvent): string | null {
  switch (event.type) {
    case "task_start":
      return [
        ``,
        `[${ts(event)}] ▶  delegate_implementation`,
        `           task: ${event.task.slice(0, 120)}`,
        `           model: ${event.model}  |  max ${event.maxIterations} iter  |  ${event.repoRoot}`,
      ].join("\n");

    case "iteration": {
      const icon = TOOL_ICON[event.tool] ?? "·";
      const detail = formatIterDetail(event.tool, event.detail);
      return `[${ts(event)}] ${icon} iter ${event.iteration}  ${event.tool}  ${detail}`;
    }

    case "command_result": {
      const status = event.exitCode === 0 ? "✓" : "✗";
      const preview = redactSensitive(event.outputPreview)
        .split("\n")
        .slice(0, 6)
        .map((l) => `           │ ${l}`)
        .join("\n");
      return [
        `           └── exit ${event.exitCode ?? "?"} ${status}  ${event.durationMs}ms`,
        preview,
      ]
        .filter(Boolean)
        .join("\n");
    }

    case "model_turn":
      // Model dialogue — not shown in human log (stored in task file)
      return null;

    case "context_compacted":
      return `[${ts(event)}] ✂  iter ${event.iteration}  context  elided ${event.elided} earlier tool results  (~${event.beforeTokens} → ~${event.afterTokens} / ${event.budgetTokens} tokens)`;

    case "task_end": {
      const statusIcon =
        event.status === "completed" ? "✅" :
        event.status === "timed_out" ? "⏱ " :
        event.status === "needs_cloud_agent" ? "⬆️ " :
        event.status === "cancelled" ? "🚫" :
        event.status === "failed" ? "❌" : "❌";
      const changed = event.filesChanged.length > 0
        ? `  changed: ${event.filesChanged.join(", ")}`
        : "";
      const tokens = event.promptTokens != null
        ? `  tokens: ${event.promptTokens}p / ${event.completionTokens ?? 0}c`
        : "";
      return [
        `[${ts(event)}] ${statusIcon} ${event.status}  ${event.iterations} iter · ${Math.round(event.durationMs / 1000)}s${changed}${tokens}`,
        `           ${event.summary.slice(0, 160)}`,
        ``,
      ].join("\n");
    }
  }
}

function formatIterDetail(tool: ToolEventKind, detail: Record<string, unknown>): string {
  switch (tool) {
    case "list_files":
      return `${detail.directory ?? "."}  (${detail.fileCount ?? "?"} files)`;
    case "search_code":
      return `"${detail.query}"  →  ${detail.matchCount ?? "?"} matches`;
    case "read_file": {
      const range = detail.startLine != null ? `:${detail.startLine}-${detail.endLine}` : "";
      return `${detail.path}${range}  (${detail.totalLines ?? "?"} lines, ${detail.bytes ?? "?"} bytes)`;
    }
    case "edit_file":
    case "apply_patch":
      return `${detail.path}`;
    case "write_file":
      return `${detail.path}`;
    case "run_command":
      return `${detail.command}`;
    case "get_git_status":
    case "get_git_diff":
      return "";
    case "finish_task":
      return `${detail.summary ?? ""}`;
    case "escalate_task":
      return `${detail.reason ?? ""}  ${detail.summary ?? ""}`;
  }
}

// ─── Read helpers for CLI and MCP ────────────────────────────────────────────

export async function readLastTaskLog(repoRoot: string): Promise<string> {
  const path = join(projectLogDir(repoRoot), "last-task.log");
  return readFile(path, "utf-8").catch(() => "(no log found)");
}

export async function readLastTaskDiff(repoRoot: string): Promise<string> {
  const path = join(projectLogDir(repoRoot), "last-task.diff");
  return readFile(path, "utf-8").catch(() => "(no diff found)");
}

export async function readTaskFile(
  repoRoot: string,
  taskId: string
): Promise<{ summary: TaskSummary; events: TaskEvent[] } | null> {
  const path = join(projectLogDir(repoRoot), "tasks", `${taskId}.json`);
  try {
    const raw = await readFile(path, "utf-8");
    return JSON.parse(raw) as { summary: TaskSummary; events: TaskEvent[] };
  } catch {
    return null;
  }
}

export async function readProjectSummaries(
  repoRoot: string,
  limit = 50
): Promise<TaskSummary[]> {
  const path = join(projectLogDir(repoRoot), "tasks.jsonl");
  try {
    const raw = await readFile(path, "utf-8");
    const lines = raw.trim().split("\n").filter(Boolean);
    return lines
      .slice(-limit)
      .map((l) => JSON.parse(l) as TaskSummary)
      .reverse();
  } catch {
    return [];
  }
}

export async function readGlobalUsage(): Promise<
  Array<{ ts: number; status: string; iterations: number; durationMs: number; filesChanged: number; promptTokens?: number; completionTokens?: number }>
> {
  const path = join(globalLogDir(), "usage.jsonl");
  try {
    const raw = await readFile(path, "utf-8");
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
