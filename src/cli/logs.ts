import { readLastTaskLog, readProjectSummaries, projectLogDir } from "../observability/task-logger.js";
import { resolveRepositoryRoot } from "../repository/root.js";

export async function runLogs(opts: { tail?: number; follow?: boolean }): Promise<void> {
  let repoRoot: string;
  try {
    repoRoot = await resolveRepositoryRoot(process.cwd());
  } catch {
    process.stderr.write("Not inside a git repository.\n");
    process.exit(1);
  }

  const log = await readLastTaskLog(repoRoot);
  if (log === "(no log found)") {
    process.stdout.write("No task log found for this repository.\n");
    process.stdout.write(`Log directory: ${projectLogDir(repoRoot)}\n`);
    return;
  }

  const lines = log.split("\n");
  const tailLines = opts.tail != null ? lines.slice(-opts.tail) : lines;
  process.stdout.write(tailLines.join("\n") + "\n");

  if (opts.follow) {
    // Print recent summary header
    const summaries = await readProjectSummaries(repoRoot, 5);
    if (summaries.length > 0) {
      process.stdout.write("\nRecent tasks:\n");
      for (const s of summaries) {
        const date = new Date(s.ts).toISOString().slice(0, 16).replace("T", " ");
        const status = s.status === "completed" ? "✅" : s.status === "timed_out" ? "⏱ " : s.status === "needs_cloud_agent" ? "⬆️ " : s.status === "cancelled" ? "🚫" : "❌";
        process.stdout.write(
          `  ${status} ${date}  [${s.taskId}]  ${s.task.slice(0, 60)}  (${s.iterations} iter, ${Math.round(s.durationMs / 1000)}s)\n`
        );
      }
    }
  }
}
