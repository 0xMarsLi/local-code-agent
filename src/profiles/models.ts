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
  /** Sent with every request, so they apply whatever the Modelfile says. */
  topP: number;
  topK: number;
  recommendedContexts: number[];
  approximateSizeGb: number;
  sweScore?: number;
}

export const MODEL_REGISTRY: Record<string, SupportedModel> = {
  "ornith-1.5-9b": {
    id: "ornith-1.5-9b",
    displayName: "Ornith 1.5 9B",
    ollamaModel: "ornith-1.5:9b",
    ollamaAlias: "local-slm-agent-ornith-1.5",
    category: "specialized-coding",
    minMemoryGb: 16,
    recommendedMemoryGb: 24,
    supportsTools: true,
    // Official recommendation for precise coding (temp 0.6, top_p 0.95, top_k 20).
    defaultTemperature: 0.6,
    topP: 0.95,
    topK: 20,
    recommendedContexts: [16384, 32768],
    // 5.6 GB weights + 0.9 GB vision projector (Ollama loads both).
    approximateSizeGb: 6.6,
    sweScore: 70.6,
  },
  "ornith-9b": {
    id: "ornith-9b",
    displayName: "Ornith 9B",
    ollamaModel: "ornith:9b",
    ollamaAlias: "local-slm-agent-ornith",
    category: "specialized-coding",
    minMemoryGb: 16,
    recommendedMemoryGb: 16,
    supportsTools: true,
    // Official recommendation for precise coding (temp 0.6, top_p 0.95, top_k 20).
    // Measured locally: same pass rate as 0.2, median 58 s vs 103 s.
    defaultTemperature: 0.6,
    topP: 0.95,
    topK: 20,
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
    // Official recommendation for precise coding (temp 0.6, top_p 0.95, top_k 20).
    // Not benchmarked locally (needs 32 GB).
    defaultTemperature: 0.6,
    topP: 0.95,
    topK: 20,
    recommendedContexts: [32768, 65536],
    approximateSizeGb: 22,
    sweScore: 75.6,
  },
};

// Ordered by preference — first model whose minMemoryGb fits is selected
// 1.5 first: 9/9 on the local benchmark vs 8/9 for 1.0, fewer steps (5 vs 7), higher on
// every published benchmark. 1.0 stays available for machines tight on memory (5.6 vs 6.6 GB).
const RECOMMENDATION_ORDER = ["ornith-35b", "ornith-1.5-9b", "ornith-9b"];

export function getRecommendedModelId(totalMemoryGb: number): string {
  for (const id of RECOMMENDATION_ORDER) {
    if (totalMemoryGb >= MODEL_REGISTRY[id].minMemoryGb) {
      return id;
    }
  }
  return "ornith-1.5-9b";
}

export function getModel(id: string): SupportedModel {
  const model = MODEL_REGISTRY[id];
  if (!model) throw new Error(`Unknown model: ${id}. Supported: ${Object.keys(MODEL_REGISTRY).join(", ")}`);
  return model;
}
