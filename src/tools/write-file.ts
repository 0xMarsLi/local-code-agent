import { writeFile as fsWriteFile, access } from "node:fs/promises";
import { join, dirname } from "node:path";
import { mkdir } from "node:fs/promises";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";
import { type ChangeJournal } from "../repository/change-journal.js";

const MAX_SIZE = 500_000;

export interface WriteFileParams {
  path: string;
  content: string;
}

export async function writeFile(
  params: WriteFileParams,
  policy: PathPolicy,
  journal?: ChangeJournal,
  allowOverwrite = false
): Promise<void> {
  await assertPathAllowed(params.path, policy);

  if (params.content.length > MAX_SIZE) {
    throw new Error(`Content exceeds maximum allowed size (${MAX_SIZE} bytes)`);
  }

  const abs = join(policy.repositoryRoot, params.path);

  const exists = await access(abs).then(() => true).catch(() => false);
  if (exists && !allowOverwrite) {
    throw new Error(`File already exists. Use apply_patch to modify existing files: ${params.path}`);
  }

  await journal?.record(abs);
  await mkdir(dirname(abs), { recursive: true });
  await fsWriteFile(abs, params.content, "utf-8");
}
