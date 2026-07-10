import { execSync } from "node:child_process";
import os from "node:os";
import { statfs } from "node:fs/promises";
import { homedir } from "node:os";

export interface SystemInfo {
  platform: string;
  arch: string;
  osVersion: string;
  chipName: string | null;
  totalMemoryGb: number;
  availableMemoryGb: number;
  freeDiskGb: number;
  nodeVersion: string;
}

function run(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch {
    return "";
  }
}

function getChipName(): string | null {
  const brand = run("sysctl -n machdep.cpu.brand_string");
  if (brand) return brand;
  return null;
}

function toGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 10) / 10;
}

async function getFreeDiskGb(): Promise<number> {
  try {
    const stats = await statfs(homedir());
    return toGb(stats.bfree * stats.bsize);
  } catch {
    return 0;
  }
}

function getAvailableMemoryGb(): number {
  // On macOS, os.freemem() underestimates because of file cache.
  // Use vm_stat for a closer approximation.
  if (os.platform() === "darwin") {
    const vmstat = run("vm_stat");
    const pageSize = 16384; // bytes, standard on Apple Silicon
    const extract = (label: string): number => {
      const m = vmstat.match(new RegExp(`${label}[^0-9]+(\\d+)`));
      return m ? parseInt(m[1], 10) * pageSize : 0;
    };
    const free = extract("Pages free");
    const inactive = extract("Pages inactive");
    const speculative = extract("Pages speculative");
    return toGb(free + inactive + speculative);
  }
  return toGb(os.freemem());
}

export async function detectSystem(): Promise<SystemInfo> {
  return {
    platform: os.platform(),
    arch: os.arch(),
    osVersion: os.release(),
    chipName: getChipName(),
    totalMemoryGb: toGb(os.totalmem()),
    availableMemoryGb: getAvailableMemoryGb(),
    freeDiskGb: await getFreeDiskGb(),
    nodeVersion: process.version,
  };
}
