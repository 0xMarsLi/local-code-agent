import pc from "picocolors";
import { registerClaudeMcp, installClaudeInstructions, removeClaudeMcp, removeClaudeInstructions } from "../integrations/claude-code.js";
import { registerCodexMcp, installCodexInstructions, removeCodexMcp, removeCodexInstructions } from "../integrations/codex.js";
import { loadConfig, saveConfig } from "../config/store.js";
import { execSync } from "node:child_process";

async function findMcpExecutable(): Promise<string> {
  try {
    return execSync("which local-code-agent", { encoding: "utf-8" }).trim();
  } catch {
    return "local-code-agent";
  }
}

export async function runIntegrationAdd(
  client: string,
  opts: { instructions: boolean; scope: string }
): Promise<void> {
  const exe = await findMcpExecutable();
  const config = await loadConfig();

  if (client === "claude") {
    try {
      await registerClaudeMcp(exe);
      process.stderr.write(pc.green("✓ Claude Code MCP registered\n"));
      config.integrations.claude = true;
    } catch (err) {
      process.stderr.write(pc.red(`Claude MCP registration failed: ${err instanceof Error ? err.message : String(err)}\n`));
    }

    if (opts.instructions) {
      try {
        await installClaudeInstructions();
        process.stderr.write(pc.green("✓ Claude Code instructions installed\n"));
      } catch (err) {
        process.stderr.write(pc.yellow(`Instructions failed: ${err instanceof Error ? err.message : String(err)}\n`));
      }
    }
  } else if (client === "codex") {
    try {
      await registerCodexMcp(exe);
      process.stderr.write(pc.green("✓ Codex MCP registered\n"));
      config.integrations.codex = true;
    } catch (err) {
      process.stderr.write(pc.red(`Codex MCP registration failed: ${err instanceof Error ? err.message : String(err)}\n`));
    }

    if (opts.instructions) {
      try {
        await installCodexInstructions();
        process.stderr.write(pc.green("✓ Codex instructions installed\n"));
      } catch (err) {
        process.stderr.write(pc.yellow(`Instructions failed: ${err instanceof Error ? err.message : String(err)}\n`));
      }
    }
  } else {
    process.stderr.write(pc.red(`Unknown client: ${client}. Use 'claude' or 'codex'.\n`));
    process.exit(1);
  }

  await saveConfig(config);
}

export async function runIntegrationRemove(client: string): Promise<void> {
  const config = await loadConfig();

  if (client === "claude") {
    await removeClaudeMcp();
    await removeClaudeInstructions();
    config.integrations.claude = false;
    process.stderr.write(pc.green("✓ Claude Code integration removed\n"));
  } else if (client === "codex") {
    await removeCodexMcp();
    await removeCodexInstructions();
    config.integrations.codex = false;
    process.stderr.write(pc.green("✓ Codex integration removed\n"));
  } else {
    process.stderr.write(pc.red(`Unknown client: ${client}\n`));
    process.exit(1);
  }

  await saveConfig(config);
}
