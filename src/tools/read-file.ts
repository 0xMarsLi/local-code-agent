import { readFile as fsReadFile } from "node:fs/promises";
import { join } from "node:path";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";

/** Hard ceiling on the file size we will load at all. */
const MAX_FILE_BYTES = 2_000_000;
/** Default per-call output cap when the caller does not pass one. */
const DEFAULT_MAX_CHARS = 20_000;

export interface ReadFileParams {
  path: string;
  startLine?: number;
  endLine?: number;
  /** Cap on returned characters; output is cut at a line boundary. */
  maxChars?: number;
}

export interface ReadFileResult {
  content: string;
  /** True when the requested range was not returned in full. */
  truncated: boolean;
  /** Lines in the whole file (not just the returned range). */
  totalLines: number;
  /** First and last line actually returned (1-based, inclusive). */
  startLine: number;
  endLine: number;
  /** When truncated: pass this as start_line to continue reading. */
  nextStartLine?: number;
}

export async function readFile(params: ReadFileParams, policy: PathPolicy): Promise<ReadFileResult> {
  await assertPathAllowed(params.path, policy, "read");

  const abs = join(policy.repositoryRoot, params.path);
  const raw = await fsReadFile(abs);

  if (isBinary(raw)) {
    throw new Error(`File appears to be binary: ${params.path}`);
  }
  if (raw.length > MAX_FILE_BYTES) {
    throw new Error(`File is too large to read (${raw.length} bytes > ${MAX_FILE_BYTES}): ${params.path}`);
  }

  // Split the whole file first, then select the range, then apply the size cap.
  // (Capping before slicing made everything past the cap unreachable and miscounted totalLines.)
  const lines = raw.toString("utf-8").split("\n");
  const totalLines = lines.length;
  const first = Math.min(Math.max(params.startLine ?? 1, 1), totalLines);
  const last = Math.min(Math.max(params.endLine ?? totalLines, first), totalLines);
  const maxChars = params.maxChars ?? DEFAULT_MAX_CHARS;

  const out: string[] = [];
  let size = 0;
  let lineNo = first;
  for (; lineNo <= last; lineNo++) {
    const line = lines[lineNo - 1]!;
    const add = line.length + (out.length ? 1 : 0);
    // Always return at least one line, even if it alone exceeds the cap (cut it).
    if (size + add > maxChars) {
      if (out.length === 0) {
        out.push(line.slice(0, maxChars));
        lineNo++;
      }
      break;
    }
    out.push(line);
    size += add;
  }

  const endLine = lineNo - 1;
  const truncated = endLine < last;
  return {
    content: out.join("\n"),
    truncated,
    totalLines,
    startLine: first,
    endLine,
    ...(truncated ? { nextStartLine: endLine + 1 } : {}),
  };
}

function isBinary(buffer: Buffer): boolean {
  // Check for null bytes in the first 8000 bytes
  const sample = buffer.subarray(0, 8000);
  for (const byte of sample) {
    if (byte === 0) return true;
  }
  return false;
}
