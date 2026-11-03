/**
 * Creates a minimal Config suitable for integration tests.
 * Does not read from disk — returns a hard-coded test configuration.
 */

import type { Config } from "../../src/config/schema.js";

export function makeTestConfig(overrides: Partial<Config> = {}): Config {
  const base: Config = {
    version: 1,
    runtime: {
      provider: "ollama",
      baseUrl: "http://localhost:11434",
    },
    model: {
      id: "ornith:9b",
      ollamaModel: "ornith:9b",
      contextWindow: 8192,
      temperature: 0.2,
    },
    worker: {
      maxIterations: 8,
      maxChangedFiles: 20,
      maxTaskDurationSeconds: 300,
      maxCommandDurationSeconds: 60,
      parallelTasks: 1,
    },
    security: {
      respectGitignore: true,
      denySensitiveFiles: true,
      allowNetworkCommands: false,
      allowGitWriteCommands: false,
      sandbox: "auto",
    },
    integrations: {
      claude: false,
      codex: false,
    },
  };

  return { ...base, ...overrides };
}
