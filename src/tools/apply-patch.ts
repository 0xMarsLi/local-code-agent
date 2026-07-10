import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { execa } from "execa";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";
import { ChangeJournal } from "../repository/change-journal.js";

export interface ApplyPatchParams {
  path: string;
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

  const patched = await applyUnifiedDiff(originalContent, params.patch, abs);
  await writeFile(abs, patched, "utf-8");

  const afterHash = hash(patched);
  return { success: true, beforeHash, afterHash };
}

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 8);
}

async function applyUnifiedDiff(
  original: string,
  patch: string,
  targetPath: string
): Promise<string> {
  // Try system patch command first — reliable for proper unified diffs
  const tmpDir = await mkdtemp(join(tmpdir(), "lca-patch-"));
  try {
    const patchFile = join(tmpDir, "changes.patch");
    const workFile = join(tmpDir, "target");
    await writeFile(workFile, original, "utf-8");
    await writeFile(patchFile, patch, "utf-8");

    const result = await execa("patch", ["-u", "--no-backup-if-mismatch", workFile, patchFile], {
      reject: false,
    });

    if (result.exitCode === 0) {
      return await readFile(workFile, "utf-8");
    }
    // patch failed — fall through to search-replace
  } catch {
    // patch not available
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  // Fallback: search-and-replace hunks directly on file content.
  // Models often provide valid unified diff but patch rejects due to context mismatch;
  // extracting removed/added blocks and replacing is more robust for small edits.
  return applyBySearchReplace(original, patch, targetPath);
}

function applyBySearchReplace(original: string, patch: string, _targetPath: string): string {
  const hunks = parsePatchHunks(patch.split("\n"));
  let result = original;

  for (const hunk of hunks) {
    const removed = hunk.lines
      .filter((l) => l.startsWith("-"))
      .map((l) => l.slice(1))
      .join("\n");
    const added = hunk.lines
      .filter((l) => l.startsWith("+"))
      .map((l) => l.slice(1))
      .join("\n");

    if (removed && result.includes(removed)) {
      result = result.replace(removed, added);
    } else if (!removed && added) {
      // Pure insertion — append context before insertion point
      const contextBefore = hunk.lines
        .filter((l) => l.startsWith(" "))
        .map((l) => l.slice(1))
        .join("\n");
      if (contextBefore && result.includes(contextBefore)) {
        result = result.replace(contextBefore, contextBefore + "\n" + added);
      }
    }
  }

  return result;
}

interface PatchHunk {
  originalStart: number;
  lines: string[];
}

function parsePatchHunks(lines: string[]): PatchHunk[] {
  const hunks: PatchHunk[] = [];
  let current: PatchHunk | null = null;

  for (const line of lines) {
    const header = line.match(/^@@ -(\d+)/);
    if (header) {
      if (current) hunks.push(current);
      current = { originalStart: parseInt(header[1], 10), lines: [] };
    } else if (current && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) {
      current.lines.push(line);
    }
  }
  if (current) hunks.push(current);
  return hunks;
}
