import { readFile as fsReadFile } from "node:fs/promises";
import { join } from "node:path";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";

const MAX_BYTES = 200_000;

export interface ReadFileParams {
  path: string;
  startLine?: number;
  endLine?: number;
}

export interface ReadFileResult {
  content: string;
  truncated: boolean;
  totalLines: number;
}

export async function readFile(
  params: ReadFileParams,
  policy: PathPolicy
): Promise<ReadFileResult> {
  await assertPathAllowed(params.path, policy);

  const abs = join(policy.repositoryRoot, params.path);
  const raw = await fsReadFile(abs);

  // Reject binary files
  if (isBinary(raw)) {
    throw new Error(`File appears to be binary: ${params.path}`);
  }

  let text = raw.toString("utf-8");
  const truncated = raw.length > MAX_BYTES;
  if (truncated) {
    text = text.slice(0, MAX_BYTES);
  }

  const lines = text.split("\n");
  const totalLines = lines.length;

  if (params.startLine !== undefined || params.endLine !== undefined) {
    const start = Math.max((params.startLine ?? 1) - 1, 0);
    const end = params.endLine !== undefined ? params.endLine : totalLines;
    const slice = lines.slice(start, end);
    return { content: slice.join("\n"), truncated, totalLines };
  }

  return { content: text, truncated, totalLines };
}

function isBinary(buffer: Buffer): boolean {
  // Check for null bytes in the first 8000 bytes
  const sample = buffer.slice(0, 8000);
  for (const byte of sample) {
    if (byte === 0) return true;
  }
  return false;
}
