import { z } from "zod";

export const ConfigSchema = z.object({
  version: z.literal(1),
  runtime: z.object({
    provider: z.literal("ollama"),
    baseUrl: z.string().url().default("http://127.0.0.1:11434"),
  }),
  model: z.object({
    id: z.string(),
    ollamaModel: z.string(),
    contextWindow: z.number().int().min(4096).max(131072).default(32768),
    temperature: z.number().min(0).max(2).default(0.6),
  }),
  worker: z.object({
    maxIterations: z.number().int().min(1).max(50).default(8),
    maxChangedFiles: z.number().int().min(1).max(100).default(10),
    maxTaskDurationSeconds: z.number().int().min(60).max(7200).default(1800),
    maxCommandDurationSeconds: z.number().int().min(10).max(1800).default(600),
    parallelTasks: z.number().int().min(1).max(1).default(1),
  }),
  security: z.object({
    respectGitignore: z.boolean().default(true),
    denySensitiveFiles: z.boolean().default(true),
    allowNetworkCommands: z.boolean().default(false),
    allowGitWriteCommands: z.boolean().default(false),
    /** Run commands under the OS sandbox (macOS Seatbelt). "off" only for debugging. */
    sandbox: z.enum(["auto", "off"]).default("auto"),
  }),
  integrations: z.object({
    claude: z.boolean().default(false),
    codex: z.boolean().default(false),
  }),
});

export type Config = z.infer<typeof ConfigSchema>;

export const DEFAULT_CONFIG: Config = {
  version: 1,
  runtime: {
    provider: "ollama",
    baseUrl: "http://127.0.0.1:11434",
  },
  model: {
    id: "ornith-1.5-9b",
    ollamaModel: "local-slm-agent-ornith-1.5",
    contextWindow: 32768,
    temperature: 0.6,
  },
  worker: {
    maxIterations: 8,
    maxChangedFiles: 10,
    maxTaskDurationSeconds: 1800,
    maxCommandDurationSeconds: 600,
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
