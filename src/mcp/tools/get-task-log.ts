import { z } from "zod";
import {
  type TaskSummary,
  type TaskEvent,
  readLastTaskLog,
  readLastTaskDiff,
  readTaskFile,
  readProjectSummaries,
} from "../../observability/task-logger.js";
import { resolveRepositoryRoot } from "../../repository/root.js";

export const TOOL_NAME = "get_task_log";

export const TOOL_DESCRIPTION =
  "Retrieve detailed logs from the last (or a specific) delegated implementation task. " +
  "Use when the delegate_implementation result was partial, tests failed, or diff was truncated. " +
  "Sections: summary | commands | diff | timeline | all.";

export const GetTaskLogInputSchema = z.object({
  section: z.enum(["summary", "commands", "diff", "timeline", "all"]).default("summary"),
  taskId: z.string().optional(),
  workingDirectory: z.string().optional(),
});

export type GetTaskLogInput = z.infer<typeof GetTaskLogInputSchema>;

export const TOOL_INPUT_SCHEMA = GetTaskLogInputSchema;

export async function handleGetTaskLog(rawInput: unknown): Promise<string> {
  const parsed = GetTaskLogInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return JSON.stringify({ error: "Invalid input: " + JSON.stringify(parsed.error.flatten()) });
  }

  const { section, taskId, workingDirectory } = parsed.data;

  let repoRoot: string;
  try {
    repoRoot = await resolveRepositoryRoot(workingDirectory);
  } catch (err) {
    return JSON.stringify({ error: `Cannot determine repo root: ${err instanceof Error ? err.message : String(err)}` });
  }

  // If a specific taskId is given, read that full task file
  if (taskId) {
    const data = await readTaskFile(repoRoot, taskId);
    if (!data) {
      return JSON.stringify({ error: `Task ${taskId} not found` });
    }
    return formatTaskSection(data, section);
  }

  // Otherwise fall back to last-task files for diff/log
  if (section === "diff") {
    const diff = await readLastTaskDiff(repoRoot);
    return JSON.stringify({ section: "diff", diff });
  }

  if (section === "summary" || section === "timeline") {
    const log = await readLastTaskLog(repoRoot);
    return JSON.stringify({ section, log });
  }

  // commands or all — read last task file from summaries list
  const summaries = await readProjectSummaries(repoRoot, 1);
  if (summaries.length === 0) {
    return JSON.stringify({ error: "No tasks found for this repository" });
  }

  const data = await readTaskFile(repoRoot, summaries[0].taskId);
  if (!data) {
    const log = await readLastTaskLog(repoRoot);
    return JSON.stringify({ section, log });
  }

  return formatTaskSection(data, section);
}

function formatTaskSection(
  data: { summary: TaskSummary; events: TaskEvent[] },
  section: string
): string {
  if (section === "summary") {
    return JSON.stringify({ section: "summary", summary: data.summary });
  }

  if (section === "diff") {
    // diff is stored separately; this returns what's in the task file if present
    return JSON.stringify({ section: "diff", note: "Use section=diff without taskId for last-task.diff" });
  }

  if (section === "commands") {
    const cmdEvents = data.events.filter((e) => e.type === "command_result");
    return JSON.stringify({ section: "commands", commands: cmdEvents });
  }

  if (section === "timeline") {
    const timeline = data.events.filter((e) =>
      e.type === "iteration" || e.type === "command_result" || e.type === "task_start" || e.type === "task_end"
    );
    return JSON.stringify({ section: "timeline", events: timeline });
  }

  // all — full task data including model dialogue
  return JSON.stringify({ section: "all", ...data });
}
