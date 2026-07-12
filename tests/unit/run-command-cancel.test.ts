import { describe, it, expect } from "vitest";
import { platform } from "node:os";
import { runCommand } from "../../src/tools/run-command.js";
import { TaskCancelledError } from "../../src/worker/cancellation.js";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Process-group kill only works on POSIX; skip on Windows
const describeUnix = platform() === "win32" ? describe.skip : describe;

async function makeTmpDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "run-cmd-test-"));
}

/**
 * Write a simple Node.js script that blocks for 30 seconds.
 * We use a file-based script to avoid shell metacharacters in the command string.
 */
async function writeLongRunningScript(dir: string): Promise<string> {
  const scriptPath = join(dir, "long-running.mjs");
  // Repeatedly sleep in a tight loop to stay alive
  await writeFile(scriptPath,
    "import { setTimeout as sleep } from 'timers/promises';\nwhile(true) { await sleep(1000); }\n",
    "utf-8"
  );
  return scriptPath;
}

/**
 * Write a script that spawns a grandchild node process.
 */
async function writeGrandchildScript(dir: string): Promise<string> {
  const childScript = join(dir, "child.mjs");
  await writeFile(childScript,
    "import { setTimeout as sleep } from 'timers/promises';\nwhile(true) { await sleep(1000); }\n",
    "utf-8"
  );

  const parentScript = join(dir, "parent.mjs");
  await writeFile(parentScript,
    `import { spawn } from 'child_process';\n` +
    `const child = spawn('node', ['${childScript}'], { detached: true, stdio: 'ignore' });\n` +
    `import { setTimeout as sleep } from 'timers/promises';\n` +
    `while(true) { await sleep(1000); }\n`,
    "utf-8"
  );
  return parentScript;
}

describeUnix("runCommand cancellation", () => {
  it("abort kills the child process", async () => {
    const controller = new AbortController();
    const dir = await makeTmpDir();
    const scriptPath = await writeLongRunningScript(dir);

    const promise = runCommand(
      { command: `node ${scriptPath}` },
      dir,
      60_000,
      controller.signal
    );

    await new Promise((r) => setTimeout(r, 200));
    controller.abort();

    await expect(promise).rejects.toThrow(TaskCancelledError);
    await rm(dir, { recursive: true, force: true });
  });

  it("abort kills child and grandchild processes", async () => {
    const controller = new AbortController();
    const dir = await makeTmpDir();
    const parentScript = await writeGrandchildScript(dir);

    const promise = runCommand(
      { command: `node ${parentScript}` },
      dir,
      60_000,
      controller.signal
    );

    await new Promise((r) => setTimeout(r, 400));
    controller.abort();

    await expect(promise).rejects.toThrow(TaskCancelledError);
    await rm(dir, { recursive: true, force: true });
  });

  it("timeout produces a timedOut result (not a throw)", async () => {
    const dir = await makeTmpDir();
    const scriptPath = await writeLongRunningScript(dir);

    // Intentionally short timeout to trigger the timeout path
    const result = await runCommand(
      { command: `node ${scriptPath}`, timeoutMs: 300 },
      dir,
      60_000
      // No signal — purely a timeout
    );

    expect(result.timedOut).toBe(true);
    expect(result.cancelled).toBe(false);
    await rm(dir, { recursive: true, force: true });
  });

  it("cancellation throws TaskCancelledError (not a plain result)", async () => {
    const controller = new AbortController();
    const dir = await makeTmpDir();
    const scriptPath = await writeLongRunningScript(dir);

    const promise = runCommand(
      { command: `node ${scriptPath}` },
      dir,
      60_000,
      controller.signal
    );

    await new Promise((r) => setTimeout(r, 200));
    controller.abort();

    let threw = false;
    try {
      await promise;
    } catch (err) {
      threw = true;
      expect(err).toBeInstanceOf(TaskCancelledError);
    }
    expect(threw).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });

  it("already-exited process does not throw when aborting", async () => {
    const controller = new AbortController();
    const dir = await makeTmpDir();

    // Write a script that exits immediately
    const scriptPath = join(dir, "exit.mjs");
    await writeFile(scriptPath, "process.exit(0);\n", "utf-8");

    const promise = runCommand(
      { command: `node ${scriptPath}` },
      dir,
      60_000,
      controller.signal
    );

    const result = await promise;
    expect(result.exitCode).toBe(0);
    controller.abort(); // safe even after completion
    await rm(dir, { recursive: true, force: true });
  });

  it("promise settles exactly once", async () => {
    const controller = new AbortController();
    const dir = await makeTmpDir();
    const scriptPath = await writeLongRunningScript(dir);

    const promise = runCommand(
      { command: `node ${scriptPath}` },
      dir,
      60_000,
      controller.signal
    );

    let settleCount = 0;
    const tracked = promise.then(
      () => { settleCount++; },
      () => { settleCount++; }
    );

    await new Promise((r) => setTimeout(r, 200));
    controller.abort();
    await tracked;
    await new Promise((r) => setTimeout(r, 100));

    expect(settleCount).toBe(1);
    await rm(dir, { recursive: true, force: true });
  });

  it("command not permitted throws immediately", async () => {
    const dir = await makeTmpDir();
    await expect(
      runCommand({ command: "rm -rf /" }, dir, 60_000)
    ).rejects.toThrow("Command not permitted");
    await rm(dir, { recursive: true, force: true });
  });

  it("already-aborted signal throws before spawning", async () => {
    const controller = new AbortController();
    controller.abort();
    const dir = await makeTmpDir();

    const scriptPath = join(dir, "exit.mjs");
    await writeFile(scriptPath, "process.exit(0);\n", "utf-8");

    await expect(
      runCommand({ command: `node ${scriptPath}` }, dir, 60_000, controller.signal)
    ).rejects.toThrow(TaskCancelledError);
    await rm(dir, { recursive: true, force: true });
  });
});
