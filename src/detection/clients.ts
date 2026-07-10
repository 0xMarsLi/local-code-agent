import { execSync } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

function run(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch {
    return "";
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export interface DetectedClients {
  claude: {
    installed: boolean;
    version: string | null;
    mcpConfigPath: string | null;
    instructionPath: string | null;
  };
  codex: {
    installed: boolean;
    version: string | null;
    mcpConfigPath: string | null;
    instructionPath: string | null;
  };
}

export async function detectClients(): Promise<DetectedClients> {
  const claudeVersion = run("claude --version");
  const codexVersion = run("codex --version");

  // Claude Code stores MCP servers in ~/.claude/settings.json (user scope)
  const claudeMcpPath = join(homedir(), ".claude", "settings.json");
  const claudeInstructionPath = join(homedir(), ".claude", "CLAUDE.md");

  // Codex stores MCP and agent instructions in ~/.codex/
  const codexMcpPath = join(homedir(), ".codex", "config.json");
  const codexInstructionPath = join(homedir(), ".codex", "AGENTS.md");

  return {
    claude: {
      installed: !!claudeVersion,
      version: claudeVersion || null,
      mcpConfigPath: (await fileExists(claudeMcpPath)) ? claudeMcpPath : null,
      instructionPath: (await fileExists(claudeInstructionPath)) ? claudeInstructionPath : null,
    },
    codex: {
      installed: !!codexVersion,
      version: codexVersion || null,
      mcpConfigPath: (await fileExists(codexMcpPath)) ? codexMcpPath : null,
      instructionPath: (await fileExists(codexInstructionPath)) ? codexInstructionPath : null,
    },
  };
}
