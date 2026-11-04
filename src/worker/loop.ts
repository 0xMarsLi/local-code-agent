import {
  OllamaClient,
  type OllamaChatMessage,
  type OllamaTool,
  type OllamaUsageMetrics,
} from "../ollama/client.js";
import { type PathPolicy } from "../security/path-policy.js";
import { type WorkerLimits } from "./limits.js";
import { type EscalationReason } from "./session.js";
import { listFiles } from "../tools/list-files.js";
import { searchCode } from "../tools/search-code.js";
import { readFile } from "../tools/read-file.js";
import { applyPatch } from "../tools/apply-patch.js";
import { editFile } from "../tools/edit-file.js";
import { OllamaHttpError } from "../ollama/errors.js";
import { writeFile } from "../tools/write-file.js";
import { runCommand } from "../tools/run-command.js";
import { toolGetGitStatus } from "../tools/git-status.js";
import { toolGetGitDiff } from "../tools/git-diff.js";
import { logger } from "../observability/logger.js";
import { type TaskLogger } from "../observability/task-logger.js";
import { throwIfAborted, isTaskCancelledError } from "./cancellation.js";
import { ContextBudget, estimateTextTokens, fitToolResult } from "./context-budget.js";
import { type SandboxOptions } from "../security/sandbox.js";

export type LoopTermination =
  | { kind: "finish_requested"; summary: string; knownLimitations: string[] }
  | { kind: "escalated"; reason: EscalationReason; summary: string; observations: string[] }
  | { kind: "timed_out"; reason: "timed_out" | "iteration_limit" }
  | { kind: "failed"; reason: "worker_error" | "invalid_tool_calls"; summary: string }
  | { kind: "cancelled" };

export interface LoopContext {
  ollamaModel: string;
  repositoryRoot: string;
  policy: PathPolicy;
  limits: WorkerLimits;
  taskLogger?: TaskLogger;
  signal?: AbortSignal;
  /** Effective context window (tokens). Sent to Ollama as num_ctx and used for the budget. */
  contextWindow: number;
  /** Sampling, sent with every request (Ollama otherwise uses the Modelfile or its own defaults). */
  sampling?: { temperature: number; top_p?: number; top_k?: number };
  /** OS sandbox for run_command; undefined when unavailable or disabled. */
  sandbox?: SandboxOptions;
  /** Set by runWorkerLoop; tools read the per-call output cap from it. */
  budget?: ContextBudget;
}

export interface LoopState {
  messages: OllamaChatMessage[];
  iterations: number;
  invalidToolCalls: number;
  inspectedFiles: Set<string>;
  changedFiles: Set<string>;
  commandsRun: Array<{
    command: string;
    exitCode: number | null;
    durationMs: number;
    outputSummary: string;
    truncated: boolean;
  }>;
  aggregatedMetrics: OllamaUsageMetrics;
  /** Tool results the worker consumed + tokens it generated (estimate), for the savings stat. */
  offloadedTokens: number;
  startMs: number;
  termination?: LoopTermination;
}

const WORKER_TOOLS: OllamaTool[] = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files in the repository. Respects .gitignore.",
      parameters: {
        type: "object",
        properties: {
          directory: { type: "string", description: "Relative directory path (default: '.')" },
          pattern: { type: "string", description: "Glob pattern (default: '**/*')" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_code",
      description: "Search for text patterns in the repository.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query or regex" },
          directory: { type: "string", description: "Optional subdirectory to search" },
          file_pattern: { type: "string", description: "Optional file glob filter" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file's content. Large files are returned in chunks: use start_line/end_line, or the returned nextStartLine to continue.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          start_line: { type: "number" },
          end_line: { type: "number" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Preferred way to change an existing file: replace one exact block of text. old_text must match the file exactly (including indentation) and appear once. Read the file first.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          old_text: { type: "string", description: "Exact text currently in the file" },
          new_text: { type: "string", description: "Replacement text" },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "apply_patch",
      description: "Apply a unified diff patch to an existing file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          patch: { type: "string", description: "Unified diff patch string" },
        },
        required: ["path", "patch"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Write content to a new file (not for existing files — use apply_patch instead).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a permitted verification command (test, typecheck, lint).",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Command string to execute" },
          timeout_ms: { type: "number" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_git_status",
      description: "Get current git status.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_git_diff",
      description: "Get git diff of current changes.",
      parameters: {
        type: "object",
        properties: {
          paths: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "finish_task",
      description: "Signal that implementation is complete and all acceptance criteria are met.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "What was done" },
          knownLimitations: { type: "array", items: { type: "string" }, description: "Any known limitations or caveats" },
        },
        required: ["summary"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "escalate_task",
      description: "Signal that this task cannot be safely completed within the given constraints and should be handled by the primary agent.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            enum: [
              "requirements_ambiguous",
              "architecture_decision_required",
              "scope_too_large",
              "missing_context",
              "unsafe_change_required",
              "repeated_failure",
            ],
          },
          summary: { type: "string", description: "Explanation of why escalation is needed" },
          observations: { type: "array", items: { type: "string" }, description: "Relevant observations from the attempt" },
        },
        required: ["reason", "summary"],
      },
    },
  },
];

export async function runWorkerLoop(
  client: OllamaClient,
  systemPrompt: string,
  ctx: LoopContext
): Promise<LoopState> {
  // role "system": when the prompt still overflows, Ollama always keeps system messages and
  // truncates the oldest conversation turns instead. As a "user" turn the objective, criteria
  // and allowed paths were the first thing it dropped.
  const budget = new ContextBudget(ctx.contextWindow, WORKER_TOOLS);
  ctx.budget = budget;
  const state: LoopState = {
    messages: [{ role: "system", content: systemPrompt }],
    iterations: 0,
    invalidToolCalls: 0,
    inspectedFiles: new Set(),
    changedFiles: new Set(),
    commandsRun: [],
    aggregatedMetrics: {},
    offloadedTokens: 0,
    startMs: Date.now(),
  };

  while (true) {
    // Check cancellation at iteration start
    if (ctx.signal?.aborted) {
      state.termination = { kind: "cancelled" };
      break;
    }

    // Check limits
    if (state.iterations >= ctx.limits.maxIterations) {
      state.termination = { kind: "timed_out", reason: "iteration_limit" };
      break;
    }
    if (Date.now() - state.startMs > ctx.limits.maxTaskDurationMs) {
      state.termination = { kind: "timed_out", reason: "timed_out" };
      break;
    }
    if (state.invalidToolCalls >= ctx.limits.maxInvalidToolCalls) {
      state.termination = { kind: "failed", reason: "invalid_tool_calls", summary: "Too many invalid tool calls." };
      break;
    }

    state.iterations++;
    logger.debug(`Worker iteration ${state.iterations}`);

    // Keep the prompt inside the window ourselves instead of relying on silent truncation.
    if (budget.needsCompaction(state.messages)) {
      const c = budget.compact(state.messages);
      ctx.taskLogger?.emit({ type: "context_compacted", ts: Date.now(), iteration: state.iterations,
        elided: c.elided, beforeTokens: c.beforeTokens, afterTokens: c.afterTokens, budgetTokens: budget.promptBudget });
      logger.debug(`Context compacted: elided ${c.elided} tool results, ~${c.beforeTokens} → ~${c.afterTokens} tokens`);
    }
    if (!budget.fits(state.messages)) {
      state.termination = {
        kind: "escalated",
        reason: "scope_too_large",
        summary: `The conversation no longer fits the ${ctx.contextWindow}-token context window, even after removing earlier tool output.`,
        observations: [`Estimated prompt ~${budget.estimate(state.messages)} tokens, budget ${budget.promptBudget}.`],
      };
      break;
    }

    // Check cancellation before Ollama call
    throwIfAborted(ctx.signal);

    let response;
    try {
      response = await chatWithRetry(client, {
        model: ctx.ollamaModel,
        messages: state.messages,
        tools: WORKER_TOOLS,
        // Per-request num_ctx makes the memory guard's cap (8K/16K) actually take effect;
        // the Modelfile value alone would ignore it.
        options: { num_ctx: ctx.contextWindow, num_predict: budget.maxOutputTokens, ...ctx.sampling },
        signal: ctx.signal,
      }, state, ctx);
    } catch (err) {
      if (isTaskCancelledError(err)) {
        state.termination = { kind: "cancelled" };
        break;
      }
      state.termination = {
        kind: "failed",
        reason: "worker_error",
        summary: err instanceof Error ? err.message : String(err),
      };
      break;
    }

    // Check cancellation after Ollama response
    if (ctx.signal?.aborted) {
      state.termination = { kind: "cancelled" };
      break;
    }

    // Accumulate metrics
    if (response.metrics.promptTokens) {
      state.aggregatedMetrics.promptTokens =
        (state.aggregatedMetrics.promptTokens ?? 0) + response.metrics.promptTokens;
    }
    if (response.metrics.completionTokens) {
      state.aggregatedMetrics.completionTokens =
        (state.aggregatedMetrics.completionTokens ?? 0) + response.metrics.completionTokens;
    }
    if (!state.aggregatedMetrics.modelLoadDurationMs && response.metrics.modelLoadDurationMs) {
      state.aggregatedMetrics.modelLoadDurationMs = response.metrics.modelLoadDurationMs;
    }

    state.offloadedTokens += response.metrics.completionTokens ?? estimateTextTokens(response.message.content ?? "");

    // Log model turn (full content for diagnosis)
    ctx.taskLogger?.emit({
      type: "model_turn",
      ts: Date.now(),
      iteration: state.iterations,
      role: "assistant",
      content: response.message.content ?? "",
      toolCalls: response.message.tool_calls?.map((tc) => ({
        name: tc.function.name,
        args: tc.function.arguments,
      })),
    });

    state.messages.push(response.message);

    // No tool calls — prompt the model to use tools or signal completion
    if (!response.message.tool_calls?.length) {
      state.messages.push({
        role: "user",
        content: "Use tools to make progress, or call finish_task when done, or call escalate_task if you cannot proceed.",
      });
      continue;
    }

    // Process tool calls
    for (const toolCall of response.message.tool_calls) {
      // Check cancellation before each tool call
      if (ctx.signal?.aborted) {
        state.termination = { kind: "cancelled" };
        break;
      }

      let toolResult: unknown;
      try {
        toolResult = await executeToolCall(toolCall.function.name, toolCall.function.arguments, ctx, state);
      } catch (err) {
        if (isTaskCancelledError(err)) {
          state.termination = { kind: "cancelled" };
          break;
        }
        throw err;
      }

      const toolContent = fitToolResult(JSON.stringify(toolResult), budget.maxToolOutputChars());
      state.offloadedTokens += estimateTextTokens(toolContent);
      ctx.taskLogger?.emit({
        type: "model_turn",
        ts: Date.now(),
        iteration: state.iterations,
        role: "tool",
        content: toolContent,
      });
      state.messages.push({
        role: "tool",
        content: toolContent,
        tool_call_id: toolCall.id ?? toolCall.function.name,
      });
      // finish_task or escalate_task signals loop termination
      if (state.termination !== undefined) break;
    }
    if (state.termination !== undefined) break;
  }

  return state;
}

/** Re-sampling attempts after a malformed tool call before the task fails. */
const MALFORMED_OUTPUT_RETRIES = 2;

/**
 * One malformed sample (Ollama 500 while parsing the model's tool call) used to end the
 * whole task as worker_error. The request itself is fine, so sample again. Each retry
 * counts as an invalid tool call, so a model that keeps producing garbage still stops.
 */
async function chatWithRetry(
  client: OllamaClient,
  params: Parameters<OllamaClient["chat"]>[0],
  state: LoopState,
  ctx: LoopContext,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.chat(params);
    } catch (err) {
      const retryable = err instanceof OllamaHttpError && err.isMalformedModelOutput;
      if (!retryable || attempt >= MALFORMED_OUTPUT_RETRIES || state.invalidToolCalls + 1 >= ctx.limits.maxInvalidToolCalls) throw err;
      state.invalidToolCalls++;
      logger.warn(`Malformed tool call from the model, sampling again (${attempt + 1}/${MALFORMED_OUTPUT_RETRIES}): ${err.body.slice(0, 120)}`);
      throwIfAborted(ctx.signal);
    }
  }
}

/** Required string arguments per tool, from the tool schemas. */
const REQUIRED_ARGS: Record<string, string[]> = Object.fromEntries(
  WORKER_TOOLS.map((t) => [t.function.name, ((t.function.parameters as { required?: string[] }).required ?? [])]),
);

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  ctx: LoopContext,
  state: LoopState
): Promise<unknown> {
  logger.debug(`Tool call: ${name} ${JSON.stringify(args)}`);

  // Only malformed calls count toward maxInvalidToolCalls: unknown tool, or a required
  // argument missing. A tool that runs and reports a problem (path denied, file missing,
  // patch did not apply, command not permitted) is normal feedback the model can act on;
  // counting those ended tasks after three ordinary mistakes.
  const missing = (REQUIRED_ARGS[name] ?? []).filter((k) => args?.[k] === undefined || args?.[k] === null || (args?.[k] === "" && k !== "new_text"));
  if (REQUIRED_ARGS[name] && missing.length) {
    state.invalidToolCalls++;
    return { error: `Missing required argument(s) for ${name}: ${missing.join(", ")}` };
  }

  try {
    switch (name) {
      case "list_files": {
        const result = await listFiles(
          { directory: args.directory as string | undefined, pattern: args.pattern as string | undefined },
          ctx.policy
        );
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "list_files",
          detail: { directory: args.directory ?? ".", pattern: args.pattern, fileCount: result.files.length } });
        return result;
      }

      case "search_code": {
        const result = await searchCode(
          {
            query: args.query as string,
            directory: args.directory as string | undefined,
            filePattern: args.file_pattern as string | undefined,
          },
          ctx.policy
        );
        result.matches.forEach((m) => state.inspectedFiles.add(m.file));
        const matchFiles = [...new Set(result.matches.map((m) => m.file))];
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "search_code",
          detail: { query: args.query, matchCount: result.matches.length, files: matchFiles.slice(0, 10) } });
        return result;
      }

      case "read_file": {
        const result = await readFile(
          {
            path: args.path as string,
            startLine: args.start_line as number | undefined,
            endLine: args.end_line as number | undefined,
            // Leave room for the JSON envelope inside the per-call cap.
            maxChars: ctx.budget ? ctx.budget.maxToolOutputChars() - 500 : undefined,
          },
          ctx.policy
        );
        state.inspectedFiles.add(args.path as string);
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "read_file",
          detail: { path: args.path, startLine: result.startLine, endLine: result.endLine,
            totalLines: result.totalLines, bytes: result.content.length, truncated: result.truncated } });
        return {
          content: result.content,
          lines: `${result.startLine}-${result.endLine} of ${result.totalLines}`,
          truncated: result.truncated,
          ...(result.nextStartLine
            ? { nextStartLine: result.nextStartLine, note: `Output limit reached. Call read_file again with start_line=${result.nextStartLine} to continue.` }
            : {}),
        };
      }

      case "edit_file": {
        const result = await editFile(
          { path: args.path as string, oldText: args.old_text as string, newText: args.new_text as string },
          ctx.policy
        );
        state.changedFiles.add(args.path as string);
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "edit_file",
          detail: { path: args.path, line: result.replacedAtLine } });
        if (state.changedFiles.size > ctx.limits.maxChangedFiles) {
          throw new Error(`Changed files limit (${ctx.limits.maxChangedFiles}) exceeded.`);
        }
        return result;
      }

      case "apply_patch": {
        const result = await applyPatch(
          { path: args.path as string, patch: args.patch as string },
          ctx.policy
        );
        state.changedFiles.add(args.path as string);
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "apply_patch",
          detail: { path: args.path, beforeHash: result.beforeHash, afterHash: result.afterHash } });
        if (state.changedFiles.size > ctx.limits.maxChangedFiles) {
          throw new Error(`Changed files limit (${ctx.limits.maxChangedFiles}) exceeded.`);
        }
        return result;
      }

      case "write_file": {
        await writeFile(
          { path: args.path as string, content: args.content as string },
          ctx.policy
        );
        state.changedFiles.add(args.path as string);
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "write_file",
          detail: { path: args.path, bytes: (args.content as string).length } });
        return { success: true };
      }

      case "run_command": {
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "run_command",
          detail: { command: args.command } });
        const result = await runCommand(
          { command: args.command as string, timeoutMs: args.timeout_ms as number | undefined },
          ctx.repositoryRoot,
          ctx.limits.maxCommandDurationMs,
          ctx.signal,
          ctx.sandbox
        );
        const output = (result.stdout + "\n" + result.stderr).trim();
        state.commandsRun.push({
          command: args.command as string,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          outputSummary: output.slice(0, 4_000),
          truncated: result.truncated || output.length > 4_000,
        });
        ctx.taskLogger?.emit({ type: "command_result", ts: Date.now(), iteration: state.iterations,
          command: args.command as string, exitCode: result.exitCode, durationMs: result.durationMs,
          outputPreview: output.slice(0, 4_000) });
        return { exitCode: result.exitCode, output };
      }

      case "get_git_status": {
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "get_git_status", detail: {} });
        return await toolGetGitStatus(ctx.repositoryRoot);
      }

      case "get_git_diff": {
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "get_git_diff", detail: {} });
        return await toolGetGitDiff(
          ctx.repositoryRoot,
          args.paths as string[] | undefined
        );
      }

      case "finish_task": {
        state.termination = {
          kind: "finish_requested",
          summary: args.summary as string,
          knownLimitations: ((args.knownLimitations as string[] | undefined) ?? []).slice(0, 20),
        };
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "finish_task",
          detail: { summary: args.summary } });
        return { acknowledged: true };
      }

      case "escalate_task": {
        const validReasons = new Set([
          "requirements_ambiguous",
          "architecture_decision_required",
          "scope_too_large",
          "missing_context",
          "unsafe_change_required",
          "repeated_failure",
        ]);
        const reason = validReasons.has(args.reason as string)
          ? (args.reason as EscalationReason)
          : "requirements_ambiguous";
        const rawObs = Array.isArray(args.observations) ? (args.observations as unknown[]) : [];
        const observations = rawObs
          .slice(0, 20)
          .map((o) => String(o).slice(0, 2000));
        state.termination = {
          kind: "escalated",
          reason,
          summary: String(args.summary ?? "").slice(0, 2000),
          observations,
        };
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "escalate_task",
          detail: { reason: args.reason, summary: args.summary } });
        return { acknowledged: true };
      }

      default: {
        state.invalidToolCalls++;
        return { error: `Unknown tool: ${name}` };
      }
    }
  } catch (err) {
    // Cancellation must reach the loop, not come back to the model as a tool error.
    if (isTaskCancelledError(err)) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`Tool ${name} error: ${msg}`);
    return { error: msg };
  }
}
