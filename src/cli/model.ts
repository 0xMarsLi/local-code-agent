import pc from "picocolors";
import * as p from "@clack/prompts";
import { MODEL_REGISTRY } from "../profiles/models.js";
import { OllamaClient } from "../ollama/client.js";
import { pullModel, createModelAlias } from "../ollama/installer.js";
import { loadConfig, saveConfig } from "../config/store.js";

export async function runModelList(): Promise<void> {
  const config = await loadConfig();
  const client = new OllamaClient(config.runtime.baseUrl);

  let installedModels: string[] = [];
  try {
    installedModels = await client.listModels();
  } catch {
    // Ollama not running
  }

  process.stderr.write(pc.bold("\nSupported models\n\n"));

  for (const model of Object.values(MODEL_REGISTRY)) {
    const isActive = config.model.id === model.id;
    const isInstalled = installedModels.some((m) => m.startsWith(model.ollamaAlias));
    const activeMarker = isActive ? pc.green(" ← active") : "";
    const installedMarker = isInstalled ? pc.cyan(" [installed]") : "";

    process.stderr.write(
      `  ${isActive ? pc.green("●") : "○"} ${pc.bold(model.id)} — ${model.displayName}${activeMarker}${installedMarker}\n`
    );
    process.stderr.write(
      `    ${model.vendor}  |  ${model.ollamaModel}  |  ${model.approximateSizeGb} GB  |  ${model.minMemoryGb} GB+ RAM` +
        (model.sweScore ? `  |  SWE-bench Verified ${model.sweScore}%` : "") + "\n"
    );
    if (model.benchmarkNote) process.stderr.write(`    ${pc.gray(model.benchmarkNote)}\n`);
  }
  process.stderr.write("\n");
}

export async function runModelUse(modelId: string): Promise<void> {
  const model = MODEL_REGISTRY[modelId];
  if (!model) {
    process.stderr.write(pc.red(`Unknown model: ${modelId}. Use one of: ${Object.keys(MODEL_REGISTRY).join(", ")}\n`));
    process.exit(1);
  }

  const config = await loadConfig();
  const client = new OllamaClient(config.runtime.baseUrl);

  if (!(await client.isAvailable())) {
    process.stderr.write(pc.red("Ollama service is not running.\n"));
    process.exit(1);
  }

  const models = await client.listModels();
  const baseInstalled = models.some((m) => m.startsWith(model.ollamaModel.split(":")[0]));

  if (!baseInstalled) {
    const go = await p.confirm({
      message: `${model.displayName} is not downloaded (~${model.approximateSizeGb} GB). Download now?`,
      initialValue: true,
    });
    if (p.isCancel(go) || !go) {
      process.stderr.write("Aborted.\n");
      process.exit(0);
    }
    await pullModel(model.ollamaModel);
  }

  const spin = p.spinner();
  spin.start("Creating model alias");
  await createModelAlias(client, modelId, config.model.contextWindow, model.defaultTemperature);
  spin.stop("Model alias created");

  config.model.id = modelId as "ornith" | "qwen";
  config.model.ollamaModel = model.ollamaAlias;
  await saveConfig(config);

  process.stderr.write(pc.green(`✓ Switched to ${model.displayName}\n`));
}
