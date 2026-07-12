import { describe, it, expect } from "vitest";
import {
  TaskCancelledError,
  isTaskCancelledError,
  throwIfAborted,
} from "../../src/worker/cancellation.js";

describe("TaskCancelledError", () => {
  it("has the correct name and code", () => {
    const err = new TaskCancelledError();
    expect(err.name).toBe("TaskCancelledError");
    expect(err.code).toBe("TASK_CANCELLED");
    expect(err.message).toBe("Task cancelled");
  });

  it("is an instance of Error", () => {
    expect(new TaskCancelledError()).toBeInstanceOf(Error);
  });
});

describe("isTaskCancelledError", () => {
  it("returns true for TaskCancelledError", () => {
    expect(isTaskCancelledError(new TaskCancelledError())).toBe(true);
  });

  it("returns false for plain Error", () => {
    expect(isTaskCancelledError(new Error("other"))).toBe(false);
  });

  it("returns false for non-errors", () => {
    expect(isTaskCancelledError("string")).toBe(false);
    expect(isTaskCancelledError(null)).toBe(false);
    expect(isTaskCancelledError(undefined)).toBe(false);
    expect(isTaskCancelledError(42)).toBe(false);
  });
});

describe("throwIfAborted", () => {
  it("does not throw when signal is undefined", () => {
    expect(() => throwIfAborted(undefined)).not.toThrow();
  });

  it("does not throw when signal is not aborted", () => {
    const controller = new AbortController();
    expect(() => throwIfAborted(controller.signal)).not.toThrow();
  });

  it("throws TaskCancelledError when signal is aborted", () => {
    const controller = new AbortController();
    controller.abort();
    expect(() => throwIfAborted(controller.signal)).toThrow(TaskCancelledError);
  });
});
