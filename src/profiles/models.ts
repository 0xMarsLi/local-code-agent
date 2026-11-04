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
  /** Sent with every request, so they apply whatever the Modelfile says. Omitted = vendor/Ollama default. */
  topP?: number;
  topK?: number;
  vendor: string;
  /** Where the SWE-bench figure comes from, shown in `model list` and the README. */
  benchmarkNote?: string;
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
    vendor: "DeepReinforce (Qwen3.5 base)",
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
    vendor: "DeepReinforce (Qwen3.5 base)",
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
    vendor: "DeepReinforce (Qwen3.5 base)",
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
  // ── Alternatives: opt-in with `model use <id>`. Not auto-selected unless benchmarked here. ──
  "gemma4-12b": {
    id: "gemma4-12b",
    displayName: "Gemma 4 12B",
    vendor: "Google DeepMind",
    ollamaModel: "gemma4:12b",
    ollamaAlias: "local-slm-agent-gemma4-12b",
    category: "general-coding",
    minMemoryGb: 16,
    recommendedMemoryGb: 24,
    supportsTools: true,
    // Google's recommended sampling for every Gemma 4 use case.
    defaultTemperature: 1.0,
    topP: 0.95,
    topK: 64,
    recommendedContexts: [16384, 32768],
    approximateSizeGb: 8.0,
    benchmarkNote: "No SWE-bench Verified score published for 12B; see docs/benchmark.md for the local result.",
  },
  "devstral-small-2-24b": {
    id: "devstral-small-2-24b",
    displayName: "Devstral Small 2 24B",
    vendor: "Mistral AI",
    ollamaModel: "devstral-small-2:24b",
    ollamaAlias: "local-slm-agent-devstral-small-2",
    category: "specialized-coding",
    minMemoryGb: 32,
    recommendedMemoryGb: 32,
    supportsTools: true,
    defaultTemperature: 0.15, // value shipped in Ollama's params for this model
    recommendedContexts: [32768, 65536],
    approximateSizeGb: 15,
    sweScore: 65.8,
    benchmarkNote: "Score from Mistral. Not benchmarked locally (needs 32 GB).",
  },
  "qwen3.6-35b-a3b": {
    id: "qwen3.6-35b-a3b",
    displayName: "Qwen3.6 35B-A3B (MoE, 3B active)",
    vendor: "Alibaba Qwen",
    ollamaModel: "qwen3.6:35b-a3b",
    ollamaAlias: "local-slm-agent-qwen3.6-35b",
    category: "general-coding",
    minMemoryGb: 32,
    recommendedMemoryGb: 48,
    supportsTools: true,
    // Qwen's recommendation for precise coding in thinking mode.
    defaultTemperature: 0.6,
    topP: 0.95,
    topK: 20,
    recommendedContexts: [32768, 65536],
    approximateSizeGb: 24,
    sweScore: 73.4,
    benchmarkNote: "Score as reported in the Ornith 1.5 model card. 3B active parameters per token, so fast for its size. Not benchmarked locally.",
  },
  "qwen3.8-27b": {
    id: "qwen3.8-27b",
    displayName: "Qwen3.8 27B",
    vendor: "Alibaba Qwen",
    ollamaModel: "qwen3.8:27b",
    ollamaAlias: "local-slm-agent-qwen3.8-27b",
    category: "general-coding",
    minMemoryGb: 32,
    recommendedMemoryGb: 32,
    supportsTools: true,
    defaultTemperature: 0.6,
    topP: 0.95,
    topK: 20,
    recommendedContexts: [32768, 65536],
    approximateSizeGb: 18,
    benchmarkNote: "SWE-bench Pro 61.7% (Qwen); no Verified score published. Not benchmarked locally.",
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
