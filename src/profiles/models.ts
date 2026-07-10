export interface SupportedModel {
  id: string;
  displayName: string;
  ollamaModel: string;
  ollamaAlias: string;
  category: "specialized-coding" | "general-coding";
  minMemoryGb: number;
  recommendedMemoryGb: number;
  supportsTools: boolean;
  defaultTemperature: number;
  recommendedContexts: number[];
  approximateSizeGb: number;
}

export const MODEL_REGISTRY: Record<string, SupportedModel> = {
  ornith: {
    id: "ornith",
    displayName: "Ornith 9B",
    ollamaModel: "ornith:9b",
    ollamaAlias: "local-code-agent-ornith",
    category: "specialized-coding",
    minMemoryGb: 8,
    recommendedMemoryGb: 16,
    supportsTools: true,
    defaultTemperature: 0.2,
    recommendedContexts: [16384, 32768, 65536],
    approximateSizeGb: 5.6,
  },
  qwen: {
    id: "qwen",
    displayName: "Qwen2.5-Coder 7B",
    ollamaModel: "qwen2.5-coder:7b",
    ollamaAlias: "local-code-agent-qwen",
    category: "general-coding",
    minMemoryGb: 8,
    recommendedMemoryGb: 16,
    supportsTools: true,
    defaultTemperature: 0.2,
    recommendedContexts: [16384, 32768, 65536],
    approximateSizeGb: 4.7,
  },
};

export function getModel(id: string): SupportedModel {
  const model = MODEL_REGISTRY[id];
  if (!model) throw new Error(`Unknown model: ${id}. Supported: ${Object.keys(MODEL_REGISTRY).join(", ")}`);
  return model;
}
