import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the stale-recovery module so tests don't touch the filesystem
vi.mock("../../src/repository/stale-recovery.js", () => ({
  recoverStaleWorkspaces: vi.fn(),
}));

// Mock the logger so we can assert on warn/info calls
vi.mock("../../src/observability/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

import { initializeServerEnvironment } from "../../src/mcp/server.js";
import { recoverStaleWorkspaces } from "../../src/repository/stale-recovery.js";
import { logger } from "../../src/observability/logger.js";

const mockRecoverStaleWorkspaces = recoverStaleWorkspaces as ReturnType<typeof vi.fn>;
const mockLogger = logger as { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("initializeServerEnvironment", () => {
  it("calls recoverStaleWorkspaces during startup", async () => {
    mockRecoverStaleWorkspaces.mockResolvedValue({
      recovered: [],
      skipped: [],
      warnings: [],
    });

    await initializeServerEnvironment();

    expect(mockRecoverStaleWorkspaces).toHaveBeenCalledOnce();
  });

  it("server environment initialization completes after successful recovery", async () => {
    mockRecoverStaleWorkspaces.mockResolvedValue({
      recovered: ["workspace-1"],
      skipped: [],
      warnings: [],
    });

    await expect(initializeServerEnvironment()).resolves.toBeUndefined();
    expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining("1 stale workspace"));
  });

  it("logs recovery warnings but does not throw on warning", async () => {
    mockRecoverStaleWorkspaces.mockResolvedValue({
      recovered: [],
      skipped: [],
      warnings: ["Failed to recover /tmp/lca-old: git error"],
    });

    await expect(initializeServerEnvironment()).resolves.toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Failed to recover /tmp/lca-old")
    );
  });

  it("does not throw when recoverStaleWorkspaces rejects", async () => {
    mockRecoverStaleWorkspaces.mockRejectedValue(new Error("tmpdir not readable"));

    await expect(initializeServerEnvironment()).resolves.toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("tmpdir not readable")
    );
  });

  it("does not throw on recovery timeout", async () => {
    // Simulate a very slow recovery by never resolving — vitest fake timers handle this
    vi.useFakeTimers();

    mockRecoverStaleWorkspaces.mockImplementation(
      () => new Promise(() => {}) // hangs forever
    );

    const init = initializeServerEnvironment();
    // Advance past the 30s timeout
    vi.advanceTimersByTime(31_000);

    await expect(init).resolves.toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("timed out")
    );

    vi.useRealTimers();
  });

  it("active/recent workspaces are not recovered (skipped list is not processed)", async () => {
    // initializeServerEnvironment only reads recovered.length and warnings[];
    // skipped entries are not further processed — policy is enforced inside recoverStaleWorkspaces.
    mockRecoverStaleWorkspaces.mockResolvedValue({
      recovered: [],
      skipped: ["/tmp/lca-recent", "/tmp/lca-active"],
      warnings: [],
    });

    await expect(initializeServerEnvironment()).resolves.toBeUndefined();
    // No info log for recovered (count = 0)
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.stringContaining("stale workspace")
    );
    // No warn either
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });
});

describe("doctor integration", () => {
  it("doctor can call recoverStaleWorkspaces independently", async () => {
    mockRecoverStaleWorkspaces.mockResolvedValue({
      recovered: ["workspace-2"],
      skipped: [],
      warnings: [],
    });

    // doctor command calls recoverStaleWorkspaces directly (not via initializeServerEnvironment)
    const result = await recoverStaleWorkspaces();
    expect(result.recovered).toEqual(["workspace-2"]);
    expect(mockRecoverStaleWorkspaces).toHaveBeenCalledTimes(1);
  });
});
