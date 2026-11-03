import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { execa } from "execa";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";
import { type ChangeJournal } from "../repository/change-journal.js";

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
  journal?: ChangeJournal
): Promise<ApplyPatchResult> {
  await assertPathAllowed(params.path, policy);

  const abs = join(policy.repositoryRoot, params.path);
  await journal?.record(abs);

  const originalContent = await readFile(abs, "utf-8").catch(() => "");
  const beforeHash = hash(originalContent);

  const patched = await applyUnifiedDiff(originalContent, params.patch, abs);
  // A patch that changes nothing used to come back as success with an unchanged hash, so
  // the model believed its edit landed and kept building on it.
  if (patched === originalContent) {
    throw new Error(
      `Patch did not change ${params.path}: its context/removed lines were not found in the current file. ` +
        `Read the file again and use edit_file with an exact old_text, or regenerate the patch from the current content.`,
    );
  }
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

  const missed: number[] = [];
  for (const [i, hunk] of hunks.entries()) {
    // search = context + removed lines (what actually appears in the file)
    const search = hunk.lines
      .filter((l) => l.startsWith(" ") || l.startsWith("-"))
      .map((l) => l.slice(1))
      .join("\n");

    // replace = context + added lines
    const replace = hunk.lines
      .filter((l) => l.startsWith(" ") || l.startsWith("+"))
      .map((l) => l.slice(1))
      .join("\n");

    if (search && result.includes(search)) {
      result = result.replace(search, replace);
    } else {
      missed.push(i + 1);
    }
  }
  // Applying some hunks and silently dropping others leaves a half-edited file.
  if (missed.length && missed.length < hunks.length) {
    throw new Error(`Patch hunk(s) ${missed.join(", ")} of ${hunks.length} did not match the current file; nothing was applied.`);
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
