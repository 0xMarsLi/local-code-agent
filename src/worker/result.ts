import { type ImplementationResult, type TaskReason, type EscalationReason } from "./session.js";

const MAX_DIFF_CHARS = 40_000;
const MAX_COMMAND_SUMMARY = 4_000;
const MAX_SUMMARY = 2_000;
const MAX_REMAINING_ISSUES = 20;

export function compactResult(result: ImplementationResult): ImplementationResult {
  const diff = result.diff.slice(0, MAX_DIFF_CHARS);
  const diffTruncated = result.diff.length > MAX_DIFF_CHARS;

  const commandsRun = result.commandsRun.map((cmd) => ({
    ...cmd,
    outputSummary: cmd.outputSummary.slice(0, MAX_COMMAND_SUMMARY),
    truncated: cmd.truncated || cmd.outputSummary.length > MAX_COMMAND_SUMMARY,
  }));

  return {
    ...result,
    diff,
    diffTruncated,
    commandsRun,
    summary: result.summary.slice(0, MAX_SUMMARY),
    remainingIssues: result.remainingIssues.slice(0, MAX_REMAINING_ISSUES),
  };
}

export function makeInvalidInputResult(reason: string): ImplementationResult {
  return {
    status: "failed",
    reason: "invalid_task",
    summary: reason,
    warnings: [],
    inspectedFiles: [],
    changedFiles: [],
    commandsRun: [],
    criteria: [],
    testsPassed: null,
    diff: "",
    diffTruncated: false,
    remainingIssues: [reason],
    metrics: { iterations: 0, durationMs: 0 },
  };
}

export function makeNeedsCloudAgentResult(
  escalationReason: EscalationReason,
  summary: string
): ImplementationResult {
  return {
    status: "needs_cloud_agent",
    reason: escalationReason,
    summary,
    warnings: [],
    inspectedFiles: [],
    changedFiles: [],
    commandsRun: [],
    criteria: [],
    testsPassed: null,
    diff: "",
    diffTruncated: false,
    remainingIssues: [summary],
    metrics: { iterations: 0, durationMs: 0 },
  };
}

export function makeCancelledResult(
  partial: Partial<ImplementationResult> = {}
): ImplementationResult {
  return {
    status: "cancelled",
    reason: "cancelled",
    summary: "Task was cancelled.",
    warnings: [],
    inspectedFiles: [],
    changedFiles: [],
    commandsRun: [],
    criteria: [],
    testsPassed: null,
    diff: "",
    diffTruncated: false,
    remainingIssues: [],
    metrics: { iterations: 0, durationMs: 0 },
    ...partial,
  };
}

export function makeFailedResult(
  summary: string,
  reason: TaskReason = "worker_error",
  warnings: string[] = [],
  partial: Partial<ImplementationResult> = {}
): ImplementationResult {
  return {
    status: "failed",
    reason,
    summary,
    warnings,
    inspectedFiles: [],
    changedFiles: [],
    commandsRun: [],
    criteria: [],
    testsPassed: null,
    diff: "",
    diffTruncated: false,
    remainingIssues: [summary],
    metrics: { iterations: 0, durationMs: 0 },
    ...partial,
  };
}

/** What the cloud agent receives. Compact JSON: indentation is tokens the cloud agent pays for. */
export function serializeResult(result: ImplementationResult): string {
  return JSON.stringify(result);
}
