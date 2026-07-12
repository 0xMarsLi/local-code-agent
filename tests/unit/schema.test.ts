import { describe, it, expect } from "vitest";
import { DelegateImplementationInputSchema } from "../../src/worker/session.js";

describe("DelegateImplementationInputSchema", () => {
  const validBase = {
    objective: "Add a validation function for email addresses",
    acceptanceCriteria: ["Function returns true for valid emails"],
    allowedPaths: ["src/validators/**"],
  };

  it("accepts valid input", () => {
    const result = DelegateImplementationInputSchema.safeParse(validBase);
    expect(result.success).toBe(true);
  });

  it("requires allowedPaths with at least one entry", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      allowedPaths: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects missing allowedPaths", () => {
    const { allowedPaths: _, ...withoutPaths } = validBase;
    const result = DelegateImplementationInputSchema.safeParse(withoutPaths);
    expect(result.success).toBe(false);
  });

  it("rejects empty path strings in allowedPaths", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      allowedPaths: [""],
    });
    expect(result.success).toBe(false);
  });

  it("rejects objective shorter than 10 chars", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      objective: "short",
    });
    expect(result.success).toBe(false);
  });

  it("rejects empty acceptanceCriteria", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      acceptanceCriteria: [],
    });
    expect(result.success).toBe(false);
  });

  it("accepts optional fields", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      verificationCommands: ["npm test"],
      implementationGuidance: ["Follow existing patterns"],
      forbiddenPaths: ["src/auth/**"],
      maxIterations: 5,
      workingDirectory: "/tmp/myrepo",
    });
    expect(result.success).toBe(true);
  });

  it("rejects maxIterations out of range", () => {
    const result = DelegateImplementationInputSchema.safeParse({
      ...validBase,
      maxIterations: 100,
    });
    expect(result.success).toBe(false);
  });
});
