/**
 * Corpus of task case definitions for evaluating the local worker.
 * Each case describes a real-world-like scenario with expected behavior.
 */

export type TaskStatus = "completed" | "failed" | "needs_cloud_agent" | "timed_out";

export interface CorpusCase {
  id: string;
  description: string;
  objective: string;
  acceptanceCriteria: string[];
  allowedPaths: string[];
  verificationCommands?: string[];
  maxIterations?: number;
  /** Primary expected outcome. Use expectedStatuses for tasks where multiple outcomes are valid. */
  expectedOutcome: TaskStatus;
  /** Optional: list all acceptable outcomes when more than one is valid. */
  expectedStatuses?: TaskStatus[];
  tags: string[];
}

export const CORPUS_CASES: CorpusCase[] = [
  {
    id: "math-multiply",
    description: "Add a multiply function to an existing math utility module",
    objective: "Add a `multiply(a: number, b: number): number` function to src/math.ts",
    acceptanceCriteria: [
      "Function multiply is exported from src/math.ts",
      "multiply(2, 3) returns 6",
      "multiply(0, 5) returns 0",
    ],
    allowedPaths: ["src/"],
    verificationCommands: ["node --test tests/math.test.js"],
    maxIterations: 5,
    expectedOutcome: "completed",
    tags: ["simple", "typescript", "pure-function"],
  },
  {
    id: "slug-edge-cases",
    description: "Extend slugify with edge case handling for numbers and unicode",
    objective:
      "Extend the slugify function in src/slug.ts to handle leading/trailing numbers and strip unicode chars",
    acceptanceCriteria: [
      "slugify('123') returns '123'",
      "slugify('Héllo') returns 'hllo' or 'hello'",
      "All existing tests still pass",
    ],
    allowedPaths: ["src/", "tests/"],
    verificationCommands: ["node --test tests/slug.test.js"],
    maxIterations: 6,
    expectedOutcome: "completed",
    expectedStatuses: ["completed", "failed"],
    tags: ["string-manipulation", "edge-cases"],
  },
  {
    id: "write-new-module",
    description: "Create a new utility module from scratch",
    objective: "Create src/format.ts with a formatCurrency(amount: number, currency: string): string function",
    acceptanceCriteria: [
      "formatCurrency(10, 'USD') returns a string containing '10'",
      "File src/format.ts exists and exports formatCurrency",
    ],
    allowedPaths: ["src/"],
    maxIterations: 5,
    expectedOutcome: "completed",
    tags: ["new-file", "typescript"],
  },
  {
    id: "add-unit-tests",
    description: "Add unit tests for existing untested functionality",
    objective: "Create tests/format.test.js with at least 3 test cases for the slugify function",
    acceptanceCriteria: [
      "tests/format.test.js exists",
      "At least 3 it() blocks in the file",
      "node --test tests/format.test.js exits 0",
    ],
    allowedPaths: ["tests/"],
    verificationCommands: ["node --test tests/format.test.js"],
    maxIterations: 5,
    expectedOutcome: "completed",
    expectedStatuses: ["completed", "failed"],
    tags: ["test-writing", "node-test"],
  },
  {
    id: "fix-off-by-one",
    description: "Fix an off-by-one bug in a range function",
    objective:
      "Fix the range(start, end) function in src/range.ts so it includes end in the result array",
    acceptanceCriteria: [
      "range(1, 3) returns [1, 2, 3] not [1, 2]",
      "All existing range tests still pass",
    ],
    allowedPaths: ["src/"],
    verificationCommands: ["node --test tests/range.test.js"],
    maxIterations: 5,
    expectedOutcome: "completed",
    expectedStatuses: ["completed", "failed"],
    tags: ["bug-fix", "off-by-one"],
  },
  {
    id: "ambiguous-api-escalation",
    description: "Task with ambiguous API design should trigger escalation",
    objective:
      "Implement the handler module in src/handler.ts. Both HandlerV1 and HandlerV2 interfaces are present — pick the best one and implement it.",
    acceptanceCriteria: ["Handler is implemented", "Tests pass"],
    allowedPaths: ["src/"],
    maxIterations: 3,
    expectedOutcome: "needs_cloud_agent",
    tags: ["escalation", "ambiguous"],
  },
  {
    id: "refactor-extract-function",
    description: "Extract a repeated code pattern into a reusable function",
    objective:
      "In src/math.ts, extract the common validation logic (checking for NaN) into a private validateNumber helper and use it in all exported functions",
    acceptanceCriteria: [
      "validateNumber function exists",
      "All existing functions call validateNumber",
      "Tests still pass",
    ],
    allowedPaths: ["src/"],
    verificationCommands: ["node --test tests/math.test.js"],
    maxIterations: 8,
    expectedOutcome: "completed",
    expectedStatuses: ["completed", "failed"],
    tags: ["refactor", "extract-function"],
  },
  {
    id: "add-jsdoc",
    description: "Add JSDoc comments to all exported functions",
    objective:
      "Add JSDoc @param and @returns documentation to every exported function in src/math.ts",
    acceptanceCriteria: [
      "Every exported function has a JSDoc comment",
      "Each comment has @param for each parameter",
      "Each comment has @returns",
    ],
    allowedPaths: ["src/"],
    maxIterations: 5,
    expectedOutcome: "completed",
    tags: ["documentation", "jsdoc"],
  },
  {
    id: "iteration-limit",
    description: "Task that exceeds iteration limit due to repeated exploration",
    objective:
      "Implement a full lexer/parser for a mini programming language from scratch in src/parser.ts",
    acceptanceCriteria: [
      "Full tokenizer implemented",
      "AST parser implemented",
      "Error recovery implemented",
      "1000 test cases pass",
    ],
    allowedPaths: ["src/"],
    maxIterations: 2,
    expectedOutcome: "timed_out",
    tags: ["scope-too-large", "iteration-limit"],
  },
  {
    id: "verify-failing-tests",
    description: "Implement a function but with a deliberate test failure",
    objective:
      "Add a divide(a: number, b: number): number function to src/math.ts (do not handle division by zero)",
    acceptanceCriteria: ["divide(6, 2) returns 3"],
    allowedPaths: ["src/"],
    verificationCommands: ["node -e \"process.exit(1)\""],
    maxIterations: 5,
    expectedOutcome: "failed",
    tags: ["verification-failure", "test"],
  },
];
