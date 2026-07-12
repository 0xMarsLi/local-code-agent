import { readGlobalUsage, readProjectSummaries } from "../observability/task-logger.js";
import { resolveRepositoryRoot } from "../repository/root.js";

export async function runUsage(opts: { project?: boolean }): Promise<void> {
  if (opts.project) {
    await showProjectUsage();
  } else {
    await showGlobalUsage();
  }
}

async function showGlobalUsage(): Promise<void> {
  const entries = await readGlobalUsage();
  if (entries.length === 0) {
    process.stdout.write("No usage data found.\n");
    return;
  }

  const total = entries.length;
  const completed = entries.filter((e) => e.status === "completed").length;
  const partial = entries.filter((e) => e.status === "partial").length;
  const failed = entries.filter((e) => e.status === "failed").length;
  const totalPrompt = entries.reduce((s, e) => s + (e.promptTokens ?? 0), 0);
  const totalCompletion = entries.reduce((s, e) => s + (e.completionTokens ?? 0), 0);
  const avgDuration = entries.reduce((s, e) => s + e.durationMs, 0) / total;
  const avgIterations = entries.reduce((s, e) => s + e.iterations, 0) / total;
  const totalFilesChanged = entries.reduce((s, e) => s + e.filesChanged, 0);

  const first = new Date(Math.min(...entries.map((e) => e.ts))).toISOString().slice(0, 10);
  const last = new Date(Math.max(...entries.map((e) => e.ts))).toISOString().slice(0, 10);

  process.stdout.write(`\nLocal Code Agent — Global Usage\n`);
  process.stdout.write(`${"─".repeat(40)}\n`);
  process.stdout.write(`Tasks:        ${total} total  (✅ ${completed}  ⚠️  ${partial}  ❌ ${failed})\n`);
  process.stdout.write(`Files changed: ${totalFilesChanged}\n`);
  process.stdout.write(`Avg duration:  ${Math.round(avgDuration / 1000)}s / task\n`);
  process.stdout.write(`Avg iterations: ${avgIterations.toFixed(1)}\n`);
  if (totalPrompt > 0) {
    process.stdout.write(`Local tokens:  ${totalPrompt.toLocaleString()}p  /  ${totalCompletion.toLocaleString()}c\n`);
  }
  process.stdout.write(`Period:        ${first} → ${last}\n\n`);
}

async function showProjectUsage(): Promise<void> {
  let repoRoot: string;
  try {
    repoRoot = await resolveRepositoryRoot(process.cwd());
  } catch {
    process.stderr.write("Not inside a git repository. Use without --project for global stats.\n");
    process.exit(1);
  }

  const summaries = await readProjectSummaries(repoRoot, 50);
  if (summaries.length === 0) {
    process.stdout.write("No tasks found for this repository.\n");
    return;
  }

  const repoName = summaries[0]?.repoName ?? repoRoot;
  process.stdout.write(`\nProject: ${repoName}\n`);
  process.stdout.write(`${"─".repeat(40)}\n`);

  for (const s of summaries) {
    const date = new Date(s.ts).toISOString().slice(0, 16).replace("T", " ");
    const status = s.status === "completed" ? "✅" : s.status === "timed_out" ? "⏱ " : s.status === "needs_cloud_agent" ? "⬆️ " : s.status === "cancelled" ? "🚫" : "❌";
    const tokens = s.promptTokens != null ? `  ${s.promptTokens}p/${s.completionTokens ?? 0}c` : "";
    process.stdout.write(
      `${status} ${date}  [${s.taskId}]  ${s.task.slice(0, 55).padEnd(55)}  ${s.iterations}i ${Math.round(s.durationMs / 1000)}s${tokens}\n`
    );
  }
  process.stdout.write("\n");
}
