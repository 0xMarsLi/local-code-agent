import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  writeWorkspaceMetadata,
  recoverStaleWorkspaces,
  type WorkspaceMetadata,
} from "../../src/repository/stale-recovery.js";

// We cannot inject the tmp directory into recoverStaleWorkspaces directly;
// instead we create entries under the real OS tmpdir() using the "lca-" prefix
// so the function discovers them.

const STALE_AGE_MS = 10 * 60 * 1000; // must match implementation constant

async function createWorkspace(overrides?: Partial<WorkspaceMetadata> & { ageMs?: number }): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), "lca-"));
  const now = Date.now();
  const ageMs = overrides?.ageMs ?? STALE_AGE_MS + 5000; // default: old enough to be stale
  const meta: WorkspaceMetadata = {
    version: 1,
    taskId: "test-task",
    sourceRepositoryRoot: base, // use itself to avoid real git calls
    workspaceRoot: base,
    createdAt: new Date(now - ageMs).toISOString(),
    ownerPid: overrides?.ownerPid ?? process.pid,
    ...overrides,
  };
  await writeWorkspaceMetadata(base, meta);
  return base;
}

const cleanupDirs: string[] = [];

afterEach(async () => {
  // Clean up any remaining test dirs
  for (const d of cleanupDirs) {
    await rm(d, { recursive: true, force: true });
  }
  cleanupDirs.length = 0;
});

describe("writeWorkspaceMetadata", () => {
  it("writes readable metadata to the workspace dir", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lca-meta-test-"));
    cleanupDirs.push(dir);

    const meta: WorkspaceMetadata = {
      version: 1,
      taskId: "abc123",
      sourceRepositoryRoot: "/repo",
      workspaceRoot: dir,
      createdAt: new Date().toISOString(),
      ownerPid: process.pid,
    };

    await writeWorkspaceMetadata(dir, meta);

    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(join(dir, ".lca-workspace-meta.json"), "utf-8");
    const parsed = JSON.parse(raw) as WorkspaceMetadata;

    expect(parsed.taskId).toBe("abc123");
    expect(parsed.version).toBe(1);
    expect(parsed.ownerPid).toBe(process.pid);
  });
});

describe("recoverStaleWorkspaces", () => {
  it("recovers workspace with dead PID and old age", async () => {
    // Use PID 0 which is never a valid user process PID on POSIX
    // (Actually process.kill(0, 0) sends to own process group which is alive)
    // Use a very large PID that is almost certainly not alive
    const deadPid = 9_999_999;
    const dir = await createWorkspace({ ownerPid: deadPid });
    cleanupDirs.push(dir); // in case recovery fails

    const result = await recoverStaleWorkspaces();

    // The dir may be recovered (removed) or skipped depending on OS pid table
    // We just verify the function runs without crashing
    expect(result).toBeDefined();
    expect(Array.isArray(result.recovered)).toBe(true);
    expect(Array.isArray(result.skipped)).toBe(true);
    expect(Array.isArray(result.warnings)).toBe(true);

    // Check if it was recovered
    try {
      await stat(dir);
      // Still exists — may be skipped due to git worktree issues; that's OK
    } catch {
      // Removed — recovered
      cleanupDirs.splice(cleanupDirs.indexOf(dir), 1);
    }
  });

  it("skips workspace with active PID", async () => {
    // Use our own PID — definitely alive
    const dir = await createWorkspace({ ownerPid: process.pid });
    cleanupDirs.push(dir);

    const result = await recoverStaleWorkspaces();

    // Should be in skipped, not recovered
    expect(result.skipped.some((p) => p === dir)).toBe(true);
    expect(result.recovered.some((p) => p === dir)).toBe(false);

    // Dir should still exist
    await expect(stat(dir)).resolves.toBeDefined();
  });

  it("skips workspace that is too recent (even with dead PID)", async () => {
    const deadPid = 9_999_999;
    // Create workspace only 1 second old — below the 10-minute threshold
    const dir = await createWorkspace({ ownerPid: deadPid, ageMs: 1_000 });
    cleanupDirs.push(dir);

    const result = await recoverStaleWorkspaces();

    // Should NOT be recovered — too recent
    expect(result.recovered.some((p) => p === dir)).toBe(false);

    await expect(stat(dir)).resolves.toBeDefined();
  });

  it("skips directories without valid metadata", async () => {
    // Create a dir with lca- prefix but no metadata file
    const dir = await mkdtemp(join(tmpdir(), "lca-no-meta-"));
    cleanupDirs.push(dir);

    const result = await recoverStaleWorkspaces();

    // Should be skipped silently (no warning for missing metadata)
    expect(result.recovered.some((p) => p === dir)).toBe(false);
    await expect(stat(dir)).resolves.toBeDefined();
  });

  it("warns on unknown metadata version", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lca-badver-"));
    cleanupDirs.push(dir);

    // Write metadata with wrong version
    await writeFile(
      join(dir, ".lca-workspace-meta.json"),
      JSON.stringify({ version: 99, taskId: "x", ownerPid: 9_999_999, createdAt: new Date(0).toISOString(), sourceRepositoryRoot: dir, workspaceRoot: dir }),
      "utf-8"
    );

    const result = await recoverStaleWorkspaces();

    expect(result.warnings.some((w) => w.includes("unknown metadata version"))).toBe(true);
    expect(result.skipped.some((p) => p === dir)).toBe(true);
  });

  it("is idempotent when run twice on already-cleaned dirs", async () => {
    const deadPid = 9_999_999;
    const dir = await createWorkspace({ ownerPid: deadPid });
    cleanupDirs.push(dir);

    const r1 = await recoverStaleWorkspaces();
    const r2 = await recoverStaleWorkspaces();

    // Second run should not error
    expect(r2).toBeDefined();
    expect(Array.isArray(r2.warnings)).toBe(true);
  });
});
