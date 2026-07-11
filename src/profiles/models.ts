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
  sweScore?: number;
}

export const MODEL_REGISTRY: Record<string, SupportedModel> = {
  "ornith-9b": {
    id: "ornith-9b",
    displayName: "Ornith 9B",
    ollamaModel: "ornith:9b",
    ollamaAlias: "local-slm-agent-ornith",
    category: "specialized-coding",
    minMemoryGb: 16,
    recommendedMemoryGb: 16,
    supportsTools: true,
    defaultTemperature: 0.2,
    recommendedContexts: [16384, 32768],
    approximateSizeGb: 5.6,
    sweScore: 69.4,
  },
  "ornith-35b": {
    id: "ornith-35b",
    displayName: "Ornith 35B",
    ollamaModel: "ornith:35b",
    ollamaAlias: "local-slm-agent-ornith-35b",
    category: "specialized-coding",
    minMemoryGb: 32,
    recommendedMemoryGb: 32,
    supportsTools: true,
    defaultTemperature: 0.2,
    recommendedContexts: [32768, 65536],
    approximateSizeGb: 22,
    sweScore: 75.6,
  },
};

// Ordered by preference — first model whose minMemoryGb fits is selected
const RECOMMENDATION_ORDER = ["ornith-35b", "ornith-9b"];

export function getRecommendedModelId(totalMemoryGb: number): string {
  for (const id of RECOMMENDATION_ORDER) {
    if (totalMemoryGb >= MODEL_REGISTRY[id].minMemoryGb) {
      return id;
    }
  }
  return "ornith-9b";
}

export function getModel(id: string): SupportedModel {
  const model = MODEL_REGISTRY[id];
  if (!model) throw new Error(`Unknown model: ${id}. Supported: ${Object.keys(MODEL_REGISTRY).join(", ")}`);
  return model;
}
