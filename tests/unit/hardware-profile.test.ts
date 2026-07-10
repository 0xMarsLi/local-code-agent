import { describe, it, expect } from "vitest";
import { getHardwareProfile, evaluateMemoryGuard } from "../../src/profiles/hardware.js";

describe("getHardwareProfile", () => {
  it("returns null for under 16 GB", () => {
    expect(getHardwareProfile(8)).toBeNull();
    expect(getHardwareProfile(15)).toBeNull();
  });

  it("returns limited profile for 16 GB", () => {
    const p = getHardwareProfile(16);
    expect(p?.status).toBe("limited");
    expect(p?.contextWindow).toBe(16384);
  });

  it("returns recommended profile for 24 GB", () => {
    const p = getHardwareProfile(24);
    expect(p?.status).toBe("recommended");
    expect(p?.contextWindow).toBe(32768);
  });

  it("returns high profile for 32 GB", () => {
    const p = getHardwareProfile(32);
    expect(p?.status).toBe("high");
  });

  it("returns large profile for 48 GB", () => {
    const p = getHardwareProfile(48);
    expect(p?.status).toBe("large");
  });
});

describe("evaluateMemoryGuard", () => {
  it("refuses under 5 GB", () => {
    expect(evaluateMemoryGuard(4, 32768).action).toBe("refuse");
  });

  it("caps at 8K for 5-8 GB", () => {
    expect(evaluateMemoryGuard(6, 32768)).toMatchObject({ action: "cap_8k", contextWindow: 8192 });
  });

  it("caps at 16K for 8-12 GB", () => {
    expect(evaluateMemoryGuard(10, 32768)).toMatchObject({ action: "cap_16k", contextWindow: 16384 });
  });

  it("uses configured above 12 GB", () => {
    expect(evaluateMemoryGuard(16, 32768)).toMatchObject({ action: "use_configured", contextWindow: 32768 });
  });
});
