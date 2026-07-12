/**
 * Cancellation primitives for task execution.
 * Single source of truth: AbortSignal drives all cancellation.
 */

export class TaskCancelledError extends Error {
  readonly code = "TASK_CANCELLED" as const;

  constructor() {
    super("Task cancelled");
    this.name = "TaskCancelledError";
  }
}

export function isTaskCancelledError(e: unknown): e is TaskCancelledError {
  return e instanceof TaskCancelledError;
}

/**
 * Throws TaskCancelledError if the provided signal is already aborted.
 * Call this at key checkpoints in the execution pipeline.
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TaskCancelledError();
}
