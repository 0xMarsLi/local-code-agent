import { describe, expect, it } from "vitest";
import { runWorkerLoop } from "../../src/worker/loop.js";
import { buildLimits } from "../../src/worker/limits.js";
import { OllamaHttpError, type OllamaChatMessage } from "../../src/ollama/client.js";

type Step = OllamaChatMessage | Error;
const call = (name: string, args: Record<string, unknown>): OllamaChatMessage => ({
  role: "assistant", content: "", tool_calls: [{ type: "function", function: { name, arguments: args } }],
});
const finish = () => call("finish_task", { summary: "done" });

function client(steps: Step[]) {
  let i = 0;
  return {
    calls: () => i,
    async chat() {
      const s = steps[i++];
      if (!s) throw new Error("script exhausted");
      if (s instanceof Error) throw s;
      return { message: s, metrics: {} };
    },
  };
}

const ctx = (maxInvalidToolCalls = 3) => ({
  ollamaModel: "m",
  repositoryRoot: "/tmp",
  policy: { repositoryRoot: "/tmp/does-not-exist-lca", allowedPaths: ["src/"], forbiddenPaths: [], denySensitiveFiles: true },
  limits: buildLimits({ maxIterations: 10, maxInvalidToolCalls }),
  contextWindow: 16384,
});

const malformed = () => new OllamaHttpError(500, '{"error":"XML syntax error on line 3: element <function> closed by </parameter>"}');

describe("malformed model output", () => {
  it("samples again instead of failing the task", async () => {
    const c = client([malformed(), finish()]);
    const s = await runWorkerLoop(c as never, "task", ctx());
    expect(s.termination?.kind).toBe("finish_requested");
    expect(c.calls()).toBe(2);
  });

  it("still gives up when the model keeps producing garbage", async () => {
    const c = client([malformed(), malformed(), malformed(), malformed()]);
    const s = await runWorkerLoop(c as never, "task", ctx());
    expect(s.termination?.kind).toBe("failed");
  });

  it("does not retry other server errors", async () => {
    const c = client([new OllamaHttpError(500, "model runner has unexpectedly stopped, out of memory"), finish()]);
    // An out-of-memory crash is not a bad sample; retrying would just crash again.
    const s = await runWorkerLoop(c as never, "task", ctx());
    expect(c.calls()).toBe(1);
    expect(s.termination).toMatchObject({ kind: "failed", reason: "worker_error" });
  });
});

describe("invalid tool call accounting", () => {
  it("a denied or failing tool is feedback, not an invalid call", async () => {
    const c = client([
      call("read_file", { path: ".env" }),
      call("read_file", { path: "missing.ts" }),
      call("write_file", { path: "outside.ts", content: "x" }),
      call("read_file", { path: "also-missing.ts" }),
      finish(),
    ]);
    const s = await runWorkerLoop(c as never, "task", ctx(3));
    expect(s.termination?.kind).toBe("finish_requested");
    expect(s.invalidToolCalls).toBe(0);
  });

  it("unknown tools and missing arguments still count", async () => {
    const c = client([call("delete_repo", {}), call("read_file", {}), call("apply_patch", { path: "a" }), finish()]);
    const s = await runWorkerLoop(c as never, "task", ctx(3));
    expect(s.termination).toMatchObject({ kind: "failed", reason: "invalid_tool_calls" });
  });
});

describe("request options", () => {
  it("sends sampling, num_ctx and a per-turn output cap with every request", async () => {
    const seen: Array<Record<string, unknown> | undefined> = [];
    const c = { async chat(p: { options?: Record<string, unknown> }) { seen.push(p.options); return { message: finish(), metrics: {} }; } };
    await runWorkerLoop(c as never, "task", { ...ctx(), sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 } });
    expect(seen[0]).toMatchObject({ num_ctx: 16384, num_predict: 4096, temperature: 0.6, top_p: 0.95, top_k: 20 });
  });
});
