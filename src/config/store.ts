import { readFile, writeFile, mkdir, copyFile, access } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { ConfigSchema, DEFAULT_CONFIG, type Config } from "./schema.js";
import { logger } from "../observability/logger.js";

const CONFIG_DIR = join(homedir(), ".local-code-agent");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

export function getConfigDir(): string {
  return CONFIG_DIR;
}

export function getConfigPath(): string {
  return CONFIG_PATH;
}

export async function configExists(): Promise<boolean> {
  try {
    await access(CONFIG_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function loadConfig(): Promise<Config> {
  await mkdir(CONFIG_DIR, { recursive: true });

  if (!(await configExists())) {
    return DEFAULT_CONFIG;
  }

  const raw = await readFile(CONFIG_PATH, "utf-8");
  const parsed = JSON.parse(raw);
  const result = ConfigSchema.safeParse(parsed);

  if (!result.success) {
    logger.warn("Config validation failed, using defaults");
    logger.debug("Validation errors: " + JSON.stringify(result.error.flatten()));
    return DEFAULT_CONFIG;
  }

  return result.data;
}

export async function saveConfig(config: Config): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });

  if (await configExists()) {
    const backupPath = CONFIG_PATH + ".bak";
    await copyFile(CONFIG_PATH, backupPath);
  }

  // Atomic write via temp file
  const tmp = CONFIG_PATH + ".tmp";
  await writeFile(tmp, JSON.stringify(config, null, 2) + "\n", "utf-8");
  const { rename } = await import("node:fs/promises");
  await rename(tmp, CONFIG_PATH);
}

export async function setConfigValue(
  key: string,
  value: string
): Promise<void> {
  const config = await loadConfig();
  const parts = key.split(".");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let target: any = config;
  for (let i = 0; i < parts.length - 1; i++) {
    target = target[parts[i]];
    if (typeof target !== "object" || target === null) {
      throw new Error(`Invalid config key: ${key}`);
    }
  }

  const lastKey = parts[parts.length - 1];
  const existing = target[lastKey];

  if (typeof existing === "number") {
    target[lastKey] = Number(value);
  } else if (typeof existing === "boolean") {
    target[lastKey] = value === "true";
  } else {
    target[lastKey] = value;
  }

  const result = ConfigSchema.safeParse(config);
  if (!result.success) {
    throw new Error(
      "Config validation failed: " + JSON.stringify(result.error.flatten())
    );
  }

  await saveConfig(result.data);
}
