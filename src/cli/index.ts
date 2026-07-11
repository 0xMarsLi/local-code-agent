#!/usr/bin/env node
import { Command } from "commander";
import { runInit } from "./init.js";
import { runDoctor } from "./doctor.js";
import { runModelList, runModelUse } from "./model.js";
import { runIntegrationAdd, runIntegrationRemove } from "./integration.js";
import { runConfigGet, runConfigSet } from "./config.js";
import { runUninstall } from "./uninstall.js";
import { runLogs } from "./logs.js";
import { runUsage } from "./usage.js";
import { startMcpServer } from "../mcp/server.js";

const program = new Command();

program
  .name("local-slm-agent")
  .description("A local implementation agent for Claude Code, Codex, and other MCP clients.")
  .version("0.1.0");

program
  .command("init")
  .description("Set up Local Code Agent with guided installation wizard")
  .option("--yes", "Accept all defaults without prompting")
  .action(async (opts) => {
    await runInit({ yes: opts.yes ?? false });
  });

program
  .command("doctor")
  .description("Check system health and diagnose issues")
  .action(async () => {
    await runDoctor();
  });

program
  .command("mcp")
  .description("Start the MCP stdio server (used by Claude Code and Codex)")
  .action(async () => {
    await startMcpServer();
  });

const model = program.command("model").description("Manage local models");

model
  .command("list")
  .description("List supported models and their status")
  .action(async () => {
    await runModelList();
  });

model
  .command("use <model>")
  .description("Switch to a different model (ornith or qwen)")
  .action(async (modelId: string) => {
    await runModelUse(modelId);
  });

const integration = program.command("integration").description("Manage client integrations");

integration
  .command("add <client>")
  .description("Register Local Code Agent with a client (claude or codex)")
  .option("--instructions", "Install delegation instructions")
  .option("--no-instructions", "Skip delegation instructions")
  .option("--scope <scope>", "MCP scope (user)", "user")
  .action(async (client: string, opts) => {
    await runIntegrationAdd(client, {
      instructions: opts.instructions !== false,
      scope: opts.scope,
    });
  });

integration
  .command("remove <client>")
  .description("Remove Local Code Agent from a client")
  .action(async (client: string) => {
    await runIntegrationRemove(client);
  });

const config = program.command("config").description("Manage configuration");

config
  .command("get")
  .description("Print current configuration")
  .action(async () => {
    await runConfigGet();
  });

config
  .command("set <key> <value>")
  .description("Set a configuration value (e.g. model.contextWindow 32768)")
  .action(async (key: string, value: string) => {
    await runConfigSet(key, value);
  });

program
  .command("logs")
  .description("Show the last-task human-readable log for this repository")
  .option("-n, --tail <lines>", "Show last N lines", (v) => parseInt(v, 10))
  .option("--history", "Also print recent task summary list")
  .action(async (opts) => {
    await runLogs({ tail: opts.tail, follow: opts.history ?? false });
  });

program
  .command("usage")
  .description("Show token and task usage statistics")
  .option("--project", "Show per-task history for the current repository instead of global totals")
  .action(async (opts) => {
    await runUsage({ project: opts.project ?? false });
  });

program
  .command("uninstall")
  .description("Remove Local Code Agent registrations and configuration")
  .option("--remove-models", "Also remove downloaded Ollama models")
  .option("--keep-config", "Keep configuration file")
  .option("--yes", "Skip confirmation prompts")
  .action(async (opts) => {
    await runUninstall({
      removeModels: opts.removeModels ?? false,
      keepConfig: opts.keepConfig ?? false,
      yes: opts.yes ?? false,
    });
  });

program.parseAsync().catch((err: unknown) => {
  process.stderr.write(
    `Error: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
