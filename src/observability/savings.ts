/**
 * How much context delegation kept out of the cloud agent.
 *
 * offloaded: what the local worker read and wrote, i.e. file contents, search results,
 *   command output (tool results) plus the tokens it generated. Without delegation, this
 *   is the material the cloud agent would have pulled into its own context.
 * returned: what the cloud agent actually receives, the serialized delegate result.
 * saved = offloaded - returned.
 *
 * This is an estimate, labelled as such everywhere it is shown. It assumes the cloud agent
 * would have read roughly what the local worker read. A stronger model may read less, and
 * a weaker worker may wander, so treat it as an order of magnitude, not an invoice.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { getConfigDir } from "../config/store.js";
import { estimateTextTokens } from "../worker/context-budget.js";

export interface Savings {
  offloadedTokens: number;
  returnedTokens: number;
  savedTokens: number;
  /** savedTokens / offloadedTokens, 0–100 */
  savedPct: number;
}

export function computeSavings(offloadedTokens: number, resultJson: string): Savings {
  const returnedTokens = estimateTextTokens(resultJson);
  const savedTokens = Math.max(0, offloadedTokens - returnedTokens);
  return {
    offloadedTokens,
    returnedTokens,
    savedTokens,
    savedPct: offloadedTokens > 0 ? Math.round((savedTokens / offloadedTokens) * 100) : 0,
  };
}

export interface SavingsEntry extends Savings {
  ts: number;
  taskId: string;
  status: string;
}

const savingsFile = () => join(getConfigDir(), "logs", "global", "savings.jsonl");

export async function recordSavings(entry: SavingsEntry): Promise<void> {
  const file = savingsFile();
  await mkdir(join(file, ".."), { recursive: true });
  await appendFile(file, JSON.stringify(entry) + "\n", "utf-8");
}

export async function readSavings(): Promise<SavingsEntry[]> {
  const raw = await readFile(savingsFile(), "utf-8").catch(() => "");
  return raw
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as SavingsEntry];
      } catch {
        return [];
      }
    });
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}
