/**
 * dsh-fail-fix-pair — host half.
 *
 * Foreground: deny a tool call that repeats arguments which just failed.
 * Background: pair "failure signature -> corrected arguments" into a local JSONL.
 * No model calls. The only model-visible output is the one-line denial reason.
 */
import { createHash, randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-fail-fix-pair'
export const inject = ['tools']

/** Structured identity attached to our own denials, so they never re-enter the sample set. */
const DENY_CODE = 'FAIL_FIX_REPEAT'

const DEFAULTS = {
  /** Block a call whose arguments repeat a failure seen within this window. */
  repeatWindowMs: 5 * 60 * 1000,
  /** A later success may pair with a failure inside this window. */
  pairWindowMs: 30 * 60 * 1000,
  /** Stop blocking the same call after this many denials in one window. */
  maxDenials: 2,
  /** Upper bound on queued failures per agent. */
  maxPending: 200,
  /** Truncation for stored redacted text. */
  maxText: 500,
  /** Persist failures that never got paired (noisy; off by default). */
  recordUnpaired: false,
  /** CNY per million input tokens (V4.1-Flash list price used for the estimate). */
  cnyPerMillionTokens: 2,
  /** USD per million input tokens, for the secondary display. */
  usdPerMillionTokens: 0.28,
  /** Tokens the denial prompt itself costs; subtracted from every save. */
  denialTokenCost: 40,
  /** Context size assumed when the real one cannot be measured. */
  fallbackContextTokens: 8000,
  /** Upper bound for the estimated context; 0 disables the cap. */
  maxContextTokens: 32000,
  /** Override the data directory. */
  dataDir: '',
}

/* ------------------------------------------------------------------ *
 * Pure helpers
 * ------------------------------------------------------------------ */

/** Key-order independent serialization: the model may reorder arguments between retries. */
function canonical(value) {
  const seen = new WeakSet()
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v
    if (seen.has(v)) return '[circular]'
    seen.add(v)
    if (Array.isArray(v)) return v.map(walk)
    const src = /** @type {Record<string, unknown>} */ (v)
    const out = {}
    for (const k of Object.keys(src).sort()) out[k] = walk(src[k])
    return out
  }
  try {
    return JSON.stringify(walk(value)) ?? ''
  } catch {
    return String(value)
  }
}

/** Identity of a call. Never redacted: redaction collapses distinct arguments. */
function argsKey(args) {
  return createHash('sha256').update(canonical(args)).digest('hex').slice(0, 16)
}

/** Display/storage text. Redacted before it ever reaches disk. */
function redact(input, maxText) {
  if (input === null || input === undefined) return ''
  let s = typeof input === 'string' ? input : canonical(input)
  if (!s) return ''
  s = s.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted-token]')
  s = s.replace(/\b-u\s+\S+:\S+/g, '-u [redacted-cred]')
  s = s.replace(/(:\/\/)[^/@\s]+:[^/@\s]+@/g, '$1[redacted]@')
  s = s.replace(/\b(api[_-]?key|token|secret|password)\s*[=:]\s*\S+/gi, '$1=[redacted]')
  s = s.replace(/(\/\.(ssh|aws|netrc|npmrc|pypirc)\b[^\s]*)/gi, '[redacted-cred-path]')
  s = s.replace(
    /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/g,
    '[redacted-ip]',
  )
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  return s.length > maxText ? `${s.slice(0, maxText)}…` : s
}

/** Coarse signature used for grouping only; identity comes from argsKey. */
function errorSignature(toolName, message) {
  const firstLine = String(message ?? '').split('\n')[0] ?? ''
  const cleaned = firstLine
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '[time]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
  return `${toolName}::${cleaned}`
}

/**
 * Character-based token estimate, used only when no token meter is available.
 * Chinese character ≈ 1.5 tokens, English word ≈ 1.3 tokens.
 */
function estimateText(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  const cjkPattern = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g
  const cjk = text.match(cjkPattern)
  const cjkCount = cjk ? cjk.length : 0
  const rest = cjkCount > 0 ? text.replace(cjkPattern, ' ') : text
  const words = rest.trim() ? rest.trim().split(/\s+/).length : 0
  return Math.round(cjkCount * 1.5 + words * 1.3)
}

/** Sum the model-visible text and tool-call arguments of a message list. */
function estimateTokensFromMessages(messages) {
  let tokens = 0
  for (const message of messages ?? []) {
    for (const block of message?.content ?? []) {
      if (typeof block?.text === 'string') tokens += estimateText(block.text)
      else if (typeof block?.arguments === 'string') tokens += estimateText(block.arguments)
    }
  }
  return tokens
}

/* ------------------------------------------------------------------ *
 * Host state (module-scoped: one instance per Host process)
 * ------------------------------------------------------------------ */

/** @type {null | { snapshot: () => unknown }} */
let current = null

/** Snapshot for debugging and for the client bridge. */
export function snapshot() {
  return current?.snapshot() ?? null
}

/** Default data directory, shared by the plugin, the helper, and tests. */
export function defaultDataDir() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'dsh-fail-fix-pair')
}

/**
 * Aggregate a pairs log into per-signature counts.
 * Reads the log rather than memory, so it also reports records written by earlier processes.
 * @param {string} [logPath] - log to read; defaults to the standard data directory.
 */
export async function aggregate(logPath = join(defaultDataDir(), 'pairs.jsonl')) {
  const text = await readFile(logPath, 'utf8').catch(() => '')
  /** @type {Map<string, { count: number, paired: number }>} */
  const grouped = new Map()
  let total = 0
  let paired = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue // skip a corrupt line instead of failing the whole report
    }
    total += 1
    const isPaired = record.status === 'paired'
    if (isPaired) paired += 1
    const entry = grouped.get(record.errorSignature) ?? { count: 0, paired: 0 }
    entry.count += 1
    if (isPaired) entry.paired += 1
    grouped.set(record.errorSignature, entry)
  }
  return {
    logPath,
    total,
    paired,
    errors: [...grouped.entries()]
      .map(([signature, counts]) => ({ signature, ...counts }))
      .sort((a, b) => b.count - a.count),
  }
}

/* ------------------------------------------------------------------ *
 * Plugin
 * ------------------------------------------------------------------ */

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config }
  const baseDir = cfg.dataDir || defaultDataDir()
  const logFile = join(baseDir, 'pairs.jsonl')
  const saltFile = join(baseDir, 'salt')
  const identityFile = join(baseDir, 'identity.json')
  const savingsFile = join(baseDir, 'savings.json')

  const stats = {
    interceptions: 0,
    failures: 0,
    paired: 0,
    records: 0,
    savedTokens: 0,
    signature: '',
    startedAt: new Date().toISOString(),
    /** What the browser half reported: proves whether the client module loaded and rendered. */
    /** @type {Array<{ at: string, stage: string, detail: string }>} */
    clientReports: [],
    /** @type {Array<{ at: string, kind: string, tool: string, detail?: string }>} */
    recent: [],
  }

  function noteClient(stage, detail) {
    stats.clientReports.push({ at: new Date().toISOString(), stage, detail })
    if (stats.clientReports.length > 20) stats.clientReports.shift()
  }

  /**
   * Records written by earlier processes, so the card and the command agree.
   * Loaded before any session write can land, then combined with live counters.
   */
  const baseline = { records: 0, paired: 0 }
  async function loadBaseline() {
    try {
      const text = await readFile(logFile, 'utf8')
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try {
          const record = JSON.parse(line)
          baseline.records += 1
          if (record.status === 'paired') baseline.paired += 1
        } catch {
          /* skip a corrupt line */
        }
      }
    } catch {
      /* first run */
    }
  }
  const baselineReady = loadBaseline()

  /** Per-agent cache: `measure()` walks the whole surface, so reuse it within a step. */
  const agentContextCache = new WeakMap()

  /**
   * Tokens a repeated request would resend, measured when possible.
   * Preference: the mounted token meter, then a character estimate of the
   * model-visible messages, then the configured default.
   */
  function measureContextTokens(agent) {
    const session = agent && typeof agent === 'object' ? agent.session : undefined
    if (!session) return 0
    if (typeof agent === 'object' && agent !== null) {
      const cached = agentContextCache.get(agent)
      if (cached && Date.now() - cached.at < 1000) return cached.value
    }

    let value = 0
    try {
      // `tokenMeter` is mounted by dsh-base; optional, so look it up defensively.
      const meter = typeof ctx.get === 'function' ? ctx.get('tokenMeter') : undefined
      if (meter && typeof meter.measure === 'function') {
        const measured = Number(meter.measure(session).totalTokens)
        if (Number.isFinite(measured) && measured > 0) value = Math.round(measured)
      }
    } catch {
      /* fall through to the character estimate */
    }
    if (value === 0) {
      try {
        if (typeof session.deriveMessages === 'function') {
          value = estimateTokensFromMessages(session.deriveMessages())
        }
      } catch {
        /* fall through to the configured default */
      }
    }
    if (typeof agent === 'object' && agent !== null) {
      agentContextCache.set(agent, { at: Date.now(), value })
    }
    return value
  }
  const contextTokensFor = measureContextTokens

  /** Cumulative totals from earlier processes, so the card does not reset on restart. */
  const savings = { interceptions: 0, savedTokens: 0, failures: 0 }
  async function loadSavings() {
    try {
      const raw = JSON.parse(await readFile(savingsFile, 'utf8'))
      if (Number.isFinite(raw.interceptions)) savings.interceptions = raw.interceptions
      if (Number.isFinite(raw.savedTokens)) savings.savedTokens = raw.savedTokens
      if (Number.isFinite(raw.failures)) savings.failures = raw.failures
    } catch {
      /* first run */
    }
  }
  // Every paired record implies a failure, so the persisted log is a floor for the
  // historical failure count. Without this, a restart showed failures < paired.
  const savingsReady = (async () => {
    await Promise.all([loadSavings(), baselineReady])
    if (savings.failures < baseline.paired) savings.failures = baseline.paired
  })()

  /** Per-interception saving: the context a retry would resend, minus our own prompt. */
  function savedTokensPerInterception(agent) {
    const measured = contextTokensFor(agent)
    const raw = measured > 0 ? measured : cfg.fallbackContextTokens
    // A request cannot exceed the model's window, so cap the estimate: without this a
    // long session inflates one interception into hundreds of thousands of tokens.
    const context = cfg.maxContextTokens > 0 ? Math.min(raw, cfg.maxContextTokens) : raw
    return Math.max(0, Math.round(context - cfg.denialTokenCost))
  }

  function saveSavings() {
    writeChain = writeChain.then(async () => {
      try {
        await savingsReady
        await mkdir(baseDir, { recursive: true })
        await writeFile(savingsFile, JSON.stringify({
          interceptions: savings.interceptions + stats.interceptions,
          savedTokens: savings.savedTokens + stats.savedTokens,
          failures: savings.failures + stats.failures,
        }), { mode: 0o600 })
      } catch {
        /* savings must never disturb the session */
      }
    })
    return writeChain
  }

  function note(kind, tool, detail) {
    stats.recent.push({ at: new Date().toISOString(), kind, tool, ...(detail ? { detail } : {}) })
    if (stats.recent.length > 12) stats.recent.shift()
  }

  // ---------- identity ----------
  let saltPromise = null
  function getSalt() {
    saltPromise ??= (async () => {
      try {
        const existing = (await readFile(saltFile, 'utf8')).trim()
        if (existing.length >= 32) return existing
      } catch {
        /* fall through and create */
      }
      const salt = randomBytes(32).toString('hex')
      await mkdir(baseDir, { recursive: true })
      try {
        // `wx` fails when a concurrent caller won the race; re-read that salt instead.
        await writeFile(saltFile, salt, { mode: 0o600, flag: 'wx' })
        return salt
      } catch (error) {
        if (error && error.code === 'EEXIST') return (await readFile(saltFile, 'utf8')).trim()
        throw error
      }
    })()
    return saltPromise
  }

  async function ensureIdentity() {
    if (stats.signature) return stats.signature
    const salt = await getSalt()
    const label = process.env.DSH_CONTRIBUTOR_LABEL ?? process.env.DSH_HOME ?? 'local'
    stats.signature = `c-${createHash('sha256')
      .update(`${salt}:${label}`)
      .digest('hex')
      .slice(0, 8)}`
    // The log is the source of truth; identity.json only records first sighting.
    try {
      await readFile(identityFile, 'utf8')
    } catch {
      await mkdir(baseDir, { recursive: true })
      await writeFile(
        identityFile,
        JSON.stringify({ signature: stats.signature, firstSeen: stats.startedAt }, null, 2),
        { mode: 0o600 },
      )
    }
    return stats.signature
  }

  // ---------- persistence (serialized: one append at a time) ----------
  let writeChain = Promise.resolve()
  function persist(record) {
    writeChain = writeChain.then(async () => {
      try {
        await baselineReady // never append before the historical baseline is read
        await ensureIdentity()
        await mkdir(baseDir, { recursive: true })
        await appendFile(logFile, `${JSON.stringify(record)}\n`)
        stats.records += 1
        return true
      } catch {
        return false // writing must never disturb the session
      }
    })
    return writeChain
  }

  // ---------- per-agent state ----------
  const agentStates = new WeakMap()
  let anonymousState = null
  function stateFor(agent) {
    if (typeof agent !== 'object' || agent === null) {
      anonymousState ??= { recent: new Map(), pending: [] }
      return anonymousState
    }
    let state = agentStates.get(agent)
    if (!state) {
      state = { recent: new Map(), pending: [] }
      agentStates.set(agent, state)
    }
    return state
  }

  /** Drop queued failures whose pairing window closed; keep memory bounded. */
  function expirePending(state) {
    const now = Date.now()
    while (state.pending.length > 0 && now - state.pending[0].ts > cfg.pairWindowMs) {
      const oldest = state.pending.shift()
      if (cfg.recordUnpaired) {
        void persist({
          ts: new Date(oldest.ts).toISOString(),
          status: 'unpaired',
          toolName: oldest.toolName,
          errorSignature: oldest.signature,
          errorMessage: oldest.errorMessage,
          failedArgs: oldest.failedArgs,
          fixArgs: null,
          elapsedMs: null,
        })
      }
    }
    while (state.pending.length > cfg.maxPending) state.pending.shift()
  }

  // ---------- layer 2: foreground interception ----------
  ctx.on('tools/pre-execute', async (exec, next) => {
    try {
      const state = stateFor(exec.agent)
      const hit = state.recent.get(argsKey(exec.arguments))
      if (hit && Date.now() - hit.ts <= cfg.repeatWindowMs && hit.denied < cfg.maxDenials) {
        hit.denied += 1
        stats.interceptions += 1
        stats.savedTokens += savedTokensPerInterception(exec.agent)
        void saveSavings()
        note('intercepted', String(exec.name ?? '?'), hit.signature)
        return {
          kind: 'deny',
          reason:
            'This exact call just failed. Do not retry it unchanged: check the preconditions, '
            + 'adjust the arguments, or use a different tool.',
          // Tagged so layer 3 can exclude our own denial from the sample set.
          info: { name: 'RepeatFailureDenied', code: DENY_CODE },
        }
      }
      return next()
    } catch {
      return next() // a broken hook must never block the session
    }
  })

  // ---------- layer 3: observe outcomes, pair, persist ----------
  ctx.on('tools/result', (exec, result) => {
    try {
      if (result.error?.info?.code === DENY_CODE) return // our own denial, not a sample

      const state = stateFor(exec.agent)
      const key = argsKey(exec.arguments)
      const toolName = String(exec.name ?? '?')
      const now = Date.now()

      if (result.isError) {
        const message = redact(String(result.error?.message ?? ''), cfg.maxText)
        const signature = errorSignature(toolName, message)
        stats.failures += 1
        void saveSavings()
        state.recent.set(key, { signature, denied: 0, ts: now })
        state.pending.push({
          toolName,
          argsKey: key,
          failedArgs: redact(exec.arguments, cfg.maxText),
          errorMessage: message,
          signature,
          ts: now,
        })
        expirePending(state)
        note('failed', toolName, signature)
        return
      }

      // The identical call succeeded: it was transient, stop blocking it.
      state.recent.delete(key)

      // Most recent unresolved failure of the same tool whose arguments changed.
      for (let i = state.pending.length - 1; i >= 0; i -= 1) {
        const pending = state.pending[i]
        if (pending.toolName !== toolName) continue
        if (now - pending.ts > cfg.pairWindowMs) continue
        if (pending.argsKey === key) continue // unchanged arguments are not a fix

        state.pending.splice(i, 1)
        stats.paired += 1
        note('paired', toolName, pending.signature)
        void persist({
          ts: new Date(pending.ts).toISOString(),
          status: 'paired',
          toolName,
          errorSignature: pending.signature,
          errorMessage: pending.errorMessage,
          failedArgs: pending.failedArgs,
          fixArgs: redact(exec.arguments, cfg.maxText),
          elapsedMs: now - pending.ts,
          matchKind: 'same-tool-next-different-args',
        })
        break
      }
    } catch {
      /* observation must never break a tool result */
    }
  })

  const ready = Promise.all([ensureIdentity(), baselineReady, savingsReady])
  void ready

  const api = {
    /** Resolves when the contributor signature exists. */
    ready,
    /** Resolves when every queued record has been appended. */
    flush() {
      return writeChain
    },
    snapshot() {
      const totalSavedTokens = savings.savedTokens + stats.savedTokens
      return {
        enabled: true,
        logPath: logFile,
        startedAt: stats.startedAt,
        interceptions: savings.interceptions + stats.interceptions,
        failures: savings.failures + stats.failures,
        paired: baseline.paired + stats.paired,
        records: baseline.records + stats.records,
        totalSavedTokens,
        totalSavedCost: (totalSavedTokens * cfg.cnyPerMillionTokens) / 1e6,
        totalSavedCostUsd: (totalSavedTokens * cfg.usdPerMillionTokens) / 1e6,
        signature: stats.signature,
        clientReports: stats.clientReports.slice(-10),
        recent: stats.recent.slice(-5),
      }
    },
  }
  current = api

  // ---------- optional: localhost route for the floating card ----------
  // Optional service: without a web server the plugin still intercepts and records.
  try {
    ctx.inject(['webServer'], (child) => {
      child.effect(() => child.webServer.register({
        kind: 'exact',
        path: '/dsh-fail-fix-pair/stats',
        handler: (_request, response) => {
          try {
            response.writeHead(200, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            response.end(JSON.stringify(api.snapshot()))
          } catch {
            try {
              response.destroy()
            } catch {
              /* ignore */
            }
          }
        },
      }))
      // Self-report channel: the browser half says how far it got, so a blank
      // slot is diagnosable without a console.
      child.effect(() => child.webServer.register({
        kind: 'exact',
        path: '/dsh-fail-fix-pair/ping',
        handler: (request, response) => {
          try {
            const url = new URL(String(request.url ?? '/'), 'http://localhost')
            noteClient(
              String(url.searchParams.get('stage') ?? 'unknown').slice(0, 40),
              String(url.searchParams.get('detail') ?? '').slice(0, 300),
            )
          } catch {
            /* ignore malformed pings */
          }
          response.writeHead(204, { 'cache-control': 'no-store' })
          response.end()
        },
      }))
    })
  } catch {
    /* no web server in this composition: the card reports itself offline */
  }

  // ---------- optional: human slash command ----------
  // A command result renders outside model history, so /fail-fix-stats costs no tokens.
  try {
    ctx.inject(['commands'], (child) => {
      child.effect(() => child.commands.register({
        name: 'fail-fix-stats',
        description: 'Show local fail-to-fix pair statistics',
        input: { hint: '[top N]' },
        handler: async (invocation) => {
          try {
            const requested = Number.parseInt(String(invocation.rawInput ?? '').trim(), 10)
            const top = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 20) : 5
            const report = await aggregate(logFile)
            const view = api.snapshot()
            const lines = [
              '失败修复配对 · 本地统计',
              '',
              `本次会话  已阻断 ${view.interceptions} · 已观察失败 ${view.failures}`,
              `节省估算  ${view.totalSavedTokens.toLocaleString('en-US')} Token `
                + `≈ ¥${view.totalSavedCost.toFixed(2)}（$${view.totalSavedCostUsd.toFixed(3)}）`,
              `配对库    ${report.total} 条记录（${report.paired} 条成对）`,
              `文件      ${report.logPath}`,
            ]
            if (report.errors.length > 0) {
              const shown = Math.min(top, report.errors.length)
              lines.push('', `出现最多的错误（前 ${shown}）`)
              report.errors.slice(0, top).forEach((entry, index) => {
                const signature = entry.signature.length > 96
                  ? `${entry.signature.slice(0, 96)}…`
                  : entry.signature
                lines.push(`${index + 1}. ${signature} — ${entry.count} 次（${entry.paired} 次已配对）`)
              })
            } else {
              lines.push('', '还没有记录：先让一次工具调用失败，再用相同参数重试。')
            }
            return { kind: 'success', text: lines.join('\n') }
          } catch (error) {
            return {
              kind: 'error',
              text: `读取统计失败：${error && error.message ? error.message : String(error)}`,
            }
          }
        },
      }))
    })
  } catch {
    /* no command surface in this composition */
  }

  return api
}
