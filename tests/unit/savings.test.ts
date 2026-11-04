import { describe, expect, it } from "vitest";
import { computeSavings, formatTokens } from "../../src/observability/savings.js";

describe("savings estimate", () => {
  it("saved = what the worker consumed minus what the cloud agent receives", () => {
    const result = JSON.stringify({ status: "completed", diff: "x".repeat(300) });
    const s = computeSavings(10_000, result);
    expect(s.returnedTokens).toBeGreaterThan(90);
    expect(s.savedTokens).toBe(10_000 - s.returnedTokens);
    expect(s.savedPct).toBe(Math.round((s.savedTokens / 10_000) * 100));
  });
  it("never reports negative savings", () => {
    expect(computeSavings(10, "y".repeat(3000)).savedTokens).toBe(0);
  });
  it("formats token counts", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(2_400)).toBe("2.4K");
    expect(formatTokens(23_938)).toBe("24K");
    expect(formatTokens(1_250_000)).toBe("1.3M");
  });
  it("shows near-million values in millions", () => {
    expect(formatTokens(999_999)).toBe("1.0M");
    expect(formatTokens(999_500)).toBe("1.0M");
  });
});
