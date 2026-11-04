// Small local benchmark for local-code-agent.
// Each task is a fresh fixture repo with checks/ (hidden acceptance tests the worker may read
// but not edit (they are outside allowedPaths). The supervisor runs them as verificationCommands, so
// "passed" is decided by tests, not by the model's own report.
//   npm run build && node scripts/bench.mjs <ollama-model> <label> [reps]
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { runDelegate } from '../dist/worker/runner.js';
import { DEFAULT_CONFIG } from '../dist/config/schema.js';
import { OllamaClient } from '../dist/ollama/client.js';
import { MODEL_REGISTRY } from '../dist/profiles/models.js';

const [model, labelArg, repsArg] = process.argv.slice(2);
const label = labelArg ?? model;
if (!model) {
  console.error('usage: npm run bench -- <ollama-model> [label] [reps]   e.g. npm run bench -- ornith-1.5:9b 1.5 3');
  process.exit(2);
}
const reps = Number(repsArg ?? 3);
const CTX = 16384;

const TASKS = {
  slug: {
    files: {
      'src/slug.js': `function slugify(s) {\n  return s.toLowerCase().replace(/[^a-z0-9]/g, '-');\n}\nmodule.exports = { slugify };\n`,
      'test/slug.test.js': `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { slugify } = require('../src/slug.js');\ntest('basic', () => assert.strictEqual(slugify('Hello World'), 'hello-world'));\n`,
      'checks/slug.check.js': `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { slugify } = require('../src/slug.js');\ntest('collapses runs', () => assert.strictEqual(slugify('a  --  b'), 'a-b'));\ntest('trims dashes', () => assert.strictEqual(slugify('  Hello, World!  '), 'hello-world'));\ntest('keeps digits', () => assert.strictEqual(slugify('Top 10 Tips'), 'top-10-tips'));\ntest('empty', () => assert.strictEqual(slugify('!!!'), ''));\ntest('basic still works', () => assert.strictEqual(slugify('Hello World'), 'hello-world'));\n`,
    },
    input: {
      objective: 'slugify in src/slug.js should collapse runs of separators into a single dash and trim leading/trailing dashes.',
      acceptanceCriteria: ['"a  --  b" → "a-b"', '"  Hello, World!  " → "hello-world"', 'digits are kept', 'input with no letters or digits → ""', 'existing behaviour for "Hello World" unchanged'],
      allowedPaths: ['src/', 'test/'],
      verificationCommands: ['node --test checks/slug.check.js'],
    },
  },
  retry: {
    files: {
      'src/timeout.js': `// Rejects if fn does not settle within ms.\nasync function withTimeout(fn, ms) {\n  let t;\n  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); });\n  try { return await Promise.race([fn(), timer]); } finally { clearTimeout(t); }\n}\nmodule.exports = { withTimeout };\n`,
      'src/retry.js': `// TODO: implement retry\nmodule.exports = {};\n`,
      'checks/retry.check.js': `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { retry } = require('../src/retry.js');\ntest('returns first success', async () => { let n = 0; assert.strictEqual(await retry(async () => { n++; if (n < 3) throw new Error('x'); return 'ok'; }, { attempts: 5, delayMs: 1 }), 'ok'); assert.strictEqual(n, 3); });\ntest('throws the last error after attempts', async () => { let n = 0; await assert.rejects(retry(async () => { n++; throw new Error('e' + n); }, { attempts: 3, delayMs: 1 }), /e3/); assert.strictEqual(n, 3); });\ntest('waits delayMs between attempts', async () => { let n = 0; const t0 = Date.now(); await retry(async () => { if (++n < 3) throw new Error('x'); }, { attempts: 3, delayMs: 40 }); assert.ok(Date.now() - t0 >= 70); });\ntest('defaults to 3 attempts', async () => { let n = 0; await assert.rejects(retry(async () => { n++; throw new Error('x'); }, { delayMs: 1 })); assert.strictEqual(n, 3); });\n`,
    },
    input: {
      objective: 'Implement and export retry(fn, { attempts = 3, delayMs = 0 }) in src/retry.js. It calls the async fn until it succeeds, waiting delayMs between attempts, and rethrows the last error once attempts are used up. Follow the style of src/timeout.js.',
      acceptanceCriteria: ['returns the value of the first successful call', 'rethrows the last error after `attempts` failures', 'waits delayMs between attempts', 'attempts defaults to 3'],
      allowedPaths: ['src/retry.js'],
      verificationCommands: ['node --test checks/retry.check.js'],
    },
  },
  cart: {
    files: {
      'src/cart.js': `// Prices are in dollars as numbers. total() returns dollars rounded to cents.\nfunction total(items, discountPct = 0) {\n  let sum = 0;\n  for (const it of items) sum += it.price * it.qty;\n  return sum - sum * discountPct / 100;\n}\nmodule.exports = { total };\n`,
      'checks/cart.check.js': `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { total } = require('../src/cart.js');\ntest('rounds to cents', () => assert.strictEqual(total([{ price: 0.1, qty: 3 }]), 0.3));\ntest('discount rounds to cents', () => assert.strictEqual(total([{ price: 19.99, qty: 3 }], 15), 50.97));\ntest('no items', () => assert.strictEqual(total([]), 0));\ntest('rejects negative qty', () => assert.throws(() => total([{ price: 1, qty: -1 }]), /qty/));\n`,
    },
    input: {
      objective: 'Fix total() in src/cart.js: the result must be rounded to cents (it returns 0.30000000000000004 today), and a negative qty must throw an Error whose message mentions qty. The tests in checks/ describe the expected behaviour.',
      acceptanceCriteria: ['total([{price:0.1,qty:3}]) === 0.3', 'discounted totals are rounded to cents', 'empty cart → 0', 'negative qty throws an Error mentioning qty'],
      allowedPaths: ['src/cart.js'],
      verificationCommands: ['node --test checks/cart.check.js'],
    },
  },
};

async function makeRepo(task) {
  const root = await mkdtemp(join(tmpdir(), 'lca-bench-'));
  for (const [p, c] of Object.entries(task.files)) {
    await mkdir(join(root, p, '..'), { recursive: true });
    await writeFile(join(root, p), c);
  }
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  const g = (...a) => execa('git', ['-c', 'user.email=b@b', '-c', 'user.name=b', ...a], { cwd: root });
  await g('init', '-q', '--initial-branch=main'); await g('add', '-A'); await g('commit', '-qm', 'init');
  return root;
}

const config = structuredClone(DEFAULT_CONFIG);
config.model.ollamaModel = model;
// Use the registry entry's sampling when the model is known, so each model runs on its own recommended settings.
const entry = Object.values(MODEL_REGISTRY).find((m) => m.ollamaModel === model);
if (entry) { config.model.id = entry.id; config.model.temperature = entry.defaultTemperature; }
config.model.contextWindow = CTX;
const client = new OllamaClient(config.runtime.baseUrl);
// Same window for every run: bypass the memory guard so free memory does not change the result.
const deps = { client, checkRuntimeReadiness: async () => ({ ready: true, contextWindow: CTX }) };

for (let rep = 1; rep <= reps; rep++) {
  for (const [name, task] of Object.entries(TASKS)) {
    const root = await makeRepo(task);
    const t0 = Date.now();
    let r;
    try {
      r = await runDelegate({ ...task.input, maxIterations: 12, workingDirectory: root }, config, { deps });
    } catch (e) {
      r = { status: 'crash', reason: String(e?.message ?? e) };
    }
    const row = {
      label, model, task: name, rep, status: r.status, reason: r.reason,
      passed: r.status === 'completed' && r.testsPassed === true,
      sec: Math.round((Date.now() - t0) / 1000), iter: r.metrics?.iterations,
      ptok: r.metrics?.localPromptTokens, ctok: r.metrics?.localCompletionTokens,
      changed: r.changedFiles, resultChars: JSON.stringify(r).length,
      offloaded: r.metrics?.savings?.offloadedTokens, returned: r.metrics?.savings?.returnedTokens, saved: r.metrics?.savings?.savedTokens,
    };
    await rm(root, { recursive: true, force: true });
    console.log(JSON.stringify(row));
    await appendFile(process.env.BENCH_OUT ?? 'bench-results.jsonl', JSON.stringify(row) + '\n');
  }
}
// Unload so the next model gets the memory.
await fetch(`${config.runtime.baseUrl}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => {});
