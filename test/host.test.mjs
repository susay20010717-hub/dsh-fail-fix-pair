/**
 * Host-half integration test: drives the plugin through a fake Cordis context,
 * so the interception and pairing logic is exercised without installing anything.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { apply, snapshot, aggregate } = await import('../index.js')

const dataDir = await mkdtemp(join(tmpdir(), 'fail-fix-test-'))
const handlers = new Map()
let commandDefinition
const ctx = {
  on(event, handler) {
    handlers.set(event, handler)
    return () => handlers.delete(event)
  },
  /** Minimal stand-in for the optional-service injection used by the command surface. */
  inject(names, callback) {
    if (!names.includes('commands')) return
    callback({
      effect: fn => fn(),
      commands: {
        register(definition) {
          commandDefinition = definition
          return () => {}
        },
      },
    })
  },
}

const api = apply(ctx, { dataDir, repeatWindowMs: 60_000, pairWindowMs: 60_000 })
await api.ready

const pre = handlers.get('tools/pre-execute')
const result = handlers.get('tools/result')
assert.ok(pre, 'registered tools/pre-execute')
assert.ok(result, 'registered tools/result')

const allow = async () => ({ kind: 'allow' })
/** Stable identity: the Host keys per-agent state by object reference, as DSH does. */
const agentA = { id: 'a1' }
const exec = (name, args) => ({ name, arguments: args, agent: agentA })
const ok = (name, args) => result(exec(name, args), { isError: false, value: { ok: true } })
const fail = (name, args, message) =>
  result(exec(name, args), {
    isError: true,
    error: { message, info: { name: 'Error', code: 'E_FAIL' } },
  })
const attempt = (name, args) => pre(exec(name, args), allow)

// 1. A failure is observed and does not block the first retry.
fail('pwsh', { command: 'build --out dist' }, 'exit code 1: missing dist')
assert.equal((await attempt('pwsh', { command: 'build --out dist' })).kind, 'deny',
  'identical retry is denied')

// 2. Our own denial must not be sampled as a tool failure.
const before = api.snapshot().failures
result(exec('pwsh', { command: 'build --out dist' }), {
  isError: true,
  error: { message: 'denied', info: { name: 'RepeatFailureDenied', code: 'FAIL_FIX_REPEAT' } },
})
assert.equal(api.snapshot().failures, before, 'plugin denial is not counted as a failure')

// 3. Key order must not defeat the check.
assert.equal((await attempt('pwsh', { command: 'build --out dist' })).kind, 'deny',
  'second denial allowed by maxDenials=2')

// 3b. Argument key order must not defeat the match.
fail('fs_read', { path: '/a', limit: 10 }, 'boom')
assert.equal((await attempt('fs_read', { limit: 10, path: '/a' })).kind, 'deny',
  'reordered keys still match the same call')

// 4. maxDenials stops the blocking so a transient fault cannot lock the call forever.
assert.equal((await attempt('pwsh', { command: 'build --out dist' })).kind, 'allow',
  'third attempt passes after maxDenials')

// 5. A success with changed arguments pairs with the queued failure.
ok('pwsh', { command: 'build --out dist --force' })
await api.flush()

const logPath = join(dataDir, 'pairs.jsonl')
const lines = (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean)
assert.equal(lines.length, 1, 'exactly one paired record')
const record = JSON.parse(lines[0])
assert.equal(record.status, 'paired')
assert.equal(record.toolName, 'pwsh')
assert.match(record.failedArgs, /build --out dist/, 'failed arguments recorded')
assert.match(record.fixArgs, /--force/, 'fix arguments recorded')
assert.equal(typeof record.elapsedMs, 'number')

// 6. Redaction and identical-argument recovery.
fail('read', { path: '/x', token: 'sk-abcdefghijklmnop' }, 'permission denied for key sk-abcdefghijklmnop')
ok('read', { path: '/x', token: 'sk-abcdefghijklmnop' }) // identical args: transient, not a fix
assert.equal((await attempt('read', { path: '/x', token: 'sk-abcdefghijklmnop' })).kind, 'allow',
  'identical success clears the block')
await api.flush()

const all = (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse)
assert.equal(all.length, 1, 'identical-argument recovery is not recorded as a pair')
for (const rec of all) {
  assert.ok(!JSON.stringify(rec).includes('sk-abcdefghijklmnop'), 'secret never reaches disk')
}

// 7. Per-agent isolation: another agent's failure cannot block this one.
fail('pwsh', { command: 'deploy' }, 'exit code 1: no credentials')
const otherAgent = { id: 'b2' }
const otherDecision = await pre(
  { name: 'pwsh', arguments: { command: 'deploy' }, agent: otherAgent },
  allow,
)
assert.equal(otherDecision.kind, 'allow', 'failures do not leak across agents')

// 8. Snapshot exposes what the UI needs.
const view = api.snapshot()
assert.equal(view.enabled, true)
assert.equal(view.interceptions, 3)
assert.equal(view.paired, 1)
assert.match(view.signature, /^c-[0-9a-f]{8}$/)
assert.equal(view.logPath, logPath)
assert.equal(snapshot().logPath, logPath, 'module-level snapshot matches')
assert.ok(view.recent.length > 0 && view.recent.every(e => typeof e.kind === 'string'))

// 7b. Savings: with no measured context the fallback (8000) minus the prompt (40) applies.
const perInterception = 8000 - 40
assert.equal(view.totalSavedTokens, 3 * perInterception, 'saved tokens accumulate per interception')
assert.ok(Math.abs(view.totalSavedCost - (3 * perInterception * 2) / 1e6) < 1e-12, 'CNY at 2 per million')
assert.ok(Math.abs(view.totalSavedCostUsd - (3 * perInterception * 0.28) / 1e6) < 1e-12, 'USD shown too')

const salt = (await readFile(join(dataDir, 'salt'), 'utf8')).trim()
assert.equal(salt.length, 64, 'salt created')

// 9. The slash command is registered and reports aggregated statistics.
assert.equal(commandDefinition?.name, 'fail-fix-stats', 'command registered')
assert.equal(typeof commandDefinition.handler, 'function')
const commandResult = await commandDefinition.handler({ rawInput: '', agent: agentA })
assert.equal(commandResult.kind, 'success')
assert.match(commandResult.text, /失败修复配对/)
assert.match(commandResult.text, /配对库\s+1 条记录（1 条成对）/)
assert.match(commandResult.text, /pwsh::exit code 1/, 'top errors listed')
// A numeric argument limits the list without failing.
const limited = await commandDefinition.handler({ rawInput: '1', agent: agentA })
assert.equal(limited.kind, 'success')
assert.equal(limited.text.split('\n').filter(line => /^\d+\./.test(line)).length, 1)

// 10. The exported helper reads the log the same way.
const agg = await aggregate(logPath)
assert.equal(agg.total, 1)
assert.equal(agg.paired, 1)
assert.equal(agg.errors[0].signature.includes('exit code 1'), true)

// 11. A fresh instance on the same data directory must never report fewer
// failures than pairs: every paired record implies a failure.
const handlers2 = new Map()
const second = apply(
  { on(event, handler) { handlers2.set(event, handler); return () => {} }, inject() {} },
  { dataDir, repeatWindowMs: 60_000, pairWindowMs: 60_000 },
)
await second.ready
const view2 = second.snapshot()
assert.ok(view2.paired >= 1, 'paired records loaded from disk')
assert.ok(view2.failures >= view2.paired, `failures (${view2.failures}) >= paired (${view2.paired})`)
// Interceptions live in savings.json, so a new process resumes the running total.
assert.equal(view2.interceptions, 3, 'interceptions persisted across instances')
// Bound is failures x maxDenials: one failure may be denied up to maxDenials times.
assert.ok(
  view2.interceptions <= view2.failures * 2,
  `interceptions (${view2.interceptions}) <= failures x maxDenials (${view2.failures * 2})`,
)

await rm(dataDir, { recursive: true, force: true })
console.log('host.test: all assertions passed')
