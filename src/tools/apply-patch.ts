import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";
import { ChangeJournal } from "../repository/change-journal.js";

export interface ApplyPatchParams {
  path: string;
  // Unified diff format patch string
  patch: string;
}

export interface ApplyPatchResult {
  success: boolean;
  beforeHash: string;
  afterHash: string;
}

export async function applyPatch(
  params: ApplyPatchParams,
  policy: PathPolicy,
  journal: ChangeJournal
): Promise<ApplyPatchResult> {
  await assertPathAllowed(params.path, policy);

  const abs = join(policy.repositoryRoot, params.path);
  await journal.record(abs);

  const originalContent = await readFile(abs, "utf-8").catch(() => "");
  const beforeHash = hash(originalContent);

  const patched = applyUnifiedDiff(originalContent, params.patch);
  await writeFile(abs, patched, "utf-8");

  const afterHash = hash(patched);

  return { success: true, beforeHash, afterHash };
}

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 8);
}

function applyUnifiedDiff(original: string, patch: string): string {
  const originalLines = original.split("\n");
  const patchLines = patch.split("\n");

  const hunks = parsePatchHunks(patchLines);
  let result = [...originalLines];
  let offset = 0;

  for (const hunk of hunks) {
    const startIdx = hunk.originalStart - 1 + offset;
    const removals: string[] = [];
    const additions: string[] = [];

    for (const line of hunk.lines) {
      if (line.startsWith("-")) removals.push(line.slice(1));
      else if (line.startsWith("+")) additions.push(line.slice(1));
    }

    // Verify context
    let idx = startIdx;
    const newResult: string[] = [];
    let hunkApplied = false;

    for (let i = 0; i < result.length; i++) {
      if (i === idx && !hunkApplied) {
        // Apply hunk: remove old lines, insert new lines
        const contextAndAdds: string[] = [];
        let removeCount = 0;

        for (const line of hunk.lines) {
          if (line.startsWith(" ")) {
            contextAndAdds.push(line.slice(1));
            idx++;
          } else if (line.startsWith("-")) {
            idx++;
            removeCount++;
          } else if (line.startsWith("+")) {
            contextAndAdds.push(line.slice(1));
          }
        }

        newResult.push(...contextAndAdds);
        i = idx - 1;
        offset += additions.length - removals.length;
        hunkApplied = true;
      } else {
        newResult.push(result[i]);
      }
    }

    if (hunkApplied) {
      result = newResult;
    }
  }

  return result.join("\n");
}

interface PatchHunk {
  originalStart: number;
  originalCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

function parsePatchHunks(lines: string[]): PatchHunk[] {
  const hunks: PatchHunk[] = [];
  let current: PatchHunk | null = null;

  for (const line of lines) {
    const hunkHeader = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkHeader) {
      if (current) hunks.push(current);
      current = {
        originalStart: parseInt(hunkHeader[1], 10),
        originalCount: parseInt(hunkHeader[2] ?? "1", 10),
        newStart: parseInt(hunkHeader[3], 10),
        newCount: parseInt(hunkHeader[4] ?? "1", 10),
        lines: [],
      };
    } else if (current && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) {
      current.lines.push(line);
    }
  }
  if (current) hunks.push(current);
  return hunks;
}
