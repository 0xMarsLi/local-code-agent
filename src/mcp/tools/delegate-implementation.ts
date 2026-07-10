import { DelegateImplementationInputSchema } from "../../worker/session.js";
import { runDelegate } from "../../worker/runner.js";
import { loadConfig } from "../../config/store.js";
import { logger } from "../../observability/logger.js";

export const TOOL_NAME = "delegate_implementation";

export const TOOL_DESCRIPTION = `Execute a bounded coding task locally after the implementation approach is already clear. The worker can search the current repository, read and edit files, run permitted verification commands, fix failures within a limited number of iterations, and return a compact diff with evidence. Provide a clear task, ordered plan, objective acceptance criteria, and any path or command constraints. Do not use for requirement clarification, architecture decisions, ambiguous work, security-sensitive changes, or final review.`;

export const TOOL_INPUT_SCHEMA = DelegateImplementationInputSchema;

export async function handleDelegateImplementation(
  rawInput: unknown
): Promise<string> {
  const parseResult = DelegateImplementationInputSchema.safeParse(rawInput);

  if (!parseResult.success) {
    return JSON.stringify({
      status: "rejected",
      summary: "Invalid input: " + JSON.stringify(parseResult.error.flatten()),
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
  logger.info(`Delegating task: ${parseResult.data.task.slice(0, 100)}`);

  const result = await runDelegate(parseResult.data, config);
  return JSON.stringify(result, null, 2);
}
