import { type SystemInfo } from "../detection/system.js";
import { getHardwareProfile, type HardwareProfile } from "./hardware.js";
import { MODEL_REGISTRY } from "./models.js";

export interface Recommendation {
  supported: boolean;
  profile: HardwareProfile | null;
  suggestedModelId: string;
  warnings: string[];
}

export function buildRecommendation(system: SystemInfo): Recommendation {
  const warnings: string[] = [];
  const profile = getHardwareProfile(system.totalMemoryGb);

  if (!profile) {
    return {
      supported: false,
      profile: null,
      suggestedModelId: "ornith",
      warnings: [
        `Total memory ${system.totalMemoryGb} GB is below the 16 GB minimum.`,
      ],
    };
  }

  if (system.platform !== "darwin") {
    warnings.push("Non-macOS platform: best-effort support only.");
  }

  if (system.arch !== "arm64") {
    warnings.push("Non-Apple-Silicon: performance may be lower.");
  }

  const ornith = MODEL_REGISTRY["ornith"];
  if (system.freeDiskGb < ornith.approximateSizeGb + 10) {
    warnings.push(
      `Low disk space (${system.freeDiskGb} GB). ${ornith.approximateSizeGb + 10} GB recommended for model download.`
    );
  }

  return {
    supported: true,
    profile,
    suggestedModelId: "ornith",
    warnings,
  };
}
