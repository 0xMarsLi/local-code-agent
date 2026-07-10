export interface TaskMetrics {
  iterations: number;
  durationMs: number;
  localPromptTokens?: number;
  localCompletionTokens?: number;
  modelLoadDurationMs?: number;
  evaluationDurationMs?: number;
  toolCallCount: number;
  filesInspected: number;
  filesChanged: number;
  commandCount: number;
  status: "completed" | "partial" | "failed" | "rejected";
}

export function createMetrics(): TaskMetrics & { startMs: number } {
  return {
    startMs: Date.now(),
    iterations: 0,
    durationMs: 0,
    toolCallCount: 0,
    filesInspected: 0,
    filesChanged: 0,
    commandCount: 0,
    status: "failed",
  };
}

export function finalizeMetrics(
  m: TaskMetrics & { startMs: number }
): TaskMetrics {
  const { startMs, ...rest } = m;
  return { ...rest, durationMs: Date.now() - startMs };
}
