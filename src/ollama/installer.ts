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

export async function ensureOllamaRunning(): Promise<boolean> {
  const client = new OllamaClient("http://127.0.0.1:11434");
  if (await client.isAvailable()) return true;

  // Try launching Ollama app on macOS
  try {
    await execa("open", ["-a", "Ollama"], { timeout: 5000 });
    // Wait up to 15 seconds for service
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (await client.isAvailable()) return true;
    }
  } catch {
    // App not found or failed
  }

  return false;
}
