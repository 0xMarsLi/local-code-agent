import { readFile, writeFile, copyFile, access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const BLOCK_START = "<!-- local-code-agent:start -->";
const BLOCK_END = "<!-- local-code-agent:end -->";

const MANAGED_BLOCK_CONTENT = `## Local Code Agent

After you have produced a clear implementation plan and objective acceptance
criteria, use the \`local-code-agent\` MCP tool \`delegate_implementation\` for bounded
implementation work that can be verified by tests, type checks, lint, build,
or an explicit diff review.

Delegate repository search, explicitly planned code changes, test creation,
and bounded fix-and-verify loops. Do not delegate requirement clarification,
architecture decisions, ambiguous tasks, security-sensitive changes, or final
review. Provide the worker with the plan, acceptance criteria, path limits,
and verification commands. Always review its returned diff and evidence.`;

export function buildManagedBlock(): string {
  return `${BLOCK_START}\n${MANAGED_BLOCK_CONTENT}\n${BLOCK_END}`;
}

export async function installManagedBlock(filePath: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });

  let existing = "";
  const fileExists = await access(filePath).then(() => true).catch(() => false);

  if (fileExists) {
    existing = await readFile(filePath, "utf-8");
    // Back up on first modification
    await copyFile(filePath, filePath + ".local-code-agent.bak");
  }

  if (existing.includes(BLOCK_START)) {
    // Update existing block
    const before = existing.slice(0, existing.indexOf(BLOCK_START));
    const after = existing.slice(existing.indexOf(BLOCK_END) + BLOCK_END.length);
    const updated = before + buildManagedBlock() + after;
    await writeFile(filePath, updated, "utf-8");
    return;
  }

  // Append new block
  const separator = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  await writeFile(filePath, existing + separator + buildManagedBlock() + "\n", "utf-8");
}

export async function removeManagedBlock(filePath: string): Promise<void> {
  const fileExists = await access(filePath).then(() => true).catch(() => false);
  if (!fileExists) return;

  const content = await readFile(filePath, "utf-8");
  if (!content.includes(BLOCK_START)) return;

  const start = content.indexOf(BLOCK_START);
  const end = content.indexOf(BLOCK_END) + BLOCK_END.length;
  const updated = content.slice(0, start).trimEnd() + "\n" + content.slice(end).trimStart();
  await writeFile(filePath, updated, "utf-8");
}

export function hasManagedBlock(content: string): boolean {
  return content.includes(BLOCK_START);
}
