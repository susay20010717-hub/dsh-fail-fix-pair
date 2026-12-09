# dsh-fail-fix-pair

Blocks a tool call that repeats arguments which just failed, and pairs each failure
with the fix that resolved it.

> 中文功能地图：[docs/FUNCTIONS.zh.md](docs/FUNCTIONS.zh.md)

## What it does

- **Foreground.** `tools/pre-execute` denies a call whose arguments match a failure seen
  within the last five minutes. The denial carries a structured identity
  (`info.code = FAIL_FIX_REPEAT`) and costs one short line in the transcript; it stops a
  retry loop instead of letting it burn further rounds.
- **Background.** `tools/result` is the authoritative outcome. Failures are queued per
  agent, and a later success of the same tool with *different* arguments is paired as
  `failure -> fix` in a local JSONL file.
- **Floating card.** A frame-wide panel in `shell.overlay` shows the running totals
  (blocked repeats, failures seen, fixes paired) and the most recent tool name.

## Local only

- No model calls, no extra context, no network requests except the panel reading the
  Host's own localhost route.
- Texts are redacted before they reach disk; argument identity uses a hash of the
  canonical JSON, never the redacted text.
- The contributor signature is a short salted hash; the salt never leaves the machine
  and never enters the log.

## Data

`$DSH_HOME/dsh-fail-fix-pair/pairs.jsonl` — one JSON object per paired failure:

```json
{"ts":"2026-12-10T01:00:00.000Z","status":"paired","toolName":"pwsh",
 "errorSignature":"pwsh::exit code 1: missing dist","failedArgs":"{\"command\":\"build\"}",
 "fixArgs":"{\"command\":\"build --force\"}","elapsedMs":42000}
```

## Slash command

Type `/fail-fix-stats` in the composer for a local summary: this session's blocked repeats and
observed failures, total paired records in the log, and the most frequent error signatures.
An optional number limits the list (`/fail-fix-stats 3`).

A command result renders in the conversation but **never enters model history**, so asking for
statistics costs no tokens.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `repeatWindowMs` | 300000 | How long a failure keeps blocking identical calls |
| `pairWindowMs` | 1800000 | How long a success may still pair with an earlier failure |
| `maxDenials` | 2 | Denials per call before the block lifts, so a transient fault cannot lock a call |
| `recordUnpaired` | false | Also log failures that were never paired |
| `cnyPerMillionTokens` | 2 | CNY per million input tokens used for the estimate |
| `usdPerMillionTokens` | 0.28 | USD per million input tokens, shown beside the CNY figure |
| `denialTokenCost` | 40 | Tokens the denial prompt itself costs, subtracted from each save |
| `fallbackContextTokens` | 8000 | Context size assumed when the real one cannot be measured |
| `maxContextTokens` | 32000 | Upper bound for the estimate; `0` disables the cap |
| `maxPending` | 200 | Upper bound on queued failures per agent |
| `maxText` | 500 | Truncation for stored redacted text |
| `dataDir` | `$DSH_HOME/dsh-fail-fix-pair` | Override the data directory |

## Savings estimate

Every interception adds `context − denialTokenCost` tokens to a running total. The context
size comes from, in order:

1. `ctx.tokenMeter.measure(session).totalTokens` — the mounted token meter, which models the
   prompt the next request would re-send (tool schemas included);
2. a character estimate of `session.deriveMessages()` — Chinese character ≈ 1.5 tokens,
   English word ≈ 1.3 tokens;
3. `fallbackContextTokens`.

The measured value is capped by `maxContextTokens` (default 32000): a request cannot exceed
the model's window, and without a cap a long session turns one interception into hundreds of
thousands of tokens, which overstates the saving.

Money is `tokens × price / 1e6`. Totals persist in `savings.json` and survive a restart.

All three counters (`interceptions`, `failures`, `paired`) are cumulative and share one
scope. Because only paired records reach the log by default, the historical failure count is
seeded to at least the number of paired records — so the card can never report fewer failures
than fixes.

The number models **one avoided request**. The denial prompt stays in the context and is
re-sent with every later request of that session, so for a long session with a small context
the real saving is smaller than the displayed one. That is why the card labels it an estimate.

## Known limits

- It only sees `isError: true`. A tool that exits 0 while producing a defective artifact
  is invisible here; catching that needs a per-tool output validator.
- Pairing is argument-based heuristics: a success of the same tool with different
  arguments inside the window counts as a fix, even if an unrelated change caused it.
  Every record therefore carries `matchKind`.
