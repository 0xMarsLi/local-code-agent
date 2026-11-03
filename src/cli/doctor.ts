import pc from "picocolors";
import { detectSystem } from "../detection/system.js";
import { detectCommands } from "../detection/commands.js";
import { detectClients } from "../detection/clients.js";
import { loadConfig, configExists } from "../config/store.js";
import { OllamaClient } from "../ollama/client.js";
import { checkOllamaHealth } from "../ollama/health.js";
import {
  verifyClaudeMcpRegistration,
} from "../integrations/claude-code.js";
import { verifyCodexMcpRegistration } from "../integrations/codex.js";
import { recoverStaleWorkspaces } from "../repository/stale-recovery.js";
import { execa } from "execa";
import { SANDBOX_EXEC, sandboxAvailable } from "../security/sandbox.js";

type CheckStatus = "PASS" | "WARN" | "FAIL" | "SKIP";

interface CheckResult {
  name: string;
  status: CheckStatus;
  detail?: string;
}

function printCheck(result: CheckResult): void {
  const icon =
    result.status === "PASS" ? pc.green("PASS") :
    result.status === "WARN" ? pc.yellow("WARN") :
    result.status === "FAIL" ? pc.red("FAIL") :
    pc.gray("SKIP");
  const detail = result.detail ? `  ${pc.gray(result.detail)}` : "";
  process.stderr.write(`  [${icon}] ${result.name}${detail}\n`);
}

export async function runDoctor(): Promise<void> {
  process.stderr.write(pc.bold("\nLocal Code Agent — Doctor\n\n"));

  const [system, commands, clients] = await Promise.all([
    detectSystem(),
    detectCommands(),
    detectClients(),
  ]);

  const checks: CheckResult[] = [];

  // Platform
  checks.push({
    name: "Platform",
    status: system.platform === "darwin" ? "PASS" : "WARN",
    detail: `${system.platform} ${system.arch}`,
  });

  // Node version
  const nodeVer = parseInt(process.version.slice(1), 10);
  checks.push({
    name: "Node.js version",
    status: nodeVer >= 20 ? "PASS" : "FAIL",
    detail: process.version,
  });

  // Config
  const cfgExists = await configExists();
  checks.push({
    name: "Configuration",
    status: cfgExists ? "PASS" : "WARN",
    detail: cfgExists ? "~/.local-slm-agent/config.json" : "Not initialized — run 'local-slm-agent init'",
  });

  // Disk space
  checks.push({
    name: "Disk space",
    status: system.freeDiskGb > 15 ? "PASS" : system.freeDiskGb > 6 ? "WARN" : "FAIL",
    detail: `${system.freeDiskGb} GB free`,
  });

  // Ollama installed
  checks.push({
    name: "Ollama installed",
    status: commands.ollama.installed ? "PASS" : "FAIL",
    detail: commands.ollama.version ?? "not found",
  });

  // Ollama service
  checks.push({
    name: "Ollama service",
    status: commands.ollama.serviceAvailable ? "PASS" : "FAIL",
    detail: commands.ollama.serviceAvailable ? "running" : "not reachable",
  });

  // Model health
  if (cfgExists && commands.ollama.serviceAvailable) {
    const config = await loadConfig();
    const client = new OllamaClient(config.runtime.baseUrl);
    const health = await checkOllamaHealth(client, config.model.ollamaModel);
    checks.push({
      name: `Model: ${config.model.ollamaModel}`,
      status: health.modelAvailable ? "PASS" : "FAIL",
      detail: health.error ?? "available",
    });
    checks.push({
      name: "Tool calling",
      status: health.canCallTools ? "PASS" : "WARN",
      detail: health.canCallTools ? "smoke test passed" : health.error ?? "failed",
    });
  } else {
    checks.push({ name: "Model availability", status: "SKIP" });
    checks.push({ name: "Tool calling", status: "SKIP" });
  }

  // Git
  checks.push({
    name: "Git",
    status: commands.git.installed ? "PASS" : "WARN",
    detail: commands.git.version ?? "not found",
  });

  // ripgrep (optional but recommended)
  checks.push({
    name: "ripgrep (optional)",
    status: commands.ripgrep.installed ? "PASS" : "WARN",
    detail: commands.ripgrep.installed ? "available" : "not found — using grep fallback",
  });

  // Command sandbox: actually run something under it, so a broken sandbox-exec shows up here.
  const sandboxMode = cfgExists ? (await loadConfig().catch(() => null))?.security.sandbox ?? "auto" : "auto";
  checks.push(await checkSandbox(sandboxMode));

  // Claude Code
  checks.push({
    name: "Claude Code installed",
    status: clients.claude.installed ? "PASS" : "SKIP",
    detail: clients.claude.version ?? "not found",
  });

  if (clients.claude.installed) {
    const registered = await verifyClaudeMcpRegistration();
    checks.push({
      name: "Claude Code MCP registration",
      status: registered ? "PASS" : "WARN",
      detail: registered ? "local-code-agent registered" : "not registered — run integration add claude",
    });
  }

  // Codex
  checks.push({
    name: "Codex CLI installed",
    status: clients.codex.installed ? "PASS" : "SKIP",
    detail: clients.codex.version ?? "not found",
  });

  if (clients.codex.installed) {
    const registered = await verifyCodexMcpRegistration();
    checks.push({
      name: "Codex MCP registration",
      status: registered ? "PASS" : "WARN",
      detail: registered ? "local-code-agent registered" : "not registered — run integration add codex",
    });
  }

  // Stale workspace recovery
  try {
    const recovery = await recoverStaleWorkspaces();
    if (recovery.recovered.length > 0) {
      checks.push({
        name: "Stale workspace cleanup",
        status: "PASS",
        detail: `Recovered ${recovery.recovered.length} stale workspace(s)`,
      });
    } else if (recovery.warnings.length > 0) {
      checks.push({
        name: "Stale workspace cleanup",
        status: "WARN",
        detail: recovery.warnings.slice(0, 3).join("; "),
      });
    }
    // No stale workspaces found — skip printing this check to reduce noise
  } catch (err) {
    checks.push({
      name: "Stale workspace cleanup",
      status: "WARN",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  for (const check of checks) {
    printCheck(check);
  }

  const failed = checks.filter((c) => c.status === "FAIL").length;
  const warned = checks.filter((c) => c.status === "WARN").length;

  process.stderr.write(
    `\n${pc.bold("Summary:")} ${checks.length} checks — ${pc.green(String(checks.filter((c) => c.status === "PASS").length))} passed, ${pc.yellow(String(warned))} warnings, ${pc.red(String(failed))} failed\n\n`
  );

  if (failed > 0) process.exit(1);
}

async function checkSandbox(mode: "auto" | "off"): Promise<CheckResult> {
  const name = "Command sandbox";
  if (mode === "off") return { name, status: "WARN", detail: "disabled in config (security.sandbox = off)" };
  if (!sandboxAvailable()) return { name, status: "WARN", detail: "sandbox-exec not available: commands run without OS isolation" };
  const r = await execa(SANDBOX_EXEC, ["-p", "(version 1)(allow default)(deny network*)", "/usr/bin/true"], { reject: false });
  return r.exitCode === 0
    ? { name, status: "PASS", detail: "macOS Seatbelt: writes limited to the workspace, network denied" }
    : { name, status: "FAIL", detail: `sandbox-exec failed: ${r.stderr.trim().slice(0, 120)}` };
}
