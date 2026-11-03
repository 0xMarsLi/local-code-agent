import os from "node:os";
import { createRequire } from "node:module";

const _require = createRequire(import.meta.url);
// vm_stat is macOS-only; use dynamic require to avoid import errors on other platforms
let execSync: ((cmd: string) => Buffer) | null = null;
try {
  execSync = (_require("node:child_process") as { execSync: (cmd: string) => Buffer }).execSync;
} catch {
  // not available
}

export interface HardwareProfile {
  memoryGb: number;
  quantization: "Q4" | "Q8" | "none";
  contextWindow: number;
  parallelTasks: number;
  maxIterations: number;
  status: "unsupported" | "limited" | "recommended" | "high" | "large";
}

const PROFILES: HardwareProfile[] = [
  { memoryGb: 16, quantization: "Q4", contextWindow: 16384, parallelTasks: 1, maxIterations: 5, status: "limited" },
  { memoryGb: 24, quantization: "Q4", contextWindow: 32768, parallelTasks: 1, maxIterations: 8, status: "recommended" },
  { memoryGb: 32, quantization: "Q4", contextWindow: 32768, parallelTasks: 1, maxIterations: 10, status: "high" },
  { memoryGb: 48, quantization: "Q8", contextWindow: 65536, parallelTasks: 1, maxIterations: 12, status: "large" },
];

export function getHardwareProfile(totalMemoryGb: number): HardwareProfile | null {
  if (totalMemoryGb < 16) return null;
  let best = PROFILES[0];
  for (const profile of PROFILES) {
    if (totalMemoryGb >= profile.memoryGb) best = profile;
  }
  return best;
}

// ─── KV cache estimation ─────────────────────────────────────────────────────

export interface ModelArchParams {
  layers: number;
  kvHeads: number;
  headDim: number;
  // bytes per element: 2 = FP16 (default), 1 = Q8
  bpe?: number;
}

// Well-known architectures by Ollama family name
const KNOWN_ARCH: Record<string, ModelArchParams> = {
  // ornith:9b / Qwen3.5-9B variant (qwen35 family, 32L/4KV/256d)
  qwen35:  { layers: 32, kvHeads: 4,  headDim: 256 },
  // Qwen2.5-Coder-7B (qwen2 family, 28L/4KV/128d)
  qwen2:   { layers: 28, kvHeads: 4,  headDim: 128 },
  // llama3 8B (32L/8KV/128d)
  llama:   { layers: 32, kvHeads: 8,  headDim: 128 },
};

export function estimateKvCacheGb(arch: ModelArchParams, contextTokens: number): number {
  const bpe = arch.bpe ?? 2; // FP16 default
  const bytes = 2 * arch.layers * arch.kvHeads * arch.headDim * contextTokens * bpe;
  return bytes / 1024 ** 3;
}

// ─── macOS available memory ──────────────────────────────────────────────────

export interface MacMemoryInfo {
  totalGb: number;
  // free + inactive (file-backed reclaimable) + purgeable + speculative
  availableGb: number;
}

export function getMacMemoryInfo(): MacMemoryInfo {
  const totalGb = os.totalmem() / 1024 ** 3;

  if (process.platform !== "darwin" || !execSync) {
    return { totalGb, availableGb: totalGb * 0.5 };
  }

  try {
    const out = execSync("vm_stat").toString();
    const pageSize = 16384; // macOS default 16 KB pages on Apple Silicon
    const extract = (key: string): number => {
      const m = out.match(new RegExp(`${key}:\\s+([\\d]+)`));
      return m ? parseInt(m[1], 10) * pageSize : 0;
    };

    const free        = extract("Pages free");
    const inactive    = extract("Pages inactive");
    const purgeable   = extract("Pages purgeable");
    const speculative = extract("Pages speculative");

    const availableGb = (free + inactive + purgeable + speculative) / 1024 ** 3;
    return { totalGb, availableGb };
  } catch {
    return { totalGb, availableGb: totalGb * 0.5 };
  }
}

// ─── Memory guard ────────────────────────────────────────────────────────────

export interface MemoryGuardResult {
  action: "refuse" | "cap_8k" | "cap_16k" | "use_configured";
  contextWindow?: number;
  warning?: string;
  totalGb: number;
  availableGb: number;
  loadedModelGb: number;
  kvCacheGb: number;
  headroomGb: number;
}

export interface MemoryGuardInput {
  configuredContext: number;
  // sum of size_vram of all currently loaded Ollama models (bytes)
  loadedModelBytes?: number;
  // architecture family for KV cache estimation (e.g. "qwen35")
  archFamily?: string;
  // override for testing — skips vm_stat call
  _memoryOverride?: MacMemoryInfo;
}

export function evaluateMemoryGuard(input: MemoryGuardInput): MemoryGuardResult {
  const { configuredContext, loadedModelBytes = 0, archFamily } = input;

  const { totalGb, availableGb } = input._memoryOverride ?? getMacMemoryInfo();
  const loadedModelGb = loadedModelBytes / 1024 ** 3;

  // Estimate KV cache for the configured context
  const arch = archFamily ? KNOWN_ARCH[archFamily] : undefined;
  const kvCacheGb = arch
    ? estimateKvCacheGb(arch, configuredContext)
    : configuredContext * 128_000 / 1024 ** 3; // conservative fallback: 128 KB/token

  // Safety buffer: max(4 GB, 20% of total) — from community research
  const safetyBufferGb = Math.max(4, totalGb * 0.2);

  // Headroom = available memory - KV cache we're about to allocate - safety buffer.
  // Weights of a model that is not loaded yet are deliberately not subtracted: the buffer
  // covers them. "available" (free + inactive + purgeable + speculative) excludes memory
  // macOS can still reclaim by compressing other apps, so counting weights on top of the
  // buffer double-counts. Measured on a 24 GB M-series Mac (2026-11): 8.0 GB available,
  // cold ornith:9b at 16K → task completed in 52 s, ~3.5 GB left, swap +0.17 GB.
  // Subtracting the 5.6 GB of weights as well would have refused that run.
  const headroomGb = availableGb - kvCacheGb - safetyBufferGb;

  const base = { totalGb, availableGb, loadedModelGb, kvCacheGb, headroomGb };

  if (headroomGb < 0) {
    return {
      ...base,
      action: "refuse",
      warning: `Insufficient memory: ${availableGb.toFixed(1)} GB available, need ${(kvCacheGb + safetyBufferGb).toFixed(1)} GB (${kvCacheGb.toFixed(1)} GB KV cache @ ${Math.round(configuredContext / 1024)}K ctx + ${safetyBufferGb.toFixed(1)} GB buffer).`,
    };
  }

  // Try smaller contexts if tight
  if (headroomGb < 1) {
    // Check if 8K ctx fits
    const kv8k = arch ? estimateKvCacheGb(arch, 8192) : 1;
    if (availableGb - kv8k - safetyBufferGb >= 0) {
      return { ...base, kvCacheGb: kv8k, action: "cap_8k", contextWindow: 8192, warning: `Low headroom (${headroomGb.toFixed(1)} GB): context capped at 8K.` };
    }
    return { ...base, action: "refuse", warning: `Insufficient memory even for 8K context.` };
  }

  if (headroomGb < 2) {
    const kv16k = arch ? estimateKvCacheGb(arch, 16384) : 2;
    if (availableGb - kv16k - safetyBufferGb >= 0) {
      return { ...base, kvCacheGb: kv16k, action: "cap_16k", contextWindow: 16384, warning: `Limited headroom (${headroomGb.toFixed(1)} GB): context capped at 16K.` };
    }
  }

  return { ...base, action: "use_configured", contextWindow: configuredContext };
}
