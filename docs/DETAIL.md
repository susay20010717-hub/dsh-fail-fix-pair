# Fail-fix pair

Blocks a tool call that repeats arguments which just failed, and turns each failure into
a reusable `failure -> fix` record.

## Functionality

**Blocking a retry loop.** When a tool fails, the plugin remembers the exact arguments.
If the same tool is called again with the same arguments within the configured window and
the `maxDenials` budget is not exhausted, the call is denied before dispatch. The model
sees one short sentence instead of the tool's failure for a third or fourth time, which
is usually enough to make it change strategy.

**Pairing a failure with its fix.** Every tool outcome is observed after it settles. A
failure is queued per agent; a later success of the same tool with different arguments
inside the pairing window is written as one record. Records contain the failure signature,
the redacted failing arguments, the redacted corrected arguments, and the elapsed time.

**The floating card.** A small card sits over the frame and shows blocked repeats,
failures seen, fixes paired, and the most recent tool name. It reads the Host over a
localhost route, so it needs no model calls and no extra context.

## Usage

Install the bundle, then use DSH normally. The card appears in the corner and updates
while you work. Collapse it with the cross; the collapsed pill shows the blocked count.
Nothing else is required.

Data is written to `$DSH_HOME/dsh-fail-fix-pair/pairs.jsonl`. Set `recordUnpaired: true`
in the plugin configuration to also record failures that were never paired.

## Limitations

- Only `isError: true` outcomes are observed. A tool that exits successfully while
  producing a defective artifact is invisible to this plugin; that needs a per-tool
  output validator.
- Pairing is heuristic. Same tool, different arguments, inside the window counts as a
  fix even when an unrelated change caused the success, so every record carries
  `matchKind`.
- Arguments are compared after canonicalisation (sorted keys), but values are compared
  exactly: a retry that changes one character is a different call and is not blocked.
- The plugin never blocks a call whose arguments succeeded in the meantime, and it stops
  blocking after `maxDenials` denials, so a transient fault cannot lock a call.

## Privacy

Texts are redacted before they reach disk (API keys, bearer tokens, inline credentials,
secret-like `key=value` pairs, credential file paths, private IPs, control characters).
Call identity is a hash of the canonical arguments, not the redacted text, so redaction
cannot merge two different calls. The contributor signature is a short salted hash of the
DSH home path; the salt is generated locally and never leaves the machine.
