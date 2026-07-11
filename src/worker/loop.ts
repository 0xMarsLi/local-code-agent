import {
  OllamaClient,
  type OllamaChatMessage,
  type OllamaTool,
  type OllamaUsageMetrics,
} from "../ollama/client.js";
import { type PathPolicy } from "../security/path-policy.js";
import { ChangeJournal } from "../repository/change-journal.js";
import { type WorkerLimits } from "./limits.js";
import { listFiles } from "../tools/list-files.js";
import { searchCode } from "../tools/search-code.js";
import { readFile } from "../tools/read-file.js";
import { applyPatch } from "../tools/apply-patch.js";
import { writeFile } from "../tools/write-file.js";
import { runCommand } from "../tools/run-command.js";
import { toolGetGitStatus } from "../tools/git-status.js";
import { toolGetGitDiff } from "../tools/git-diff.js";
import { logger } from "../observability/logger.js";
import { type TaskLogger } from "../observability/task-logger.js";

export interface LoopContext {
  ollamaModel: string;
  repositoryRoot: string;
  policy: PathPolicy;
  limits: WorkerLimits;
  journal: ChangeJournal;
  taskLogger?: TaskLogger;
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
  startMs: number;
  finalStatus?: "completed" | "partial" | "failed";
  finalSummary?: string;
  remainingIssues: string[];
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
      description: "Read a file's content. Supports line range.",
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
];

export async function runWorkerLoop(
  client: OllamaClient,
  systemPrompt: string,
  ctx: LoopContext
): Promise<LoopState> {
  const state: LoopState = {
    messages: [{ role: "user", content: systemPrompt }],
    iterations: 0,
    invalidToolCalls: 0,
    inspectedFiles: new Set(),
    changedFiles: new Set(),
    commandsRun: [],
    aggregatedMetrics: {},
    startMs: Date.now(),
    remainingIssues: [],
  };

  while (true) {
    // Check limits
    if (state.iterations >= ctx.limits.maxIterations) {
      state.finalStatus = "partial";
      state.finalSummary = `Iteration limit (${ctx.limits.maxIterations}) reached.`;
      break;
    }
    if (Date.now() - state.startMs > ctx.limits.maxTaskDurationMs) {
      state.finalStatus = "partial";
      state.finalSummary = "Task duration limit reached.";
      break;
    }
    if (state.invalidToolCalls >= ctx.limits.maxInvalidToolCalls) {
      state.finalStatus = "failed";
      state.finalSummary = "Too many invalid tool calls.";
      break;
    }

    state.iterations++;
    logger.debug(`Worker iteration ${state.iterations}`);

    let response;
    try {
      response = await client.chat({
        model: ctx.ollamaModel,
        messages: state.messages,
        tools: WORKER_TOOLS,
      });
    } catch (err) {
      state.finalStatus = "failed";
      state.finalSummary = `Ollama error: ${err instanceof Error ? err.message : String(err)}`;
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

    // Check for final JSON response
    if (!response.message.tool_calls?.length && response.message.content) {
      const final = tryParseFinalResponse(response.message.content);
      if (final) {
        state.finalStatus = final.status;
        state.finalSummary = final.summary;
        state.remainingIssues = final.remainingIssues ?? [];
        break;
      }
    }

    // Process tool calls
    if (!response.message.tool_calls?.length) {
      state.messages.push({
        role: "user",
        content: "Continue implementing the task. Use tools to make progress or return the final JSON.",
      });
      continue;
    }

    for (const toolCall of response.message.tool_calls) {
      const toolResult = await executeToolCall(toolCall.function.name, toolCall.function.arguments, ctx, state);
      // Log tool response turn
      ctx.taskLogger?.emit({
        type: "model_turn",
        ts: Date.now(),
        iteration: state.iterations,
        role: "tool",
        content: JSON.stringify(toolResult),
      });
      state.messages.push({
        role: "tool",
        content: JSON.stringify(toolResult),
        tool_call_id: toolCall.id ?? toolCall.function.name,
      });
    }
  }

  return state;
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  ctx: LoopContext,
  state: LoopState
): Promise<unknown> {
  logger.debug(`Tool call: ${name} ${JSON.stringify(args)}`);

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
          },
          ctx.policy
        );
        state.inspectedFiles.add(args.path as string);
        ctx.taskLogger?.emit({ type: "iteration", ts: Date.now(), iteration: state.iterations, tool: "read_file",
          detail: { path: args.path, startLine: args.start_line, endLine: args.end_line,
            totalLines: result.totalLines, bytes: result.content.length } });
        return { content: result.content, truncated: result.truncated, totalLines: result.totalLines };
      }

      case "apply_patch": {
        const result = await applyPatch(
          { path: args.path as string, patch: args.patch as string },
          ctx.policy,
          ctx.journal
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
          ctx.policy,
          ctx.journal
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
          ctx.limits.maxCommandDurationMs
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

      default: {
        state.invalidToolCalls++;
        return { error: `Unknown tool: ${name}` };
      }
    }
  } catch (err) {
    state.invalidToolCalls++;
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`Tool ${name} error: ${msg}`);
    return { error: msg };
  }
}

function tryParseFinalResponse(content: string): {
  status: "completed" | "partial" | "failed";
  summary: string;
  remainingIssues?: string[];
} | null {
  // Look for JSON block in the response
  const jsonMatch = content.match(/\{[\s\S]*"status"[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    const obj = JSON.parse(jsonMatch[0]) as {
      status?: string;
      summary?: string;
      remainingIssues?: string[];
    };
    if (obj.status === "completed" || obj.status === "partial" || obj.status === "failed") {
      return {
        status: obj.status,
        summary: obj.summary ?? "",
        remainingIssues: obj.remainingIssues ?? [],
      };
    }
  } catch {
    // Not valid JSON
  }
  return null;
}
