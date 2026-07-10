import { execa } from "execa";
import { join } from "node:path";
import { homedir } from "node:os";
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { installManagedBlock, removeManagedBlock } from "./managed-block.js";
import { logger } from "../observability/logger.js";

const CODEX_CONFIG_DIR = join(homedir(), ".codex");
const CODEX_CONFIG_PATH = join(CODEX_CONFIG_DIR, "config.json");
const CODEX_INSTRUCTION_PATH = join(CODEX_CONFIG_DIR, "AGENTS.md");

export async function registerCodexMcp(mcpExecutable: string): Promise<void> {
  // Try native codex mcp add first
  try {
    await execa("codex", ["mcp", "add", "local-code-agent", "--", mcpExecutable, "mcp"], { stdio: "pipe" });
    logger.info("Codex MCP server registered via CLI.");
    return;
  } catch {
    // Fall back to direct config file manipulation
  }

  await mkdir(CODEX_CONFIG_DIR, { recursive: true });

  let config: Record<string, unknown> = {};
  const exists = await access(CODEX_CONFIG_PATH).then(() => true).catch(() => false);
  if (exists) {
    const raw = await readFile(CODEX_CONFIG_PATH, "utf-8");
    config = JSON.parse(raw);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mcpServers = (config.mcpServers as any) ?? {};
  mcpServers["local-code-agent"] = {
    command: mcpExecutable,
    args: ["mcp"],
    type: "stdio",
  };
  config.mcpServers = mcpServers;

  await writeFile(CODEX_CONFIG_PATH, JSON.stringify(config, null, 2) + "\n", "utf-8");
  logger.info("Codex MCP server registered via config file.");
}

export async function removeCodexMcp(): Promise<void> {
  try {
    await execa("codex", ["mcp", "remove", "local-code-agent"], { stdio: "pipe" });
    logger.info("Codex MCP server removed via CLI.");
    return;
  } catch {
    // Fall back to config file
  }

  const exists = await access(CODEX_CONFIG_PATH).then(() => true).catch(() => false);
  if (!exists) return;

  const raw = await readFile(CODEX_CONFIG_PATH, "utf-8");
  const config = JSON.parse(raw) as Record<string, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mcpServers = (config.mcpServers as any) ?? {};
  delete mcpServers["local-code-agent"];
  config.mcpServers = mcpServers;

  await writeFile(CODEX_CONFIG_PATH, JSON.stringify(config, null, 2) + "\n", "utf-8");
}

export async function verifyCodexMcpRegistration(): Promise<boolean> {
  try {
    const result = await execa("codex", ["mcp", "list"], { stdio: "pipe" });
    return result.stdout.includes("local-code-agent");
  } catch {
    // Check config file
    const exists = await access(CODEX_CONFIG_PATH).then(() => true).catch(() => false);
    if (!exists) return false;
    const raw = await readFile(CODEX_CONFIG_PATH, "utf-8");
    return raw.includes("local-code-agent");
  }
}

export async function installCodexInstructions(): Promise<void> {
  await installManagedBlock(CODEX_INSTRUCTION_PATH);
  logger.info(`Codex instructions installed: ${CODEX_INSTRUCTION_PATH}`);
}

export async function removeCodexInstructions(): Promise<void> {
  await removeManagedBlock(CODEX_INSTRUCTION_PATH);
}
