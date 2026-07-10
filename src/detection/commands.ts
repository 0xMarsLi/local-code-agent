import { execSync } from "node:child_process";

function run(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch {
    return "";
  }
}

export interface DetectedCommands {
  ollama: { installed: boolean; version: string | null; serviceAvailable: boolean };
  git: { installed: boolean; version: string | null };
  ripgrep: { installed: boolean };
  node: { version: string };
}

export async function detectCommands(): Promise<DetectedCommands> {
  const ollamaVersion = run("ollama --version");
  let ollamaServiceAvailable = false;

  if (ollamaVersion) {
    try {
      const res = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(3000) });
      ollamaServiceAvailable = res.ok;
    } catch {
      ollamaServiceAvailable = false;
    }
  }

  const gitVersion = run("git --version");
  const rgVersion = run("rg --version");

  return {
    ollama: {
      installed: !!ollamaVersion,
      version: ollamaVersion || null,
      serviceAvailable: ollamaServiceAvailable,
    },
    git: {
      installed: !!gitVersion,
      version: gitVersion || null,
    },
    ripgrep: {
      installed: !!rgVersion,
    },
    node: {
      version: process.version,
    },
  };
}
