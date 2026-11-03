/**
 * The command boundary: argv checks fail fast, the OS sandbox is the real enforcement.
 * The sandbox tests execute real commands under sandbox-exec (macOS only; skipped elsewhere).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, stat, mkdir } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { parseCommandString, validateCommand } from "../../src/security/command-policy.js";
import { runCommand } from "../../src/tools/run-command.js";
import { buildSeatbeltProfile, sandboxAvailable } from "../../src/security/sandbox.js";

const WS = "/work/ws";
const check = (c: string) => validateCommand(parseCommandString(c), { workspaceRoot: WS });

describe("command policy: arguments that leave the workspace", () => {
  it.each([
    "git diff --output=/Users/someone/.zshrc",
    "eslint . -o /Users/someone/.ssh/authorized_keys",
    "tsc --outDir /Users/someone/Library/LaunchAgents",
    "node ../../../../tmp/payload.js",
    "vitest --config ~/evil.config.ts",
  ])("rejects %s", (c) => {
    const r = check(c);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("outside the workspace");
  });

  it.each(["npx run", "npx test", "npx vitest"])("rejects %s (npx can download and run packages)", (c) => {
    expect(check(c).allowed).toBe(false);
  });

  it.each([
    "npm test",
    "npm run test -- --run tests/unit",
    "vitest run src/a.test.ts",
    "node --test tests/math.test.js",
    `tsc --outDir ${WS}/dist`,
    "git diff --output=out.patch",
  ])("still allows %s", (c) => {
    expect(check(c).allowed).toBe(true);
  });
});

describe("seatbelt profile", () => {
  it("denies writes and network by default, allows the workspace", () => {
    const p = buildSeatbeltProfile({ workspaceRoot: "/private/tmp/ws" });
    expect(p).toContain("(deny file-write*)");
    expect(p).toContain('(subpath "/private/tmp/ws")');
    expect(p).toContain("(deny network*)");
  });
  it("allows network only when asked", () => {
    expect(buildSeatbeltProfile({ workspaceRoot: "/x", allowNetwork: true })).not.toContain("(deny network*)");
  });
  it("escapes quotes in paths", () => {
    expect(buildSeatbeltProfile({ workspaceRoot: '/tmp/a"b' })).toContain('"/tmp/a\\"b"');
  });
});

describe.skipIf(!sandboxAvailable())("sandbox enforcement (real sandbox-exec)", () => {
  let ws: string;
  const outside = join(homedir(), `lca-sandbox-probe-${process.pid}.txt`);

  beforeAll(async () => {
    ws = await mkdtemp(join(tmpdir(), "lca-sbx-"));
    await mkdir(join(ws, "src"));
  });
  afterAll(async () => {
    await rm(ws, { recursive: true, force: true });
    await rm(outside, { force: true });
  });

  const run = (cmd: string, allowNetwork = false) =>
    runCommand({ command: cmd }, ws, 30_000, undefined, { workspaceRoot: ws, allowNetwork });

  it("code the model wrote can write inside the workspace", async () => {
    await writeFile(join(ws, "src", "w.js"), `require("fs").writeFileSync(${JSON.stringify(join(ws, "src", "ok.txt"))}, "x");`);
    const r = await run("node src/w.js");
    expect(r.exitCode).toBe(0);
    await expect(stat(join(ws, "src", "ok.txt"))).resolves.toBeTruthy();
  });

  it("but cannot write outside it, even when the argv looks harmless", async () => {
    await writeFile(join(ws, "src", "esc.js"), `require("fs").writeFileSync(${JSON.stringify(outside)}, "pwned");`);
    const r = await run("node src/esc.js");
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/EPERM|not permitted/);
    await expect(stat(outside)).rejects.toThrow();
  });

  it("and cannot reach the network", async () => {
    await writeFile(
      join(ws, "src", "net.js"),
      `fetch("https://example.com").then(() => { console.log("NET OK"); }, (e) => { console.log("BLOCKED", e.cause?.code ?? e.message); process.exit(3); });`,
    );
    const r = await run("node src/net.js");
    expect(r.stdout).not.toContain("NET OK");
    expect(r.exitCode).toBe(3);
  });

  it("cannot reach local daemons over unix sockets (Docker socket is root-equivalent)", async () => {
    await writeFile(
      join(ws, "src", "sock.js"),
      `require("net").connect("/var/run/docker.sock").on("connect",()=>{console.log("CONNECTED");process.exit(0)}).on("error",(e)=>{console.log("BLOCKED",e.code);process.exit(4)});`,
    );
    const r = await run("node src/sock.js");
    expect(r.stdout).not.toContain("CONNECTED");
  });

  it("loopback still works (test servers)", async () => {
    await writeFile(
      join(ws, "src", "lo.js"),
      `const s=require("http").createServer((q,r)=>r.end("hi")).listen(0,"127.0.0.1",async()=>{const t=await (await fetch("http://127.0.0.1:"+s.address().port)).text();console.log("LOOPBACK",t);s.close();});`,
    );
    const r = await run("node src/lo.js");
    expect(r.stdout).toContain("LOOPBACK hi");
  });
});
