export const DEFAULT_LIMITS = {
  parallelTasks: 1,
  maxIterations: 8,
  maxInvalidToolCalls: 3,
  maxChangedFiles: 10,
  maxInspectedFiles: 100,
  maxReadBytesPerFile: 200_000,
  maxTaskDurationSeconds: 1800,
  maxCommandDurationSeconds: 600,
  maxCommandOutputBytes: 200_000,
} as const;

export interface WorkerLimits {
  maxIterations: number;
  maxInvalidToolCalls: number;
  maxChangedFiles: number;
  maxInspectedFiles: number;
  maxTaskDurationMs: number;
  maxCommandDurationMs: number;
}

export function buildLimits(overrides?: Partial<WorkerLimits>): WorkerLimits {
  return {
    maxIterations: overrides?.maxIterations ?? DEFAULT_LIMITS.maxIterations,
    maxInvalidToolCalls: overrides?.maxInvalidToolCalls ?? DEFAULT_LIMITS.maxInvalidToolCalls,
    maxChangedFiles: overrides?.maxChangedFiles ?? DEFAULT_LIMITS.maxChangedFiles,
    maxInspectedFiles: overrides?.maxInspectedFiles ?? DEFAULT_LIMITS.maxInspectedFiles,
    maxTaskDurationMs:
      (overrides?.maxTaskDurationMs ?? DEFAULT_LIMITS.maxTaskDurationSeconds * 1000),
    maxCommandDurationMs:
      (overrides?.maxCommandDurationMs ?? DEFAULT_LIMITS.maxCommandDurationSeconds * 1000),
  };
}
