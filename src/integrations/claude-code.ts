import { execa } from "execa";
import { join } from "node:path";
import { homedir } from "node:os";
import { installManagedBlock, removeManagedBlock } from "./managed-block.js";
import { logger } from "../observability/logger.js";

const USER_INSTRUCTION_PATH = join(homedir(), ".claude", "CLAUDE.md");

export async function registerClaudeMcp(mcpExecutable: string): Promise<void> {
  // claude mcp add --transport stdio --scope user local-code-agent -- <executable> mcp
  await execa(
    "claude",
    ["mcp", "add", "--transport", "stdio", "--scope", "user", "local-code-agent", "--", mcpExecutable, "mcp"],
    { stdio: "pipe" }
  );
  logger.info("Claude Code MCP server registered.");
}

export async function removeClaudeMcp(): Promise<void> {
  try {
    await execa("claude", ["mcp", "remove", "local-code-agent", "--scope", "user"], { stdio: "pipe" });
    logger.info("Claude Code MCP server removed.");
  } catch (err) {
    logger.warn(`Could not remove Claude MCP registration: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function verifyClaudeMcpRegistration(): Promise<boolean> {
  try {
    const result = await execa("claude", ["mcp", "list"], { stdio: "pipe" });
    return result.stdout.includes("local-code-agent");
  } catch {
    return false;
  }
}

export async function installClaudeInstructions(): Promise<void> {
  await installManagedBlock(USER_INSTRUCTION_PATH);
  logger.info(`Claude Code instructions installed: ${USER_INSTRUCTION_PATH}`);
}

export async function removeClaudeInstructions(): Promise<void> {
  await removeManagedBlock(USER_INSTRUCTION_PATH);
  logger.info("Claude Code instructions removed.");
}
