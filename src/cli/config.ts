import pc from "picocolors";
import { loadConfig, setConfigValue } from "../config/store.js";

export async function runConfigGet(): Promise<void> {
  const config = await loadConfig();
  process.stderr.write(JSON.stringify(config, null, 2) + "\n");
}

export async function runConfigSet(key: string, value: string): Promise<void> {
  // Support shorthand keys
  const keyMap: Record<string, string> = {
    model: "model.id",
    context: "model.contextWindow",
    "max-iterations": "worker.maxIterations",
    "command-timeout": "worker.maxCommandDurationSeconds",
    temperature: "model.temperature",
  };

  const resolvedKey = keyMap[key] ?? key;

  try {
    await setConfigValue(resolvedKey, value);
    process.stderr.write(pc.green(`✓ Set ${resolvedKey} = ${value}\n`));
  } catch (err) {
    process.stderr.write(pc.red(`Failed: ${err instanceof Error ? err.message : String(err)}\n`));
    process.exit(1);
  }
}
