import { describe, it, expect, beforeEach } from "vitest";
import { ActiveTaskRegistry } from "../../src/worker/active-tasks.js";

/**
 * Tests for the result-semantic contracts of the active task registry,
 * specifically the busy and shutdown guard behaviors exercised by runDelegate.
 */

function makeTask(id = "task-1") {
  return {
    taskId: id,
    controller: new AbortController(),
    startedAt: Date.now(),
  };
}

describe("ActiveTaskRegistry busy semantics", () => {
  let registry: ActiveTaskRegistry;

  beforeEach(() => {
    registry = new ActiveTaskRegistry();
  });

  it("tryRegister returns false when another task is already active", () => {
    registry.tryRegister(makeTask("a"));
    const result = registry.tryRegister(makeTask("b"));
    expect(result).toBe(false);
  });

  it("tryRegister returns true when slot is free and accepting", () => {
    expect(registry.tryRegister(makeTask("a"))).toBe(true);
  });

  it("tryRegister returns false when not accepting (shutdown)", () => {
    registry.stopAccepting();
    expect(registry.tryRegister(makeTask("a"))).toBe(false);
  });

  it("unregister frees the slot so a new task can register", () => {
    registry.tryRegister(makeTask("a"));
    registry.unregister("a");
    expect(registry.tryRegister(makeTask("b"))).toBe(true);
  });
});

describe("shutdown semantics contract", () => {
  it("isAccepting returns false after stopAccepting", () => {
    const registry = new ActiveTaskRegistry();
    registry.stopAccepting();
    expect(registry.isAccepting()).toBe(false);
  });

  it("stopAccepting is idempotent", () => {
    const registry = new ActiveTaskRegistry();
    registry.stopAccepting();
    registry.stopAccepting();
    expect(registry.isAccepting()).toBe(false);
  });

  it("abortAll aborts the active task controller", () => {
    const registry = new ActiveTaskRegistry();
    const task = makeTask("x");
    registry.tryRegister(task);
    registry.abortAll();
    expect(task.controller.signal.aborted).toBe(true);
  });

  it("abortAll is safe when no task is active", () => {
    const registry = new ActiveTaskRegistry();
    expect(() => registry.abortAll()).not.toThrow();
  });
});
