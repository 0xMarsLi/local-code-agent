import { OllamaClient } from "../ollama/client.js";
import { type Config } from "../config/schema.js";
import { type DelegateImplementationInput, type ImplementationResult } from "./session.js";
import { makeRejectedResult, makeFailedResult, compactResult } from "./result.js";
import { buildLimits } from "./limits.js";
import { runWorkerLoop } from "./loop.js";
import { ChangeJournal } from "../repository/change-journal.js";
import { buildPathPolicy } from "../repository/policy.js";
import { resolveRepositoryRoot } from "../repository/root.js";
import { getGitStatus, parseGitStatus } from "../repository/git.js";
import { toolGetGitDiff } from "../tools/git-diff.js";
import { evaluateMemoryGuard } from "../profiles/hardware.js";
import { MODEL_REGISTRY } from "../profiles/models.js";
import { buildSystemPrompt } from "./prompts/shared.js";
import { patchSystemPrompt as ornithPatch } from "./prompts/ornith.js";
import { patchSystemPrompt as qwenPatch } from "./prompts/qwen.js";
import { logger } from "../observability/logger.js";
import { TaskLogger } from "../observability/task-logger.js";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";

function isAmbiguousTask(input: DelegateImplementationInput): boolean {
  const lowered = input.task.toLowerCase();
  const ambiguousKeywords = ["redesign", "rearchitect", "scalable architecture", "best way to", "decide how to"];
  return ambiguousKeywords.some((k) => lowered.includes(k));
}

export async function runDelegate(
  input: DelegateImplementationInput,
  config: Config
): Promise<ImplementationResult> {
  // Validate task is not architecture/ambiguous work
  if (isAmbiguousTask(input)) {
    return makeRejectedResult(
      "Task appears to require architecture decisions or is ambiguous. Provide a concrete, bounded plan with acceptance criteria."
    );
  }

  // Query Ollama for currently loaded models to get accurate memory pressure
  const client = new OllamaClient(config.runtime.baseUrl);
  const loadedModels = await client.getLoadedModels().catch(() => []);
  const loadedModelBytes = loadedModels.reduce((sum, m) => sum + m.sizeVramBytes, 0);

  const guard = evaluateMemoryGuard({
    configuredContext: config.model.contextWindow,
    loadedModelBytes,
    archFamily: MODEL_REGISTRY[config.model.id]?.ollamaModel.startsWith("ornith") ? "qwen35" : undefined,
  });

  if (guard.action === "refuse") {
    return makeRejectedResult(`Insufficient memory: ${guard.warning}`);
  }
  if (guard.warning) {
    logger.warn(guard.warning);
  }
  // contextWindow used for limits only; Ollama alias is pre-configured with the right ctx
  const _contextWindow = guard.contextWindow ?? config.model.contextWindow;
  void _contextWindow;

  // Resolve repository root
  let repoRoot: string;
  try {
    repoRoot = await resolveRepositoryRoot(input.workingDirectory);
  } catch (err) {
    return makeRejectedResult(
      `Cannot determine repository root: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  logger.info(`Repository root: ${repoRoot}`);

  // Capture pre-existing changes (used in result metadata)
  const preExistingFiles: string[] = [];
  try {
    const statusOutput = await getGitStatus(repoRoot);
    preExistingFiles.push(...parseGitStatus(statusOutput).files);
  } catch {
    // Not a git repo
  }
  void preExistingFiles;

  const policy = buildPathPolicy(
    repoRoot,
    input.allowedPaths ?? [],
    input.forbiddenPaths ?? [],
    config.security.denySensitiveFiles
  );

  const journal = new ChangeJournal();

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

  if (!(await client.isAvailable())) {
    return makeFailedResult("Ollama service is not available.");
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
    task: input.task,
    model: config.model.ollamaModel,
    maxIterations: maxIter,
    repoRoot,
  });

  let loopState;
  try {
    loopState = await runWorkerLoop(client, systemPrompt, {
      ollamaModel: config.model.ollamaModel,
      repositoryRoot: repoRoot,
      policy,
      limits,
      journal,
      taskLogger,
    });
  } catch (err) {
    await journal.rollback();
    return makeFailedResult(
      `Worker loop error: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // Collect diff
  let diff = "";
  let diffTruncated = false;
  try {
    const diffResult = await toolGetGitDiff(repoRoot);
    diff = diffResult.diff;
    diffTruncated = diffResult.truncated;
    await taskLogger.writeDiff(diffResult.diff);
  } catch {
    // Not a git repo or diff failed
  }

  // Evaluate acceptance criteria
  const criteria = input.acceptanceCriteria.map((criterion) => {
    const relatedCmds = loopState.commandsRun.filter(
      (c) => c.exitCode === 0
    );
    const hasPassing = relatedCmds.length > 0;
    return {
      criterion,
      status: (
        loopState.finalStatus === "completed" && hasPassing
          ? "passed"
          : loopState.commandsRun.some((c) => c.exitCode !== 0)
          ? "failed"
          : "not_verified"
      ) as "passed" | "failed" | "not_verified",
      evidence: relatedCmds[0]?.outputSummary,
    };
  });

  const testsPassed =
    loopState.commandsRun.length > 0
      ? loopState.commandsRun.every((c) => c.exitCode === 0)
      : null;

  const durationMs = Date.now() - startMs;
  const finalStatus = loopState.finalStatus ?? "failed";
  const changedFiles = Array.from(loopState.changedFiles);

  taskLogger.emit({
    type: "task_end",
    ts: Date.now(),
    taskId,
    status: finalStatus,
    summary: loopState.finalSummary ?? "Worker did not produce a final summary.",
    iterations: loopState.iterations,
    durationMs,
    filesChanged: changedFiles,
    filesInspected: Array.from(loopState.inspectedFiles),
    commandsRun: loopState.commandsRun.length,
    testsPassed,
    promptTokens: loopState.aggregatedMetrics.promptTokens,
    completionTokens: loopState.aggregatedMetrics.completionTokens,
  });

  await taskLogger.flush({
    ts: startMs,
    taskId,
    repo: repoRoot,
    repoName,
    status: finalStatus,
    task: input.task.slice(0, 200),
    iterations: loopState.iterations,
    durationMs,
    filesChanged: changedFiles.length,
    commandsRun: loopState.commandsRun.length,
    testsPassed,
    promptTokens: loopState.aggregatedMetrics.promptTokens,
    completionTokens: loopState.aggregatedMetrics.completionTokens,
  });

  const result: ImplementationResult = {
    status: finalStatus,
    summary: loopState.finalSummary ?? "Worker did not produce a final summary.",
    inspectedFiles: Array.from(loopState.inspectedFiles),
    changedFiles,
    commandsRun: loopState.commandsRun,
    criteria,
    testsPassed,
    diff,
    diffTruncated,
    remainingIssues: loopState.remainingIssues,
    metrics: {
      iterations: loopState.iterations,
      durationMs,
      localPromptTokens: loopState.aggregatedMetrics.promptTokens,
      localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
      modelLoadDurationMs: loopState.aggregatedMetrics.modelLoadDurationMs,
    },
    taskLogPath: taskLogger.getLastTaskLogPath(),
    taskId,
  };

  return compactResult(result);
}
