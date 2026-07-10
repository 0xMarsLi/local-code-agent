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
    if (totalMemoryGb >= profile.memoryGb) {
      best = profile;
    }
  }
  return best;
}

export interface MemoryGuardResult {
  action: "refuse" | "cap_8k" | "cap_16k" | "use_configured";
  contextWindow?: number;
  warning?: string;
}

export function evaluateMemoryGuard(availableMemoryGb: number, configuredContext: number): MemoryGuardResult {
  if (availableMemoryGb < 5) {
    return { action: "refuse", warning: "Less than 5 GB available memory — task refused." };
  }
  if (availableMemoryGb < 8) {
    return { action: "cap_8k", contextWindow: 8192, warning: "Low memory: context capped at 8K." };
  }
  if (availableMemoryGb < 12) {
    return { action: "cap_16k", contextWindow: 16384, warning: "Limited memory: context capped at 16K." };
  }
  return { action: "use_configured", contextWindow: configuredContext };
}
