import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts", "tests/e2e/**/*.test.ts"],
    environment: "node",
    // Integration tests spawn real git worktrees, npm and sandbox-exec. Alone they take
    // 1–3 s, but with the whole suite running in parallel they can pass the 5 s default.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
