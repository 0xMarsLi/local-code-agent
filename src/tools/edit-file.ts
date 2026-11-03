/**
 * edit_file: replace one exact block of text. Small models get unified diffs wrong often
 * (line counts, context), and the benchmark showed patches that silently changed nothing.
 * An exact old_text → new_text replacement is the format they handle most reliably
 * (the same shape as Claude Code's Edit tool and aider's search/replace blocks).
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";
import { type ChangeJournal } from "../repository/change-journal.js";

export interface EditFileParams {
  path: string;
  oldText: string;
  newText: string;
}

export async function editFile(params: EditFileParams, policy: PathPolicy, journal?: ChangeJournal): Promise<{ success: true; replacedAtLine: number }> {
  await assertPathAllowed(params.path, policy);
  if (params.oldText === params.newText) throw new Error("old_text and new_text are identical; nothing to change.");

  const abs = join(policy.repositoryRoot, params.path);
  const content = await readFile(abs, "utf-8");

  const first = content.indexOf(params.oldText);
  if (first === -1) {
    throw new Error(
      `old_text was not found in ${params.path}. It must match the file exactly, including indentation. Read the file again and copy the lines to replace.`,
    );
  }
  if (content.indexOf(params.oldText, first + 1) !== -1) {
    throw new Error(`old_text appears more than once in ${params.path}. Include more surrounding lines so it matches exactly one place.`);
  }

  await journal?.record(abs);
  await writeFile(abs, content.slice(0, first) + params.newText + content.slice(first + params.oldText.length), "utf-8");
  return { success: true, replacedAtLine: content.slice(0, first).split("\n").length };
}
