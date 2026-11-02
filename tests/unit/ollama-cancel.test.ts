import { describe, it, expect, vi, beforeEach } from "vitest";
import { TaskCancelledError, throwIfAborted } from "../../src/worker/cancellation.js";

/**
 * Integration test for the pending-Ollama-request cancellation path:
 *   runWorkerLoop → client.chat pending → AbortController.abort()
 *   → fetch aborted → TaskCancelledError → loop exits with kind="cancelled"
 *
 * We use a mock OllamaClient whose chat() simulates a fetch AbortError,
 * which is exactly what the real client converts to TaskCancelledError.
 */

// Minimal LoopContext shape without spinning up filesystem or worktrees
const NOOP_POLICY = {
  isPathPermitted: () => ({ permitted: true }),
  isCommandPermitted: () => ({ permitted: true }),
  workspaceRoot: "/tmp/fake",
};

const NOOP_LIMITS = {
  maxIterations: 5,
  maxChangedFiles: 10,
  maxTaskDurationMs: 60_000,
  maxCommandDurationMs: 10_000,
};

describe("pending Ollama request cancellation", () => {
  it("AbortController.abort() causes loop to exit with cancelled", async () => {
    const controller = new AbortController();

    // Mock client: chat hangs until signal is aborted, then throws TaskCancelledError
    const mockClient = {
      chat: vi.fn().mockImplementation(async (params: { signal?: AbortSignal }) => {
        return new Promise<never>((_, reject) => {
          const onAbort = () => reject(new TaskCancelledError());
          if (params.signal?.aborted) {
            reject(new TaskCancelledError());
            return;
          }
          params.signal?.addEventListener("abort", onAbort, { once: true });
        });
      }),
    };

    // Import the loop module dynamically to avoid top-level side effects
    const { runWorkerLoop } = await import("../../src/worker/loop.js");

    const loopPromise = runWorkerLoop(
      mockClient as never,
      "Implement X",
      {
        ollamaModel: "test-model",
        repositoryRoot: "/tmp/fake",
        policy: NOOP_POLICY as never,
        limits: NOOP_LIMITS,
        contextWindow: 32768,
        signal: controller.signal,
      }
    );

    // Abort while chat is pending
    controller.abort();

    const state = await loopPromise;

    expect(state.termination?.kind).toBe("cancelled");
    // iterations is incremented before the chat call, so exactly 1 partial iteration ran
    expect(state.iterations).toBe(1);
  });

  it("pre-aborted signal causes immediate cancellation without calling chat", async () => {
    const controller = new AbortController();
    controller.abort(); // pre-abort

    const mockClient = {
      chat: vi.fn(),
    };

    const { runWorkerLoop } = await import("../../src/worker/loop.js");

    const state = await runWorkerLoop(
      mockClient as never,
      "Implement X",
      {
        ollamaModel: "test-model",
        repositoryRoot: "/tmp/fake",
        policy: NOOP_POLICY as never,
        limits: NOOP_LIMITS,
        contextWindow: 32768,
        signal: controller.signal,
      }
    );

    expect(state.termination?.kind).toBe("cancelled");
    // Chat should never have been called
    expect(mockClient.chat).not.toHaveBeenCalled();
  });
});

describe("MCP handler signal forwarding", () => {
  it("handleDelegateImplementation passes signal through to runDelegate", async () => {
    // Mock runDelegate to capture the options it receives
    let capturedSignal: AbortSignal | undefined;

    vi.doMock("../../src/worker/runner.js", () => ({
      runDelegate: vi.fn().mockImplementation(
        (_input: unknown, _config: unknown, options?: { signal?: AbortSignal }) => {
          capturedSignal = options?.signal;
          return Promise.resolve({
            status: "completed",
            reason: "completed",
            summary: "ok",
            warnings: [],
            inspectedFiles: [],
            changedFiles: [],
            commandsRun: [],
            criteria: [],
            testsPassed: true,
            diff: "",
            diffTruncated: false,
            remainingIssues: [],
            metrics: { iterations: 0, durationMs: 0 },
          });
        }
      ),
    }));

    vi.doMock("../../src/config/store.js", () => ({
      loadConfig: vi.fn().mockResolvedValue({}),
    }));

    const controller = new AbortController();

    // Dynamically import after mocks are set up
    const { handleDelegateImplementation } = await import(
      "../../src/mcp/tools/delegate-implementation.js"
    );

    const validInput = {
      objective: "Add a test",
      acceptanceCriteria: ["test passes"],
      allowedPaths: ["src/**"],
      verificationCommands: ["npm test"],
    };

    await handleDelegateImplementation(validInput, controller.signal);

    expect(capturedSignal).toBe(controller.signal);

    vi.doUnmock("../../src/worker/runner.js");
    vi.doUnmock("../../src/config/store.js");
  });
});

describe("busy and shutdown result semantics", () => {
  it("throwIfAborted correctly propagates TaskCancelledError for downstream callers", () => {
    const controller = new AbortController();
    controller.abort();
    expect(() => throwIfAborted(controller.signal)).toThrow(TaskCancelledError);
  });
});
