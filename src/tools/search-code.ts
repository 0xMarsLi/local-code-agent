import { execa } from "execa";
import { join } from "node:path";
import { assertPathAllowed, type PathPolicy } from "../security/path-policy.js";

const MAX_RESULTS = 100;
const MAX_CONTEXT_LINES = 2;

export interface SearchMatch {
  file: string;
  line: number;
  text: string;
}

export interface SearchCodeResult {
  matches: SearchMatch[];
  truncated: boolean;
}

export async function searchCode(
  params: { query: string; directory?: string; filePattern?: string },
  policy: PathPolicy
): Promise<SearchCodeResult> {
  const relDir = params.directory ?? ".";
  await assertPathAllowed(relDir, policy, "read");

  const searchDir = join(policy.repositoryRoot, relDir);

  let results: SearchMatch[] = [];

  try {
    // Prefer ripgrep when available
    const args = [
      "--json",
      "-n",
      `--max-count=1`,
      "-C",
      String(MAX_CONTEXT_LINES),
      ...(params.filePattern ? [`--glob`, params.filePattern] : []),
      "--",
      params.query,
      searchDir,
    ];

    const r = await execa("rg", args, { reject: false });
    // With reject:false execa does not throw when rg is missing; it returns a failed result
    // with no exit code. Exit 1 means "no matches" and is fine.
    if (r.exitCode === undefined || r.exitCode > 1) throw new Error("ripgrep unavailable");
    results = parseRgJson(r.stdout, policy.repositoryRoot);
  } catch {
    // Fallback to grep
    results = await grepFallback(params.query, searchDir, policy.repositoryRoot);
  }

  // A match is file content, so it goes through the same read policy as read_file:
  // no lines from .env, keys, or forbidden paths even when the search directory is allowed.
  const files = [...new Set(results.map((m) => m.file))];
  const readable = new Set<string>();
  await Promise.all(
    files.map(async (f) => {
      try {
        await assertPathAllowed(f, policy, "read");
        readable.add(f);
      } catch {
        /* drop */
      }
    }),
  );
  results = results.filter((m) => readable.has(m.file));

  const truncated = results.length > MAX_RESULTS;
  return { matches: results.slice(0, MAX_RESULTS), truncated };
}

function parseRgJson(output: string, repoRoot: string): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const line of output.split("\n").filter(Boolean)) {
    try {
      const obj = JSON.parse(line) as {
        type: string;
        data: { path?: { text: string }; line_number?: number; lines?: { text: string } };
      };
      if (obj.type === "match" && obj.data.path && obj.data.line_number) {
        const relPath = obj.data.path.text.replace(repoRoot + "/", "");
        matches.push({
          file: relPath,
          line: obj.data.line_number,
          text: (obj.data.lines?.text ?? "").trim(),
        });
      }
    } catch {
      // skip malformed
    }
  }
  return matches;
}

async function grepFallback(
  query: string,
  dir: string,
  repoRoot: string
): Promise<SearchMatch[]> {
  // Each --include must be a separate flag; comma-separated values are not valid.
  // The `--` separator ensures a query starting with `-` is not parsed as a flag.
  const { stdout } = await execa(
    "grep",
    [
      "-r", "-n",
      "--include=*.ts", "--include=*.js", "--include=*.py",
      "--include=*.go", "--include=*.rs", "--include=*.java",
      "--", query, dir,
    ],
    { reject: false }
  );

  const matches: SearchMatch[] = [];
  for (const line of stdout.split("\n").filter(Boolean)) {
    const m = line.match(/^(.+?):(\d+):(.*)/);
    if (m) {
      matches.push({
        file: m[1].replace(repoRoot + "/", ""),
        line: parseInt(m[2], 10),
        text: m[3].trim(),
      });
    }
  }
  return matches;
}
