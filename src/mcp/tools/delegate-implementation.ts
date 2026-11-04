import { DelegateImplementationInputSchema } from "../../worker/session.js";
import { runDelegate } from "../../worker/runner.js";
import { serializeResult } from "../../worker/result.js";
import { loadConfig } from "../../config/store.js";
import { logger } from "../../observability/logger.js";

export const TOOL_NAME = "delegate_implementation";

export const TOOL_DESCRIPTION = `Delegate a clearly scoped implementation task to the local SLM worker. The worker plans and executes the implementation autonomously within the given allowed paths, runs verification commands, iterates on failures, and returns a diff with verification results. Provide an objective, acceptance criteria, allowed paths, and verification commands. Review the diff before accepting.`;

export const TOOL_INPUT_SCHEMA = DelegateImplementationInputSchema;

export async function handleDelegateImplementation(
  rawInput: unknown,
  signal?: AbortSignal
): Promise<string> {
  const parseResult = DelegateImplementationInputSchema.safeParse(rawInput);

  if (!parseResult.success) {
    return JSON.stringify({
      status: "failed",
      reason: "invalid_task",
      summary: "Invalid input: " + JSON.stringify(parseResult.error.flatten()),
      warnings: [],
      inspectedFiles: [],
      changedFiles: [],
      commandsRun: [],
      criteria: [],
      testsPassed: null,
      diff: "",
      diffTruncated: false,
      remainingIssues: ["Fix the input validation errors and retry."],
      metrics: { iterations: 0, durationMs: 0 },
    });
  }

  const config = await loadConfig();
  logger.info(`Delegating task: ${parseResult.data.objective.slice(0, 100)}`);

  const result = await runDelegate(parseResult.data, config, { signal });
  return serializeResult(result);
}
