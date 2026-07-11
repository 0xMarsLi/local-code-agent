import { z } from "zod";

export const DelegateImplementationInputSchema = z.object({
  task: z.string().min(10).max(8_000),
  plan: z.array(z.string().min(3).max(2_000)).min(1).max(30),
  acceptanceCriteria: z.array(z.string().min(3).max(2_000)).min(1).max(30),
  relevantHints: z.array(z.string().max(2_000)).max(30).optional(),
  likelyPaths: z.array(z.string().max(500)).max(50).optional(),
  allowedPaths: z.array(z.string().max(500)).max(50).optional(),
  forbiddenPaths: z.array(z.string().max(500)).max(50).optional(),
  verificationCommands: z.array(z.string().min(1).max(1_000)).max(20).optional(),
  maxIterations: z.number().int().min(1).max(20).optional(),
  workingDirectory: z.string().max(2_000).optional(),
});

export type DelegateImplementationInput = z.infer<typeof DelegateImplementationInputSchema>;

export interface ImplementationResult {
  status: "completed" | "partial" | "failed" | "rejected";
  summary: string;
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
    modelLoadDurationMs?: number;
    evaluationDurationMs?: number;
  };
  // Path to human-readable task log for this run
  taskLogPath?: string;
  // Short ID for use with get_task_log
  taskId?: string;
}
