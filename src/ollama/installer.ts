import { execa } from "execa";
import { OllamaClient } from "./client.js";
import { buildModelfile, saveModelfile } from "./modelfile.js";
import { getModel } from "../profiles/models.js";
import { logger } from "../observability/logger.js";

export async function pullModel(modelTag: string): Promise<void> {
  logger.info(`Pulling model: ${modelTag}`);
  // Stream pull progress to stderr
  const proc = execa("ollama", ["pull", modelTag], { stderr: "inherit" });
  await proc;
}

export async function createModelAlias(
  client: OllamaClient,
  modelId: string,
  contextWindow: number,
  temperature: number
): Promise<void> {
  const model = getModel(modelId);

  const content = buildModelfile({
    baseModel: model.ollamaModel,
    contextWindow,
    temperature,
  });

  const modelfilePath = await saveModelfile(model.ollamaAlias, content);
  logger.debug(`Modelfile saved: ${modelfilePath}`);

  logger.info(`Creating Ollama alias: ${model.ollamaAlias}`);
  await execa("ollama", ["create", model.ollamaAlias, "-f", modelfilePath]);

  // Verify
  const models = await client.listModels();
  if (!models.some((m) => m.startsWith(model.ollamaAlias))) {
    throw new Error(`Alias ${model.ollamaAlias} not found after creation.`);
  }
}

export type OllamaStartResult =
  | { ok: true }
  | { ok: false; reason: "not_installed" | "not_running" | "timeout" };

/**
 * Check if Ollama is installed and running.
 * Does NOT attempt installation — that requires user confirmation.
 */
export async function checkOllamaReady(): Promise<OllamaStartResult> {
  const client = new OllamaClient("http://127.0.0.1:11434");

  // Check if service is already up
  if (await client.isAvailable()) return { ok: true };

  // Check if binary exists
  const { exitCode } = await execa("ollama", ["--version"], { reject: false, stdio: "pipe" });
  if (exitCode !== 0) return { ok: false, reason: "not_installed" };

  // Binary exists but service not running — try launching app
  try {
    await execa("open", ["-a", "Ollama"], { timeout: 5000, stdio: "pipe" });
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (await client.isAvailable()) return { ok: true };
    }
    return { ok: false, reason: "timeout" };
  } catch {
    return { ok: false, reason: "not_running" };
  }
}

/** @deprecated Use checkOllamaReady() instead */
export async function ensureOllamaRunning(): Promise<boolean> {
  const result = await checkOllamaReady();
  return result.ok;
}
