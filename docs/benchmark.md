# Local benchmark

`npm run bench -- <ollama-model> [label] [reps]` runs three small tasks against a real
model through the full delegate path (workspace → worker → sandboxed verification). Each
task is a fresh repo with hidden checks in `checks/`. The worker can read them but not
edit them (they are outside `allowedPaths`), and the supervisor runs them as
`verificationCommands`. So "passed" means the checks passed, not that the model said so.

| task | what it tests |
|---|---|
| `slug` | fix a bug in an existing function, keep current behaviour |
| `retry` | write a new function following the style of a neighbouring file it may only read |
| `cart` | fix float rounding and add input validation, behaviour described by the checks |

The checks were validated before use: original code fails all three, a reference solution passes all three.

## Results (2026-11-04, MacBook 24 GB, 16K context, 3 runs per task)

| model / setting | passed | slug | retry | cart | median time | median steps |
|---|---|---|---|---|---|---|
| ornith 1.0 9B, temperature 0.2 (previous default) | 8/9 | 3/3 | 3/3 | 2/3 | 103 s | 8 |
| ornith 1.0 9B, temperature 0.6 (official recommendation) | 8/9 | 3/3 | 3/3 | 2/3 | 58 s | 7 |
| **ornith 1.5 9B** (new default) | **9/9** | 3/3 | 3/3 | 3/3 | 169 s | 5 |
| gemma4 12B (Google DeepMind) | 8/9 | 3/3 | 3/3 | 2/3 | 158 s | 8 |

Notes:
- Before the fixes in this release, the same suite scored **0/9**. The failures were in
  the agent, not the model: reads limited to allowedPaths, every tool error counted as
  invalid, one malformed tool call ending the task, and apply_patch reporting success
  for patches that changed nothing.
- 1.5 is slower in wall-clock time here partly because the machine was swapping
  (9 GB of swap in use during its runs). It needed the fewest steps.
- Gemma4 12B: One cart run timed out at 3155s (6 iterations); the other two completed
  successfully. Performance comparable to Ornith 1.0 9B at this task scale.
- 9 runs per setting is small. Treat a one-task difference as noise, and 0/9 → 8–9/9 as real.
