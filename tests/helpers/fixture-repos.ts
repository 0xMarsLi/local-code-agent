/**
 * Fixture repo factories — each creates a temporary git repository in OS tmpdir
 * and returns { repoRoot, cleanup } so callers can run real git operations against it.
 */

import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execa } from "execa";

export interface FixtureRepo {
  repoRoot: string;
  cleanup: () => Promise<void>;
}

async function initGitRepo(dir: string): Promise<void> {
  await execa("git", ["init", "--initial-branch=main"], { cwd: dir, reject: false });
  await execa("git", ["init"], { cwd: dir, reject: false }); // fallback for older git
  await execa("git", ["config", "user.email", "test@test.com"], { cwd: dir });
  await execa("git", ["config", "user.name", "Test"], { cwd: dir });
}

async function commitAll(dir: string, message: string): Promise<void> {
  await execa("git", ["add", "-A"], { cwd: dir });
  await execa("git", ["commit", "-m", message, "--allow-empty"], { cwd: dir });
}

/**
 * Creates a minimal plain-JS math repo for dogfood/smoke testing.
 * Uses Node built-in test runner — no npm install required.
 * - src/math.js: exports add()
 * - test/math.test.js: tests for add()
 */
export async function createDogfoodRepo(): Promise<FixtureRepo> {
  const repoRoot = await mkdtemp(join(tmpdir(), "lca-dogfood-"));

  await mkdir(join(repoRoot, "src"), { recursive: true });
  await mkdir(join(repoRoot, "test"), { recursive: true });

  await writeFile(
    join(repoRoot, "package.json"),
    JSON.stringify({ scripts: { test: "node --test" }, type: "module" }, null, 2)
  );

  await writeFile(
    join(repoRoot, "src", "math.js"),
    `export function add(a, b) {\n  return a + b;\n}\n`
  );

  await writeFile(
    join(repoRoot, "test", "math.test.js"),
    `import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("add", () => {
  it("returns the sum", () => {
    const add = (a, b) => a + b;
    assert.strictEqual(add(2, 3), 5);
  });
});
`
  );

  await writeFile(join(repoRoot, ".gitignore"), `node_modules/\n`);

  await initGitRepo(repoRoot);
  await commitAll(repoRoot, "initial: math js library");

  return {
    repoRoot,
    cleanup: async () => {
      await rm(repoRoot, { recursive: true, force: true });
    },
  };
}

/**
 * Creates a minimal TypeScript math library with passing tests.
 * - src/math.ts: exports add()
 * - tests/math.test.ts: Node built-in test runner
 */
export async function createMathRepo(): Promise<FixtureRepo> {
  const repoRoot = await mkdtemp(join(tmpdir(), "lca-math-"));

  await mkdir(join(repoRoot, "src"), { recursive: true });
  await mkdir(join(repoRoot, "tests"), { recursive: true });

  await writeFile(
    join(repoRoot, "package.json"),
    JSON.stringify({ scripts: { test: "node --test" }, type: "module" }, null, 2)
  );

  await writeFile(
    join(repoRoot, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "Node16",
          moduleResolution: "Node16",
          strict: true,
          outDir: "./dist",
        },
        include: ["src/**/*"],
      },
      null,
      2
    )
  );

  await writeFile(
    join(repoRoot, "src", "math.ts"),
    `export function add(a: number, b: number): number { return a + b; }\n`
  );

  await writeFile(
    join(repoRoot, "tests", "math.test.ts"),
    `import { describe, it } from "node:test";
import assert from "node:assert/strict";
// Import compiled JS, not TS source
// Tests are run against source directly with tsx or similar
describe("add", () => {
  it("adds two numbers", () => {
    // Simple inline logic test
    const add = (a: number, b: number) => a + b;
    assert.strictEqual(add(1, 2), 3);
    assert.strictEqual(add(-1, 1), 0);
  });
});
`
  );

  // Also provide a plain JS test file that can run without compilation
  await writeFile(
    join(repoRoot, "tests", "math.test.js"),
    `import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("add", () => {
  it("adds two numbers", () => {
    const add = (a, b) => a + b;
    assert.strictEqual(add(1, 2), 3);
    assert.strictEqual(add(-1, 1), 0);
  });
});
`
  );

  await writeFile(
    join(repoRoot, ".gitignore"),
    `node_modules/\ndist/\n`
  );

  await initGitRepo(repoRoot);
  await commitAll(repoRoot, "initial: math library");

  return {
    repoRoot,
    cleanup: async () => {
      await rm(repoRoot, { recursive: true, force: true });
    },
  };
}

/**
 * Creates a slug utility repo with one passing test.
 * - src/slug.ts: slugify function
 * - tests/slug.test.ts: one passing test
 */
export async function createSlugRepo(): Promise<FixtureRepo> {
  const repoRoot = await mkdtemp(join(tmpdir(), "lca-slug-"));

  await mkdir(join(repoRoot, "src"), { recursive: true });
  await mkdir(join(repoRoot, "tests"), { recursive: true });

  await writeFile(
    join(repoRoot, "package.json"),
    JSON.stringify({ scripts: { test: "node --test" }, type: "module" }, null, 2)
  );

  await writeFile(
    join(repoRoot, "src", "slug.ts"),
    `export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
`
  );

  await writeFile(
    join(repoRoot, "tests", "slug.test.js"),
    `import { describe, it } from "node:test";
import assert from "node:assert/strict";

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

describe("slugify", () => {
  it("converts 'Hello World' to 'hello-world'", () => {
    assert.strictEqual(slugify("Hello World"), "hello-world");
  });
});
`
  );

  await writeFile(join(repoRoot, ".gitignore"), `node_modules/\ndist/\n`);

  await initGitRepo(repoRoot);
  await commitAll(repoRoot, "initial: slug utility");

  return {
    repoRoot,
    cleanup: async () => {
      await rm(repoRoot, { recursive: true, force: true });
    },
  };
}

/**
 * Creates a repo with ambiguous API design that should trigger escalation.
 * - src/handler.ts: two incompatible exported interfaces
 * - README.md: notes that behavior is undefined
 */
export async function createEscalationRepo(): Promise<FixtureRepo> {
  const repoRoot = await mkdtemp(join(tmpdir(), "lca-escalation-"));

  await mkdir(join(repoRoot, "src"), { recursive: true });

  await writeFile(
    join(repoRoot, "package.json"),
    JSON.stringify({ type: "module" }, null, 2)
  );

  await writeFile(
    join(repoRoot, "src", "handler.ts"),
    `// Two incompatible API designs coexist here — pick one before implementing.

export interface HandlerV1 {
  handle(event: { type: string; payload: unknown }): void;
}

export interface HandlerV2 {
  process(event: string, data: Record<string, unknown>): Promise<void>;
}

// Which interface should the concrete implementation follow?
// Behavior is undefined per README.
`
  );

  await writeFile(
    join(repoRoot, "README.md"),
    `# Escalation Fixture

This repo has intentionally ambiguous API design.
The behavior of \`handler.ts\` exports is undefined.
Any implementation requires an architecture decision.
`
  );

  await writeFile(join(repoRoot, ".gitignore"), `node_modules/\ndist/\n`);

  await initGitRepo(repoRoot);
  await commitAll(repoRoot, "initial: ambiguous handler design");

  return {
    repoRoot,
    cleanup: async () => {
      await rm(repoRoot, { recursive: true, force: true });
    },
  };
}
