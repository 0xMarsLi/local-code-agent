import { describe, it, expect } from "vitest";
import { validateCommand, parseCommandString } from "../../src/security/command-policy.js";

describe("validateCommand", () => {
  it("allows npm test", () => {
    expect(validateCommand(["npm", "test"])).toMatchObject({ allowed: true });
  });

  it("allows npm run build", () => {
    expect(validateCommand(["npm", "run", "build"])).toMatchObject({ allowed: true });
  });

  it("denies npm publish", () => {
    expect(validateCommand(["npm", "publish"])).toMatchObject({ allowed: false });
  });

  it("allows pnpm test", () => {
    expect(validateCommand(["pnpm", "test"])).toMatchObject({ allowed: true });
  });

  it("allows vitest", () => {
    expect(validateCommand(["vitest"])).toMatchObject({ allowed: true });
  });

  it("allows tsc", () => {
    expect(validateCommand(["tsc", "--noEmit"])).toMatchObject({ allowed: true });
  });

  it("denies git reset --hard", () => {
    expect(validateCommand(["git", "reset", "--hard"])).toMatchObject({ allowed: false });
  });

  it("denies git commit", () => {
    expect(validateCommand(["git", "commit", "-m", "msg"])).toMatchObject({ allowed: false });
  });

  it("allows git status", () => {
    expect(validateCommand(["git", "status"])).toMatchObject({ allowed: true });
  });

  it("allows git diff", () => {
    expect(validateCommand(["git", "diff"])).toMatchObject({ allowed: true });
  });

  it("denies sudo", () => {
    expect(validateCommand(["sudo", "npm", "install"])).toMatchObject({ allowed: false });
  });

  it("denies curl", () => {
    expect(validateCommand(["curl", "https://example.com"])).toMatchObject({ allowed: false });
  });

  it("denies shell pipes", () => {
    expect(validateCommand(["npm", "test", "|", "grep", "pass"])).toMatchObject({ allowed: false });
  });

  it("allows python -m pytest", () => {
    expect(validateCommand(["python", "-m", "pytest"])).toMatchObject({ allowed: true });
  });

  it("denies python -c exec", () => {
    expect(validateCommand(["python", "-c", "import os; os.system('rm -rf /')"])).toMatchObject({
      allowed: false,
    });
  });

  it("allows cargo test", () => {
    expect(validateCommand(["cargo", "test"])).toMatchObject({ allowed: true });
  });

  it("denies arbitrary executable", () => {
    expect(validateCommand(["myapp", "--destroy"])).toMatchObject({ allowed: false });
  });
});

describe("parseCommandString", () => {
  it("splits on whitespace", () => {
    expect(parseCommandString("npm test --coverage")).toEqual(["npm", "test", "--coverage"]);
  });

  it("handles extra whitespace", () => {
    expect(parseCommandString("  tsc  --noEmit  ")).toEqual(["tsc", "--noEmit"]);
  });

  it("returns empty array for empty input", () => {
    expect(parseCommandString("")).toEqual([]);
  });

  it("returns empty array for whitespace-only input", () => {
    expect(parseCommandString("   ")).toEqual([]);
  });
});
