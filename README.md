# dsh-fail-fix-pair

Blocks a tool call that repeats arguments which just failed, and pairs each failure
with the fix that resolved it.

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

## Known limits

- It only sees `isError: true`. A tool that exits 0 while producing a defective artifact
  is invisible here; catching that needs a per-tool output validator.
- Pairing is argument-based heuristics: a success of the same tool with different
  arguments inside the window counts as a fix, even if an unrelated change caused it.
  Every record therefore carries `matchKind`.
