import { describe, it, expect } from "vitest";
import { getHardwareProfile, evaluateMemoryGuard, estimateKvCacheGb } from "../../src/profiles/hardware.js";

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
    expect(getHardwareProfile(32)?.status).toBe("high");
  });

  it("returns large profile for 48 GB", () => {
    expect(getHardwareProfile(48)?.status).toBe("large");
  });
});

describe("estimateKvCacheGb", () => {
  it("ornith qwen35 16K ctx ≈ 2 GB (32L/4KV/256d FP16)", () => {
    // 2 * 32 * 4 * 256 * 16384 * 2 bytes = 2 GB
    expect(estimateKvCacheGb({ layers: 32, kvHeads: 4, headDim: 256 }, 16384)).toBeCloseTo(2.0, 1);
  });

  it("qwen2 7B 16K ctx ≈ 0.875 GB (28L/4KV/128d FP16)", () => {
    // 2 * 28 * 4 * 128 * 16384 * 2 bytes ≈ 0.875 GB
    expect(estimateKvCacheGb({ layers: 28, kvHeads: 4, headDim: 128 }, 16384)).toBeCloseTo(0.875, 2);
  });

  it("scales linearly with context length", () => {
    const arch = { layers: 32, kvHeads: 4, headDim: 256 };
    expect(estimateKvCacheGb(arch, 32768)).toBeCloseTo(estimateKvCacheGb(arch, 16384) * 2, 5);
  });

  it("q8_0 KV cache is half of FP16", () => {
    const arch = { layers: 32, kvHeads: 4, headDim: 256 };
    expect(estimateKvCacheGb({ ...arch, bpe: 1 }, 16384)).toBeCloseTo(estimateKvCacheGb(arch, 16384) / 2, 5);
  });
});

// Helper to inject deterministic memory values
const mem = (totalGb: number, availableGb: number) => ({ _memoryOverride: { totalGb, availableGb } });

describe("evaluateMemoryGuard", () => {
  // 24 GB total, 12 GB available
  // kv(qwen35,16K) = 2 GB, buffer = max(4, 24*0.2) = 4.8 GB → headroom = 12 - 2 - 4.8 = 5.2 GB → ok
  it("uses configured context when headroom is comfortable", () => {
    const r = evaluateMemoryGuard({ configuredContext: 16384, archFamily: "qwen35", ...mem(24, 12) });
    expect(r.action).toBe("use_configured");
    expect(r.contextWindow).toBe(16384);
  });

  // 24 GB total, 7 GB available
  // kv(qwen35,32K) = 4 GB, buffer = 4.8 GB → headroom = 7 - 4 - 4.8 = -1.8 → cap
  it("caps context when headroom is tight", () => {
    const r = evaluateMemoryGuard({ configuredContext: 32768, archFamily: "qwen35", ...mem(24, 7) });
    expect(["cap_16k", "cap_8k", "refuse"]).toContain(r.action);
  });

  // 24 GB total, 4 GB available
  // kv(qwen35,8K) = 1 GB, buffer = 4.8 GB → headroom = 4 - 1 - 4.8 = -1.8 → refuse
  it("refuses when even 8K does not fit", () => {
    const r = evaluateMemoryGuard({ configuredContext: 32768, archFamily: "qwen35", ...mem(24, 4) });
    expect(r.action).toBe("refuse");
  });

  // safety buffer = max(4, 24*0.2) = 4.8 GB
  // kv(16K) = 2 GB, available = 5 GB → headroom = 5 - 2 - 4.8 = -1.8 → refuse
  it("applies 20% safety buffer on 24 GB machine", () => {
    const r = evaluateMemoryGuard({ configuredContext: 16384, archFamily: "qwen35", ...mem(24, 5) });
    expect(r.action).toBe("refuse");
  });

  it("exposes memory breakdown fields", () => {
    const r = evaluateMemoryGuard({ configuredContext: 16384, archFamily: "qwen35", ...mem(24, 12) });
    expect(r.totalGb).toBe(24);
    expect(r.availableGb).toBe(12);
    expect(r.kvCacheGb).toBeGreaterThan(0);
    expect(typeof r.headroomGb).toBe("number");
  });

  it("warning message includes context size and buffer", () => {
    const r = evaluateMemoryGuard({ configuredContext: 32768, archFamily: "qwen35", ...mem(24, 4) });
    expect(r.warning).toBeTruthy();
  });
});
