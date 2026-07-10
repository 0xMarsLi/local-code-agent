import * as p from "@clack/prompts";
import pc from "picocolors";
import { detectSystem } from "../detection/system.js";
import { detectCommands } from "../detection/commands.js";
import { detectClients } from "../detection/clients.js";
import { buildRecommendation } from "../profiles/recommendation.js";
import { MODEL_REGISTRY } from "../profiles/models.js";
import { OllamaClient } from "../ollama/client.js";
import {
  pullModel,
  createModelAlias,
  ensureOllamaRunning,
} from "../ollama/installer.js";
import { loadConfig, saveConfig } from "../config/store.js";
import { DEFAULT_CONFIG } from "../config/schema.js";
import { registerClaudeMcp, installClaudeInstructions } from "../integrations/claude-code.js";
import { registerCodexMcp, installCodexInstructions } from "../integrations/codex.js";
import { logger } from "../observability/logger.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { access } from "node:fs/promises";

export interface InitOptions {
  yes: boolean;
}

export async function runInit(opts: InitOptions): Promise<void> {
  p.intro(pc.bold("Local Code Agent Setup"));

  // 1. Detect system
  const [system, commands, clients] = await Promise.all([
    detectSystem(),
    detectCommands(),
    detectClients(),
  ]);

  const rec = buildRecommendation(system);

  console.error("\nDetected system");
  console.error(`  OS: ${system.platform} ${system.osVersion}`);
  console.error(`  Architecture: ${system.arch}`);
  if (system.chipName) console.error(`  Chip: ${system.chipName}`);
  console.error(`  Unified memory: ${system.totalMemoryGb} GB`);
  console.error(`  Available memory: ${system.availableMemoryGb} GB`);
  console.error(`  Free disk space: ${system.freeDiskGb} GB`);

  if (!rec.supported) {
    p.outro(pc.red("Your machine does not meet minimum requirements.\n" + rec.warnings.join("\n")));
    process.exit(1);
  }

  for (const warn of rec.warnings) {
    p.log.warn(warn);
  }

  console.error("\nLocal runtime");
  console.error(`  Ollama: ${commands.ollama.installed ? commands.ollama.version : "not installed"}`);

  // 2. Select model
  let modelId: string;
  if (opts.yes) {
    modelId = rec.suggestedModelId;
  } else {
    const selected = await p.select({
      message: "Select a local model",
      options: Object.values(MODEL_REGISTRY).map((m) => ({
        value: m.id,
        label: `${m.displayName} — ${m.category}`,
        hint: `~${m.approximateSizeGb} GB download`,
      })),
      initialValue: rec.suggestedModelId,
    });
    if (p.isCancel(selected)) {
      p.outro("Cancelled.");
      process.exit(0);
    }
    modelId = selected as string;
  }

  const chosenModel = MODEL_REGISTRY[modelId];

  // 3. Select coding agents
  const availableClients = [];
  if (clients.claude.installed) availableClients.push({ value: "claude", label: "Claude Code" });
  if (clients.codex.installed) availableClients.push({ value: "codex", label: "Codex CLI" });

  let selectedClients: string[] = [];
  if (opts.yes) {
    selectedClients = availableClients.map((c) => c.value);
  } else if (availableClients.length > 0) {
    const sel = await p.multiselect({
      message: "Select coding agents to configure",
      options: availableClients,
      required: false,
    });
    if (p.isCancel(sel)) {
      p.outro("Cancelled.");
      process.exit(0);
    }
    selectedClients = sel as string[];
  } else {
    p.log.warn("No supported coding agents detected. Run `local-code-agent integration add` later.");
  }

  // 4. Install delegation instructions?
  let installInstructions = true;
  if (!opts.yes && selectedClients.length > 0) {
    const choice = await p.confirm({
      message: "Install delegation instructions in selected clients?",
      initialValue: true,
    });
    if (p.isCancel(choice)) {
      p.outro("Cancelled.");
      process.exit(0);
    }
    installInstructions = choice as boolean;
  }

  // Show recommended profile
  if (rec.profile) {
    console.error("\nRecommended profile");
    console.error(`  Quantization: ${rec.profile.quantization}`);
    console.error(`  Context window: ${rec.profile.contextWindow.toLocaleString()}`);
    console.error(`  Parallel tasks: ${rec.profile.parallelTasks}`);
    console.error(`  Max worker iterations: ${rec.profile.maxIterations}`);
  }

  if (!opts.yes) {
    const go = await p.confirm({ message: "Continue?", initialValue: true });
    if (p.isCancel(go) || !go) {
      p.outro("Aborted.");
      process.exit(0);
    }
  }

  const spin = p.spinner();

  // 5. Ensure Ollama running
  spin.start("Checking Ollama service");
  const ollamaRunning = await ensureOllamaRunning();
  if (!ollamaRunning) {
    spin.stop("Ollama not running");
    p.log.error("Could not start Ollama. Please launch Ollama and retry.");
    process.exit(1);
  }
  spin.stop("Ollama service available");

  const ollamaClient = new OllamaClient("http://127.0.0.1:11434");

  // 6. Pull model if needed
  spin.start(`Checking model ${chosenModel.ollamaModel}`);
  const models = await ollamaClient.listModels();
  const modelInstalled = models.some((m) => m.startsWith(chosenModel.ollamaModel.split(":")[0]));
  spin.stop(modelInstalled ? "Model already downloaded" : "Model not found, downloading");

  if (!modelInstalled) {
    p.log.step(`Downloading ${chosenModel.displayName} (~${chosenModel.approximateSizeGb} GB)...`);
    await pullModel(chosenModel.ollamaModel);
  }

  // 7. Create alias
  spin.start("Creating model profile");
  const contextWindow = rec.profile?.contextWindow ?? DEFAULT_CONFIG.model.contextWindow;
  await createModelAlias(ollamaClient, modelId, contextWindow, chosenModel.defaultTemperature);
  spin.stop(`Model alias created: ${chosenModel.ollamaAlias}`);

  // 8. Save config
  const config = await loadConfig();
  config.model.id = modelId as "ornith" | "qwen";
  config.model.ollamaModel = chosenModel.ollamaAlias;
  config.model.contextWindow = contextWindow;
  if (rec.profile) {
    config.worker.maxIterations = rec.profile.maxIterations;
  }
  config.integrations.claude = selectedClients.includes("claude");
  config.integrations.codex = selectedClients.includes("codex");
  await saveConfig(config);

  // 9. Find the local-code-agent executable
  const mcpExe = await findExecutable();

  // 10. Register MCP with selected clients
  for (const client of selectedClients) {
    spin.start(`Registering MCP with ${client}`);
    try {
      if (client === "claude") {
        await registerClaudeMcp(mcpExe);
      } else if (client === "codex") {
        await registerCodexMcp(mcpExe);
      }
      spin.stop(`${client} MCP registered`);
    } catch (err) {
      spin.stop(`${client} MCP registration failed`);
      logger.warn(err instanceof Error ? err.message : String(err));
    }
  }

  // 11. Install delegation instructions
  if (installInstructions) {
    for (const client of selectedClients) {
      spin.start(`Installing ${client} instructions`);
      try {
        if (client === "claude") {
          await installClaudeInstructions();
        } else if (client === "codex") {
          await installCodexInstructions();
        }
        spin.stop(`${client} instructions installed`);
      } catch (err) {
        spin.stop(`${client} instructions failed`);
        logger.warn(err instanceof Error ? err.message : String(err));
      }
    }
  }

  p.outro(pc.green("Local Code Agent is ready."));
}

async function findExecutable(): Promise<string> {
  // When installed globally, the binary is on PATH
  const { execSync } = await import("node:child_process");
  try {
    return execSync("which local-code-agent", { encoding: "utf-8" }).trim();
  } catch {
    // Fall back to current script
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const distExe = join(__dirname, "..", "..", "dist", "cli", "index.js");
    const exists = await access(distExe).then(() => true).catch(() => false);
    return exists ? `node ${distExe}` : "local-code-agent";
  }
}
