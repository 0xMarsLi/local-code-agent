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
import { buildSystemPrompt } from "./prompts/shared.js";
import { patchSystemPrompt as ornithPatch } from "./prompts/ornith.js";
import { patchSystemPrompt as qwenPatch } from "./prompts/qwen.js";
import { logger } from "../observability/logger.js";
import os from "node:os";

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

  // Memory guard
  const availableGb = os.freemem() / 1024 ** 3;
  const guard = evaluateMemoryGuard(availableGb, config.model.contextWindow);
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
  if (config.model.id === "ornith") {
    systemPrompt = ornithPatch(systemPrompt);
  } else if (config.model.id === "qwen") {
    systemPrompt = qwenPatch(systemPrompt);
  }

  const client = new OllamaClient(config.runtime.baseUrl);

  if (!(await client.isAvailable())) {
    return makeFailedResult("Ollama service is not available.");
  }

  const startMs = Date.now();

  let loopState;
  try {
    loopState = await runWorkerLoop(client, systemPrompt, {
      ollamaModel: config.model.ollamaModel,
      repositoryRoot: repoRoot,
      policy,
      limits,
      journal,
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

  const result: ImplementationResult = {
    status: loopState.finalStatus ?? "failed",
    summary: loopState.finalSummary ?? "Worker did not produce a final summary.",
    inspectedFiles: Array.from(loopState.inspectedFiles),
    changedFiles: Array.from(loopState.changedFiles),
    commandsRun: loopState.commandsRun,
    criteria,
    testsPassed,
    diff,
    diffTruncated,
    remainingIssues: loopState.remainingIssues,
    metrics: {
      iterations: loopState.iterations,
      durationMs: Date.now() - startMs,
      localPromptTokens: loopState.aggregatedMetrics.promptTokens,
      localCompletionTokens: loopState.aggregatedMetrics.completionTokens,
      modelLoadDurationMs: loopState.aggregatedMetrics.modelLoadDurationMs,
    },
  };

  return compactResult(result);
}
