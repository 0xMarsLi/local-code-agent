import { z } from "zod";

export const DelegateImplementationInputSchema = z.object({
  objective: z.string().min(10).max(8_000),
  acceptanceCriteria: z.array(z.string().min(3).max(2_000)).min(1).max(30),
  allowedPaths: z.array(z.string().min(1).max(500)).min(1).max(50),
  verificationCommands: z.array(z.string().min(1).max(1_000)).max(20).optional(),
  implementationGuidance: z.array(z.string().max(2_000)).max(30).optional(),
  forbiddenPaths: z.array(z.string().max(500)).max(50).optional(),
  maxIterations: z.number().int().min(1).max(20).optional(),
  workingDirectory: z.string().max(2_000).optional(),
});

export type DelegateImplementationInput = z.infer<typeof DelegateImplementationInputSchema>;

export type EscalationReason =
  | "requirements_ambiguous"
  | "architecture_decision_required"
  | "scope_too_large"
  | "missing_context"
  | "unsafe_change_required"
  | "repeated_failure";

export type TaskReason =
  | "completed"
  | "invalid_task"
  | "ambiguous_task"
  | "unsupported_repository_state"
  | "worker_error"
  | "verification_failed"
  | "timed_out"
  | "iteration_limit"
  | "requirements_ambiguous"
  | "architecture_decision_required"
  | "scope_too_large"
  | "missing_context"
  | "unsafe_change_required"
  | "repeated_failure"
  | "policy_violation"
  | "cleanup_failed"
  | "cancelled";

export interface ImplementationResult {
  status: "completed" | "failed" | "timed_out" | "needs_cloud_agent" | "cancelled";
  reason: TaskReason;
  summary: string;
  warnings: string[];
  inspectedFiles: string[];
  changedFiles: string[];
  commandsRun: Array<{
    command: string;
    exitCode: number | null;
    durationMs: number;
    outputSummary: string;
    truncated: boolean;
  }>;
  criteria: Array<{
    criterion: string;
    status: "passed" | "failed" | "not_verified";
    evidence?: string;
  }>;
  testsPassed: boolean | null;
  diff: string;
  diffTruncated: boolean;
  remainingIssues: string[];
  metrics: {
    iterations: number;
    durationMs: number;
    localPromptTokens?: number;
    localCompletionTokens?: number;
    /** Tool output the worker consumed plus tokens it generated (estimate). */
    offloadedTokens?: number;
    /** Estimated cloud-agent context saved by delegating; see observability/savings.ts. */
    savings?: { offloadedTokens: number; returnedTokens: number; savedTokens: number; savedPct: number };
    modelLoadDurationMs?: number;
    evaluationDurationMs?: number;
  };
  taskLogPath?: string;
  taskId?: string;
}
