import * as p from "@clack/prompts";
import pc from "picocolors";
import { loadConfig, configExists, getConfigDir } from "../config/store.js";
import { removeClaudeMcp, removeClaudeInstructions } from "../integrations/claude-code.js";
import { removeCodexMcp, removeCodexInstructions } from "../integrations/codex.js";
import { rm } from "node:fs/promises";

export interface UninstallOptions {
  removeModels: boolean;
  keepConfig: boolean;
  yes: boolean;
}

export async function runUninstall(opts: UninstallOptions): Promise<void> {
  p.intro(pc.bold("Local Code Agent — Uninstall"));

  if (!opts.yes) {
    const go = await p.confirm({
      message: "Remove Local Code Agent registrations and configuration?",
      initialValue: false,
    });
    if (p.isCancel(go) || !go) {
      p.outro("Cancelled.");
      return;
    }
  }

  const config = await loadConfig();
  const spin = p.spinner();

  // Remove MCP registrations
  if (config.integrations.claude) {
    spin.start("Removing Claude Code MCP");
    try {
      await removeClaudeMcp();
      await removeClaudeInstructions();
      spin.stop("Claude Code integration removed");
    } catch (err) {
      spin.stop(pc.yellow(`Claude removal failed: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  if (config.integrations.codex) {
    spin.start("Removing Codex MCP");
    try {
      await removeCodexMcp();
      await removeCodexInstructions();
      spin.stop("Codex integration removed");
    } catch (err) {
      spin.stop(pc.yellow(`Codex removal failed: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  // Remove models if requested
  if (opts.removeModels) {
    const { execa } = await import("execa");
    for (const modelId of ["ornith", "qwen"]) {
      const { MODEL_REGISTRY } = await import("../profiles/models.js");
      const model = MODEL_REGISTRY[modelId];
      if (model) {
        try {
          await execa("ollama", ["rm", model.ollamaAlias]);
          process.stderr.write(pc.green(`✓ Removed ${model.ollamaAlias}\n`));
        } catch {
          // Model may not be installed
        }
      }
    }
  }

  // Remove config
  if (!opts.keepConfig && (await configExists())) {
    spin.start("Removing configuration");
    await rm(getConfigDir(), { recursive: true, force: true });
    spin.stop("Configuration removed");
  }

  p.outro(pc.green("Uninstall complete.\nOllama and downloaded models were preserved (use --remove-models to delete them)."));
}
