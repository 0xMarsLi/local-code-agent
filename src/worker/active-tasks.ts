/**
 * Registry for the single active task in flight.
 * Supports cancellation via AbortController and graceful shutdown.
 */

export interface ActiveTask {
  taskId: string;
  controller: AbortController;
  startedAt: number;
  workspacePath?: string;
}

export class ActiveTaskRegistry {
  private task: ActiveTask | null = null;
  private accepting = true;

  /**
   * Registers a task as the active task.
   * Returns false if a task is already running or the registry is not accepting new tasks.
   */
  tryRegister(task: ActiveTask): boolean {
    if (!this.accepting || this.task !== null) return false;
    this.task = task;
    return true;
  }

  unregister(taskId: string): void {
    if (this.task?.taskId === taskId) {
      this.task = null;
    }
  }

  getActive(): ActiveTask | null {
    return this.task;
  }

  /**
   * Aborts the active task if one is running.
   */
  abortAll(): void {
    if (this.task) {
      this.task.controller.abort();
    }
  }

  /**
   * Stops the registry from accepting new tasks (for graceful shutdown).
   */
  stopAccepting(): void {
    this.accepting = false;
  }

  isAccepting(): boolean {
    return this.accepting;
  }
}

export const activeTaskRegistry = new ActiveTaskRegistry();
