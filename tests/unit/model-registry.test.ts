import { describe, expect, it } from "vitest";
import { getRecommendedModelId, MODEL_REGISTRY } from "../../src/profiles/models.js";

describe("model registry", () => {
  it("every entry is complete and consistent", () => {
    for (const [id, m] of Object.entries(MODEL_REGISTRY)) {
      expect(m.id).toBe(id);
      expect(m.vendor).toBeTruthy();
      expect(m.supportsTools).toBe(true);
      expect(m.minMemoryGb).toBeGreaterThan(m.approximateSizeGb);
      expect(m.defaultTemperature).toBeGreaterThanOrEqual(0);
      if (!m.sweScore) expect(m.benchmarkNote).toBeTruthy(); // say where the number is, or why there is none
    }
  });
  it("recommends by memory tier", () => {
    expect(getRecommendedModelId(16)).toBe("ornith-1.5-9b");
    expect(getRecommendedModelId(24)).toBe("ornith-1.5-9b");
    expect(getRecommendedModelId(32)).toBe("ornith-35b");
  });
});
