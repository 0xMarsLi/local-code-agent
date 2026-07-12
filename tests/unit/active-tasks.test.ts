import { describe, it, expect, beforeEach } from "vitest";
import { ActiveTaskRegistry } from "../../src/worker/active-tasks.js";

// We test through a fresh registry instance per test (not the singleton)
// by importing the class directly.

describe("ActiveTaskRegistry", () => {
  let registry: ActiveTaskRegistry;

  beforeEach(() => {
    // Create a fresh instance for each test
    registry = new ActiveTaskRegistry();
  });

  it("registers a task successfully when empty", () => {
    const controller = new AbortController();
    const ok = registry.tryRegister({ taskId: "t1", controller, startedAt: Date.now() });
    expect(ok).toBe(true);
    expect(registry.getActive()?.taskId).toBe("t1");
  });

  it("returns false on second register while busy", () => {
    const c1 = new AbortController();
    const c2 = new AbortController();
    registry.tryRegister({ taskId: "t1", controller: c1, startedAt: Date.now() });
    const ok = registry.tryRegister({ taskId: "t2", controller: c2, startedAt: Date.now() });
    expect(ok).toBe(false);
    expect(registry.getActive()?.taskId).toBe("t1");
  });

  it("unregisters a task by taskId", () => {
    const controller = new AbortController();
    registry.tryRegister({ taskId: "t1", controller, startedAt: Date.now() });
    registry.unregister("t1");
    expect(registry.getActive()).toBeNull();
  });

  it("unregister with wrong taskId is a no-op", () => {
    const controller = new AbortController();
    registry.tryRegister({ taskId: "t1", controller, startedAt: Date.now() });
    registry.unregister("other");
    expect(registry.getActive()?.taskId).toBe("t1");
  });

  it("abortAll cancels the active task", () => {
    const controller = new AbortController();
    registry.tryRegister({ taskId: "t1", controller, startedAt: Date.now() });
    registry.abortAll();
    expect(controller.signal.aborted).toBe(true);
  });

  it("abortAll is safe when no active task", () => {
    expect(() => registry.abortAll()).not.toThrow();
  });

  it("stopAccepting rejects new registrations", () => {
    registry.stopAccepting();
    const controller = new AbortController();
    const ok = registry.tryRegister({ taskId: "t1", controller, startedAt: Date.now() });
    expect(ok).toBe(false);
    expect(registry.getActive()).toBeNull();
  });

  it("isAccepting starts true and becomes false after stopAccepting", () => {
    expect(registry.isAccepting()).toBe(true);
    registry.stopAccepting();
    expect(registry.isAccepting()).toBe(false);
  });

  it("allows re-registration after unregister", () => {
    const c1 = new AbortController();
    const c2 = new AbortController();
    registry.tryRegister({ taskId: "t1", controller: c1, startedAt: Date.now() });
    registry.unregister("t1");
    const ok = registry.tryRegister({ taskId: "t2", controller: c2, startedAt: Date.now() });
    expect(ok).toBe(true);
    expect(registry.getActive()?.taskId).toBe("t2");
  });
});
