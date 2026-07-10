import { type Config } from "./schema.js";

// Future migrations will be added here as versioned functions
export function migrateConfig(raw: Record<string, unknown>): Config | null {
  if (typeof raw.version !== "number") return null;
  // Version 1 is current; nothing to migrate
  return raw as unknown as Config;
}
