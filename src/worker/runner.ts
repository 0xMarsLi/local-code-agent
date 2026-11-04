import { OllamaClient } from "../ollama/client.js";
import { type Config } from "../config/schema.js";
import { type DelegateImplementationInput, type ImplementationResult } from "./session.js";
import { makeFailedResult, makeNeedsCloudAgentResult, makeCancelledResult, compactResult, serializeResult } from "./result.js";
import { buildLimits } from "./limits.js";
import { runWorkerLoop } from "./loop.js";
import { computeSavings, recordSavings } from "../observability/savings.js";
import { dependencyCacheDirs, sandboxAvailable, type SandboxOptions } from "../security/sandbox.js";
import { buildPathPolicy } from "../repository/policy.js";
import { resolveRepositoryRoot } from "../repository/root.js";
import { repositoryPreflight } from "../repository/preflight.js";
import { createTaskWorkspace, type TaskWorkspace } from "../repository/workspace.js";
import { validateFinalChanges } from "../repository/policy-gate.js";
import { evaluateMemoryGuard } from "../profiles/hardware.js";
import { MODEL_REGISTRY } from "../profiles/models.js";
import { buildSystemPrompt } from "./prompts/shared.js";
import { patchSystemPrompt as ornithPatch } from "./prompts/ornith.js";
import { patchSystemPrompt as qwenPatch } from "./prompts/qwen.js";
import { logger } from "../observability/logger.js";
import { TaskLogger } from "../observability/task-logger.js";
import { runCommand } from "../tools/run-command.js";
import { throwIfAborted, isTaskCancelledError } from "./cancellation.js";
import { activeTaskRegistry } from "./active-tasks.js";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Injectable runtime dependencies for runDelegate.
 *
 * Production callers use the default (real Ollama + real hardware check).
 * Tests and the dogfood script inject fake values to exercise the full
 * workspace/policy/tool path without requiring a live Ollama instance.
 */
export interface WorkerRuntimeDeps {
  /** Ollama-compatible client for model inference. */
  client: OllamaClient;
  /**
   * Returns true when the runtime is ready to accept a task.
   * Production: checks Ollama availability + memory guard.
   * Fake: always returns true.
   */
  checkRuntimeReadiness(): Promise<{ ready: boolean; reason?: string; contextWindow?: number }>;
}

function isAmbiguousTask(input: DelegateImplementationInput): boolean {
  const lowered = input.objective.toLowerCase();
  const ambiguousKeywords = ["redesign", "rearchitect", "scalable architecture", "best way to", "decide how to"];
  return ambiguousKeywords.some((k) => lowered.includes(k));
}

/**
 * Builds the production WorkerRuntimeDeps for a given config.
 * Performs real Ollama availability + hardware memory guard checks.
 */
export function makeProductionDeps(config: Config): WorkerRuntimeDeps {
  const client = new OllamaClient(config.runtime.baseUrl);
  return {
    client,
    async checkRuntimeReadiness() {
      const loadedModels = await client.getLoadedModels().catch(() => []);
      const loadedModelBytes = loadedModels.reduce((sum, m) => sum + m.sizeVramBytes, 0);

      const guard = evaluateMemoryGuard({
        configuredContext: config.model.contextWindow,
        loadedModelBytes,
        archFamily: MODEL_REGISTRY[config.model.id]?.ollamaModel.startsWith("ornith") ? "qwen35" : undefined,
      });

      if (guard.action === "refuse") {
        return { ready: false, reason: `Insufficient memory: ${guard.warning}` };
      }
      if (guard.warning) {
        logger.warn(guard.warning);
      }
      if (!(await client.isAvailable())) {
        return { ready: false, reason: "Ollama service is not available." };
      }
      // The guard may cap the window (8K / 16K) when memory is tight; hand the cap to the loop
      // so it is sent as num_ctx and the context budget is sized to it.
      return { ready: true, contextWindow: guard.contextWindow ?? config.model.contextWindow };
    },
  };
}

/**
 * Run a delegated task and attach the savings estimate: how much context the cloud agent
 * did not have to read because the local worker did (see observability/savings.ts).
 */
export async function runDelegate(
  input: DelegateImplementationInput,
  config: Config,
  options?: { signal?: AbortSignal; deps?: WorkerRuntimeDeps }
): Promise<ImplementationResult> {
  const result = await runDelegateInner(input, config, options);
  const offloaded = result.metrics?.offloadedTokens;
  if (!offloaded) return result;
  const savings = computeSavings(offloaded, serializeResult(result));
  const withSavings = { ...result, metrics: { ...result.metrics, savings } };
  await recordSavings({ ts: Date.now(), taskId: result.taskId ?? "", status: result.status, ...savings }).catch(() => undefined);
  return withSavings;
}

async function runDelegateInner(
  input: DelegateImplementationInput,
  config: Config,
  options?: { signal?: AbortSignal; deps?: WorkerRuntimeDeps }
): Promise<ImplementationResult> {
  const signal = options?.signal;
  // Check for cancellation before doing any work
  throwIfAborted(signal);

  // Validate task is not architecture/ambiguous work
  if (isAmbiguousTask(input)) {
    return makeFailedResult(
      "Task appears to require architecture decisions or is ambiguous. Provide a concrete, bounded plan with acceptance criteria.",
      "ambiguous_task"
    );
  }

  const deps = options?.deps ?? makeProductionDeps(config);
  const client = deps.client;

  const readiness = await deps.checkRuntimeReadiness();
  if (!readiness.ready) {
    return makeFailedResult(readiness.reason ?? "Runtime not available.", "worker_error");
  }

  // Resolve repository root
  let repoRoot: string;
  try {
    repoRoot = await resolveRepositoryRoot(input.workingDirectory);
  } catch (err) {
    return makeFailedResult(
      `Cannot determine repository root: ${err instanceof Error ? err.message : String(err)}`,
      "unsupported_repository_state"
    );
  }

  logger.info(`Repository root: ${repoRoot}`);

  // Repository preflight checks
  const preflight = await repositoryPreflight(repoRoot);
  if (!preflight.ok) {
    return makeFailedResult(preflight.reason, "unsupported_repository_state");
  }

  const limits = buildLimits({
    maxIterations: input.maxIterations ?? config.worker.maxIterations,
    maxChangedFiles: config.worker.maxChangedFiles,
    maxTaskDurationMs: config.worker.maxTaskDurationSeconds * 1000,
    maxCommandDurationMs: config.worker.maxCommandDurationSeconds * 1000,
  });

  // Build system prompt
  let systemPrompt = buildSystemPrompt(input);
  const modelEntry = MODEL_REGISTRY[config.model.id];
  if (modelEntry?.ollamaModel.startsWith("ornith")) {
    systemPrompt = ornithPatch(systemPrompt);
  } else if (modelEntry?.ollamaModel.startsWith("qwen")) {
    systemPrompt = qwenPatch(systemPrompt);
  }

  // Check if the registry accepts new tasks (graceful shutdown check)
  if (!activeTaskRegistry.isAccepting()) {
    return makeCancelledResult({
      summary: "Server is shutting down and is not accepting new tasks.",
      metrics: { iterations: 0, durationMs: 0 },
    });
  }

  const startMs = Date.now();
  const taskId = randomUUID().slice(0, 8);
  const repoName = basename(repoRoot);
  const maxIter = input.maxIterations ?? config.worker.maxIterations;

  const taskLogger = new TaskLogger(taskId, repoRoot, repoName);
  await taskLogger.init();
  taskLogger.emit({
    type: "task_start",
    ts: Date.now(),
    taskId,
    task: input.objective,
    model: config.model.ollamaModel,
    maxIterations: maxIter,
    repoRoot,
  });

  // Check cancellation before creating workspace
  throwIfAborted(signal);

  // Create isolated task workspace
  let workspace: TaskWorkspace | null = null;
  try {
    workspace = await createTaskWorkspace({ repositoryRoot: repoRoot, taskId });
  } catch (err) {
    return makeFailedResult(
      `Failed to create task workspace: ${err instanceof Error ? err.message : String(err)}`,
      "worker_error"
    );
  }

  // Check cancellation after workspace creation
  throwIfAborted(signal);

  // Register task in the active task registry
  const controller = signal
    ? // If the caller provided a signal, wire it to our own controller so abortAll() also works
      (() => {
        const ac = new AbortController();
        signal.addEventListener("abort", () => ac.abort(), { once: true });
        return ac;
      })()
    : new AbortController();

  const taskSignal = signal ?? controller.signal;

  const registered = activeTaskRegistry.tryRegister({
    taskId,
    controller,
    startedAt: startMs,
    workspacePath: workspace.workspaceRoot,
  });

  if (!registered) {
    // Clean up the workspace we already created before returning
    await workspace.cleanup().catch(() => undefined);
    return makeFailedResult("Local worker is busy with another task.", "worker_error");
  }

  // result holds the final return value. The finally block appends cleanup warnings
  // to result.warnings by mutating the object reference, ensuring they are always propagated.
  let result: ImplementationResult | null = null;

  try {
    result = await runDelegateWithWorkspace(
      workspace,
      input,
      config,
      client,
      systemPrompt,
      limits,
      taskLogger,
      taskId,
      repoRoot,
      repoName,
      startMs,
      readiness.contextWindow ?? config.model.contextWindow,
      taskSignal
    );
    return result;
  } catch (err) {
    if (isTaskCancelledError(err)) {
      // Try to get a partial diff
      let diffResult = { diff: "", changedFiles: [] as string[], truncated: false };
      try {
        diffResult = await workspace.workerDiff();
      } catch {
        // diff unavailable
      }
      result = makeCancelledResult({
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        changedFiles: diffResult.changedFiles,
        metrics: { iterations: 0, durationMs: Date.now() - startMs },
        taskId,
      });
      return result;
    }
    result = makeFailedResult(
      `Worker loop error: ${err instanceof Error ? err.message : String(err)}`,
      "worker_error"
    );
    return result;
  } finally {
    activeTaskRegistry.unregister(taskId);
    if (workspace) {
      const cleanupResult = await workspace.cleanup();
      if (!cleanupResult.ok && cleanupResult.warning && result) {
        result.warnings.push(cleanupResult.warning);
      }
    }
  }
}

async function runDelegateWithWorkspace(
  workspace: TaskWorkspace,
  input: DelegateImplementationInput,
  config: Config,
  client: OllamaClient,
  systemPrompt: string,
  limits: ReturnType<typeof import("./limits.js").buildLimits>,
  taskLogger: TaskLogger,
  taskId: string,
  repoRoot: string,
  repoName: string,
  startMs: number,
  contextWindow: number,
  signal?: AbortSignal
): Promise<ImplementationResult> {
  const policy = buildPathPolicy(
    workspace.workspaceRoot,
    input.allowedPaths,
    input.forbiddenPaths ?? [],
    config.security.denySensitiveFiles
  );

  // Every command (worker and supervisor) runs under the OS sandbox: writes confined to the
  // workspace, temp dirs and dependency caches; no network unless allowNetworkCommands.
  let sandbox: SandboxOptions | undefined;
  if (config.security.sandbox !== "off" && sandboxAvailable()) {
    sandbox = {
      workspaceRoot: workspace.workspaceRoot,
      writable: dependencyCacheDirs(workspace.linkedDependencies),
      allowNetwork: config.security.allowNetworkCommands,
    };
  } else if (config.security.sandbox !== "off") {
    logger.warn("OS sandbox (sandbox-exec) not available: commands run without kernel-level isolation.");
  }

  const loopState = await runWorkerLoop(client, systemPrompt, {
    ollamaModel: config.model.ollamaModel,
    repositoryRoot: workspace.workspaceRoot,
    policy,
    limits,
    taskLogger,
    signal,
    contextWindow,
    sandbox,
    sampling: {
      temperature: config.model.temperature,
      ...(MODEL_REGISTRY[config.model.id]?.topP != null ? { top_p: MODEL_REGISTRY[config.model.id]!.topP } : {}),
      ...(MODEL_REGISTRY[config.model.id]?.topK != null ? { top_k: MODEL_REGISTRY[config.model.id]!.topK } : {}),
    },
  });

  const termination = loopState.termination;
  const durationMs = Date.now() - startMs;

  // Handle non-finish_requested terminations (no supervisor gate needed)
  if (!termination || termination.kind !== "finish_requested") {
    let diffResult = { diff: "", changedFiles: [] as string[], truncated: false };
    try {
      diffResult = await workspace.workerDiff();
      await taskLogger.writeDiff(diffResult.diff);
    } catch {
      // diff unavailable — use empty
    }

    if (termination?.kind === "cancelled") {
      emitTaskEnd(taskLogger, taskId, "cancelled", "Task was cancelled.", loopState, durationMs, null, diffResult.changedFiles);
      await flushTaskLogger(taskLogger, startMs, taskId, repoRoot, repoName, "cancelled", input.objective, loopState, durationMs, null, diffResult.changedFiles);

      return compactResult(makeCancelledResult({
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: loopState.commandsRun,
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
        criteria: input.acceptanceCriteria.map((criterion) => ({
          criterion,
          status: "not_verified" as const,
        })),
      }));
    }

    if (termination?.kind === "escalated") {
      const baseResult = makeNeedsCloudAgentResult(termination.reason, termination.summary);
      return compactResult({
        ...baseResult,
        warnings: [],
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: loopState.commandsRun,
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        remainingIssues: termination.observations,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
          modelLoadDurationMs: loopState.aggregatedMetrics.modelLoadDurationMs,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
        criteria: input.acceptanceCriteria.map((criterion) => ({
          criterion,
          status: "not_verified" as const,
        })),
        testsPassed: null,
      });
    }

    const terminationReason: import("./session.js").TaskReason = !termination
      ? "worker_error"
      : termination.kind === "timed_out"
        ? termination.reason
        : termination.reason === "invalid_tool_calls"
          ? "worker_error"
          : termination.reason;

    const terminationSummary = !termination
      ? "Worker did not produce a final result."
      : termination.kind === "timed_out"
        ? `Task ${termination.reason === "iteration_limit" ? "iteration" : "duration"} limit reached.`
        : termination.summary;

    const failedStatus: "failed" | "timed_out" = !termination || termination.kind === "failed" ? "failed" : "timed_out";

    emitTaskEnd(taskLogger, taskId, failedStatus, terminationSummary, loopState, durationMs, null, diffResult.changedFiles);
    await flushTaskLogger(taskLogger, startMs, taskId, repoRoot, repoName, failedStatus, input.objective, loopState, durationMs, null, diffResult.changedFiles);

    return compactResult({
      status: failedStatus,
      reason: terminationReason,
      summary: terminationSummary,
      warnings: [],
      inspectedFiles: Array.from(loopState.inspectedFiles),
      changedFiles: diffResult.changedFiles,
      commandsRun: loopState.commandsRun,
      criteria: input.acceptanceCriteria.map((criterion) => ({
        criterion,
        status: "not_verified" as const,
      })),
      testsPassed: null,
      diff: diffResult.diff,
      diffTruncated: diffResult.truncated,
      remainingIssues: [],
      metrics: {
        iterations: loopState.iterations,
        durationMs,
        localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
        localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        modelLoadDurationMs: loopState.aggregatedMetrics.modelLoadDurationMs,
      },
      taskLogPath: taskLogger.getLastTaskLogPath(),
      taskId,
    });
  }

  // finish_requested: supervisor final gate
  const finishSummary = termination.summary;
  const knownLimitations = termination.knownLimitations;

  // Get diff after worker finishes
  let diffResult = { diff: "", changedFiles: [] as string[], truncated: false };
  try {
    diffResult = await workspace.workerDiff();
  } catch {
    // use empty diff
  }

  // Validate changed file count
  if (diffResult.changedFiles.length > limits.maxChangedFiles) {
    return compactResult(makeFailedResult(
      `Too many files changed: ${diffResult.changedFiles.length} > ${limits.maxChangedFiles}`,
      "policy_violation",
      [],
      {
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: loopState.commandsRun,
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
      }
    ));
  }

  // Policy gate: validate each changed path against allowedPaths/forbiddenPaths/sensitive
  const preVerifyGate = await validateFinalChanges({
    changedFiles: diffResult.changedFiles,
    workspaceRoot: workspace.workspaceRoot,
    allowedPaths: input.allowedPaths,
    forbiddenPaths: input.forbiddenPaths ?? [],
    denySensitiveFiles: config.security.denySensitiveFiles,
  });
  if (!preVerifyGate.ok) {
    const violationSummary = preVerifyGate.violations
      .map((v) => `${v.path} (${v.reason})`)
      .join(", ");
    return compactResult(makeFailedResult(
      `Policy violation: changed files outside constraints: ${violationSummary}`,
      "policy_violation",
      [],
      {
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: loopState.commandsRun,
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
      }
    ));
  }

  // Run verification commands independently in the workspace
  const verificationCommands = input.verificationCommands ?? [];
  const verificationCommandsRun: ImplementationResult["commandsRun"] = [];
  let allVerificationPassed = true;

  for (const cmd of verificationCommands) {
    try {
      const cmdResult = await runCommand(
        { command: cmd, timeoutMs: limits.maxCommandDurationMs },
        workspace.workspaceRoot,
        limits.maxCommandDurationMs,
        undefined,
        sandbox
      );
      const output = (cmdResult.stdout + "\n" + cmdResult.stderr).trim();
      verificationCommandsRun.push({
        command: cmd,
        exitCode: cmdResult.exitCode,
        durationMs: cmdResult.durationMs,
        outputSummary: output.slice(0, 4_000),
        truncated: cmdResult.truncated || output.length > 4_000,
      });
      if (cmdResult.exitCode !== 0) {
        allVerificationPassed = false;
      }
    } catch (err) {
      verificationCommandsRun.push({
        command: cmd,
        exitCode: null,
        durationMs: 0,
        outputSummary: `Command failed: ${err instanceof Error ? err.message : String(err)}`,
        truncated: false,
      });
      allVerificationPassed = false;
    }
  }

  // Re-check diff after verification commands (they may write files, e.g. test snapshots)
  try {
    diffResult = await workspace.workerDiff();
  } catch {
    // use previous diff
  }

  // Re-validate changed file count after verification
  if (diffResult.changedFiles.length > limits.maxChangedFiles) {
    return compactResult(makeFailedResult(
      `Too many files changed after verification: ${diffResult.changedFiles.length} > ${limits.maxChangedFiles}`,
      "policy_violation",
      [],
      {
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: [...loopState.commandsRun, ...verificationCommandsRun],
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
      }
    ));
  }

  // Policy gate again after verification commands (uses re-computed diff)
  const postVerifyGate = await validateFinalChanges({
    changedFiles: diffResult.changedFiles,
    workspaceRoot: workspace.workspaceRoot,
    allowedPaths: input.allowedPaths,
    forbiddenPaths: input.forbiddenPaths ?? [],
    denySensitiveFiles: config.security.denySensitiveFiles,
  });
  if (!postVerifyGate.ok) {
    const violationSummary = postVerifyGate.violations
      .map((v) => `${v.path} (${v.reason})`)
      .join(", ");
    return compactResult(makeFailedResult(
      `Policy violation after verification: ${violationSummary}`,
      "policy_violation",
      [],
      {
        inspectedFiles: Array.from(loopState.inspectedFiles),
        changedFiles: diffResult.changedFiles,
        commandsRun: [...loopState.commandsRun, ...verificationCommandsRun],
        diff: diffResult.diff,
        diffTruncated: diffResult.truncated,
        metrics: {
          iterations: loopState.iterations,
          durationMs,
          localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
          localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
        },
        taskLogPath: taskLogger.getLastTaskLogPath(),
        taskId,
      }
    ));
  }

  try {
    await taskLogger.writeDiff(diffResult.diff);
  } catch {
    // non-fatal
  }

  const finalStatus = allVerificationPassed ? "completed" : "failed";
  const finalReason = allVerificationPassed ? "completed" : "verification_failed";
  const summary = allVerificationPassed
    ? finishSummary
    : `Verification failed. ${finishSummary}`;

  // Evaluate acceptance criteria
  const criteria = input.acceptanceCriteria.map((criterion) => {
    const hasPassing = verificationCommandsRun.some((c) => c.exitCode === 0);
    return {
      criterion,
      status: (
        finalStatus === "completed" && hasPassing
          ? "passed"
          : verificationCommandsRun.some((c) => c.exitCode !== 0)
            ? "failed"
            : "not_verified"
      ) as "passed" | "failed" | "not_verified",
      // Point at the command instead of repeating its output once per criterion.
      evidence: verificationCommandsRun.find((c) => c.exitCode === 0)
        ? `${verificationCommandsRun.find((c) => c.exitCode === 0)!.command} exited 0`
        : undefined,
    };
  });

  const testsPassed =
    verificationCommandsRun.length > 0
      ? verificationCommandsRun.every((c) => c.exitCode === 0)
      : loopState.commandsRun.length > 0
        ? loopState.commandsRun.every((c) => c.exitCode === 0)
        : null;

  emitTaskEnd(taskLogger, taskId, finalStatus, summary, loopState, durationMs, testsPassed, diffResult.changedFiles);
  await flushTaskLogger(taskLogger, startMs, taskId, repoRoot, repoName, finalStatus, input.objective, loopState, durationMs, testsPassed, diffResult.changedFiles);

  return compactResult({
    status: finalStatus,
    reason: finalReason,
    summary,
    warnings: knownLimitations.map((l) => `Known limitation: ${l}`),
    inspectedFiles: Array.from(loopState.inspectedFiles),
    changedFiles: diffResult.changedFiles,
    commandsRun: [...loopState.commandsRun, ...verificationCommandsRun],
    criteria,
    testsPassed,
    diff: diffResult.diff,
    diffTruncated: diffResult.truncated,
    remainingIssues: knownLimitations,
    metrics: {
      iterations: loopState.iterations,
      durationMs,
      localPromptTokens: loopState.aggregatedMetrics.promptTokens,
          offloadedTokens: loopState.offloadedTokens,
      localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
      modelLoadDurationMs: loopState.aggregatedMetrics.modelLoadDurationMs,
    },
    taskLogPath: taskLogger.getLastTaskLogPath(),
    taskId,
  });
}

function emitTaskEnd(
  taskLogger: TaskLogger,
  taskId: string,
  status: "completed" | "failed" | "timed_out" | "needs_cloud_agent" | "cancelled",
  summary: string,
  loopState: { iterations: number; inspectedFiles: Set<string>; commandsRun: unknown[]; aggregatedMetrics: { promptTokens?: number; completionTokens?: number } },
  durationMs: number,
  testsPassed: boolean | null,
  changedFiles: string[]
): void {
  taskLogger.emit({
    type: "task_end",
    ts: Date.now(),
    taskId,
    status,
    summary,
    iterations: loopState.iterations,
    durationMs,
    filesChanged: changedFiles,
    filesInspected: Array.from(loopState.inspectedFiles),
    commandsRun: loopState.commandsRun.length,
    testsPassed,
    promptTokens: loopState.aggregatedMetrics.promptTokens,
    completionTokens: loopState.aggregatedMetrics.completionTokens,
  });
}

async function flushTaskLogger(
  taskLogger: TaskLogger,
  startMs: number,
  taskId: string,
  repoRoot: string,
  repoName: string,
  status: "completed" | "failed" | "timed_out" | "needs_cloud_agent" | "cancelled",
  objective: string,
  loopState: { iterations: number; commandsRun: unknown[]; aggregatedMetrics: { promptTokens?: number; completionTokens?: number } },
  durationMs: number,
  testsPassed: boolean | null,
  changedFiles: string[]
): Promise<void> {
  await taskLogger.flush({
    ts: startMs,
    taskId,
    repo: repoRoot,
    repoName,
    status,
    task: objective.slice(0, 200),
    iterations: loopState.iterations,
    durationMs,
    filesChanged: changedFiles.length,
    commandsRun: loopState.commandsRun.length,
    testsPassed,
    promptTokens: loopState.aggregatedMetrics.promptTokens,
    completionTokens: loopState.aggregatedMetrics.completionTokens,
  });
}
