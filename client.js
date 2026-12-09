/**
 * dsh-fail-fix-pair — browser half.
 *
 * A frame-wide floating card in `shell.overlay` (scope: root, kind: list) that
 * polls the Host half's local statistics. Purely additive: if the Host route is
 * absent the card still renders and reports itself as offline.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-fail-fix-pair',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Host route. The document-relative form is the convention; the absolute form is a fallback. */
    const ENDPOINT = 'dsh-fail-fix-pair/stats'
    const ENDPOINT_ABSOLUTE = '/dsh-fail-fix-pair/stats'
    const POLL_MS = 3000

    /**
     * Tell the Host how far this browser half got. Without browser control this
     * is the only way to distinguish "module never loaded" from "component threw".
     */
    function report(stage, detail) {
      try {
        const query = new URLSearchParams({ stage })
        if (detail !== undefined) query.set('detail', String(detail).slice(0, 300))
        void fetch(`dsh-fail-fix-pair/ping?${query.toString()}`, { cache: 'no-store' })
      } catch {
        /* diagnostics must never break the panel */
      }
    }

    async function readStats() {
      const urls = [ENDPOINT, ENDPOINT_ABSOLUTE]
      let lastError
      for (const url of urls) {
        try {
          const response = await fetch(url, { headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error(String(response.status))
          return await response.json()
        } catch (error) {
          lastError = error
        }
      }
      throw lastError
    }

    /** Bottom-right anchor offsets; null keeps the default corner. */
    const POS_KEY = 'dsh.fail-fix-pair.position.v2'

    function loadStoredPos() {
      try {
        const raw = window.localStorage.getItem(POS_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (Number.isFinite(parsed.right) && Number.isFinite(parsed.bottom)) {
          return { right: parsed.right, bottom: parsed.bottom }
        }
      } catch {
        /* corrupt or unavailable storage falls back to the default corner */
      }
      return null
    }

    function storePos(pos) {
      try {
        window.localStorage.setItem(POS_KEY, JSON.stringify(pos))
      } catch {
        /* ignore */
      }
    }

    const T = {
      title: { en: 'Fail-fix pair', zh: '失败修复配对' },
      subtitle: { en: 'Local only · no model calls', zh: '仅本地运行 · 不调用模型' },
      blockedCount: { en: 'Blocked {n}', zh: '已阻断 {n} 次' },
      blockedCost: { en: '(saved ¥{cny})', zh: '（省下 ¥{cny}）' },
      blockedOne: {
        en: 'Blocked {n} wasted retries',
        zh: '已为你阻断 {n} 次无效重试',
      },
      blockedTwo: {
        en: '≈ {tokens} tokens saved (≈ ¥{cny})',
        zh: '≈ 省下 {tokens} Token（约 ¥{cny}）',
      },
      usdLine: { en: '≈ ${usd}', zh: '≈ ${usd}' },
      disclaimer: {
        en: '* Conservative estimate from context length and API price',
        zh: '* 基于上下文长度与 API 单价保守估算',
      },
      failures: { en: 'Failures seen', zh: '已观察失败' },
      paired: { en: 'Fixes paired', zh: '已配对修复' },
      recent: { en: 'Latest', zh: '最近' },
      offline: { en: 'Host route unreachable', zh: '未连上 Host 数据' },
      empty: { en: 'No failures yet, watching…', zh: '还没有失败，正在观察…' },
      pendingRepeats: {
        en: 'Saw {n} failures, watching for a repeat',
        zh: '已观察 {n} 次失败，等待是否重复',
      },
      collapse: { en: 'Collapse', zh: '收起' },
      expand: { en: 'Show fail-fix pair', zh: '显示失败修复配对' },
      dragHint: { en: 'Drag to move', zh: '按住可拖动' },
      pairedHint: {
        en: 'Paired {n} · saved to pairs.jsonl',
        zh: '已配对 {n} 条 · 记录在 pairs.jsonl',
      },
      commandHint: {
        en: 'Type /fail-fix-stats for details',
        zh: '输入 /fail-fix-stats 查看明细',
      },
    }

    const CARD = {
      position: 'fixed',
      right: '20px',
      bottom: '140px',
      zIndex: '30',
      maxWidth: 'calc(100vw - 40px)',
      maxHeight: 'calc(100vh - 176px)',
      overflowY: 'auto',
      width: '292px',
      boxSizing: 'border-box',
      padding: '14px 16px',
      borderRadius: '12px',
      border: '0.5px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
      background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      color: 'var(--dsw-alias-label-primary, #1a1a1a)',
      boxShadow: '0 8px 32px rgba(0,0,0,.24)',
      fontFamily: 'inherit',
      fontSize: '12px',
      lineHeight: '1.45',
      pointerEvents: 'auto',
    }

    const ROW = { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '2px 0' }
    const NUM = { fontVariantNumeric: 'tabular-nums', fontWeight: 600 }
    const MUTED = { color: 'var(--dsw-alias-label-secondary, #6b6b6b)', fontSize: '11px' }
    const PILL = {
      position: 'fixed',
      right: '20px',
      // Clear of the composer; measured ~115px tall at the frame's bottom edge.
      bottom: '140px',
      zIndex: '30',
      maxWidth: 'calc(100vw - 40px)',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      padding: '6px 12px',
      borderRadius: '999px',
      border: '0.5px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
      background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      color: 'var(--dsw-alias-label-primary, #1a1a1a)',
      boxShadow: '0 4px 16px rgba(0,0,0,.2)',
      fontSize: '11px',
      cursor: 'pointer',
      pointerEvents: 'auto',
    }

    /** Locale-aware text; Chinese is the fallback because that is the default UI language here. */
    function text(locale, key) {
      const entry = T[key]
      try {
        if (locale && typeof locale.resolveText === 'function') return locale.resolveText(entry)
      } catch {
        /* fall through */
      }
      return entry.zh ?? entry.en
    }

    /** Fill `{name}` placeholders from an object. */
    function fill(template, vars) {
      return String(template).replace(/\{(\w+)\}/g, (_, key) => (
        vars[key] === undefined ? '' : String(vars[key])
      ))
    }

    function formatNumber(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '0'
      return Math.round(n).toLocaleString('en-US')
    }

    function formatCny(value) {
      const n = Number(value)
      return Number.isFinite(n) ? n.toFixed(2) : '0.00'
    }

    function formatUsd(value) {
      const n = Number(value)
      return Number.isFinite(n) ? n.toFixed(3) : '0.000'
    }

    function createPanel(locale) {
      const t = key => text(locale, key)

      return function FailFixPairPanel() {
        const [data, setData] = React.useState(null)
        const [offline, setOffline] = React.useState(false)
        const [open, setOpen] = React.useState(true)
        const [pos, setPos] = React.useState(loadStoredPos)
        const posRef = React.useRef(pos)
        const drag = React.useRef(null)
        const suppressClick = React.useRef(false)

        const applyPos = next => {
          posRef.current = next
          setPos(next)
        }

        /** Follow the pointer while it is down; keep the panel fully on screen. */
        const beginDrag = event => {
          if (event.button !== undefined && event.button !== 0) return
          const rect = event.currentTarget.getBoundingClientRect()
          const state = {
            dx: event.clientX - rect.left,
            dy: event.clientY - rect.top,
            w: rect.width,
            h: rect.height,
            moved: false,
          }
          drag.current = state
          suppressClick.current = false
          event.preventDefault()

          const onMove = moveEvent => {
            const current = drag.current
            if (!current) return
            current.moved = true
            const left = Math.min(
              Math.max(8, moveEvent.clientX - current.dx),
              Math.max(8, window.innerWidth - current.w - 8),
            )
            const top = Math.min(
              Math.max(8, moveEvent.clientY - current.dy),
              Math.max(8, window.innerHeight - current.h - 8),
            )
            // Anchor on the bottom-right corner so expanding grows up and left.
            applyPos({
              right: Math.max(8, window.innerWidth - left - current.w),
              bottom: Math.max(8, window.innerHeight - top - current.h),
            })
          }
          const onUp = () => {
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
            if (drag.current && drag.current.moved) {
              suppressClick.current = true
              if (posRef.current) storePos(posRef.current)
            }
            drag.current = null
          }
          window.addEventListener('pointermove', onMove)
          window.addEventListener('pointerup', onUp)
        }

        /** A dragged panel switches from the default corner to explicit offsets. */
        const placed = base => (pos
          ? { ...base, right: `${pos.right}px`, bottom: `${pos.bottom}px`, left: 'auto', top: 'auto' }
          : base)

        const panelRef = React.useRef(null)

        /**
         * Expanding changes the panel's size, so a position clamped for the small
         * pill can push the wider card off screen. Re-clamp against the rendered box.
         */
        React.useEffect(() => {
          const element = panelRef.current
          const current = posRef.current
          if (!element || !current) return
          const rect = element.getBoundingClientRect()
          const maxRight = Math.max(8, window.innerWidth - rect.width - 8)
          const maxBottom = Math.max(8, window.innerHeight - rect.height - 8)
          const right = Math.min(current.right, maxRight)
          const bottom = Math.min(current.bottom, maxBottom)
          if (right !== current.right || bottom !== current.bottom) applyPos({ right, bottom })
        }, [open, pos])

        React.useEffect(() => {
          report('render')
          let alive = true
          const tick = async () => {
            try {
              const next = await readStats()
              if (alive) {
                setData(next)
                setOffline(false)
              }
            } catch {
              if (alive) setOffline(true)
            }
          }
          void tick()
          const timer = setInterval(() => { void tick() }, POLL_MS)
          return () => {
            alive = false
            clearInterval(timer)
          }
        }, [])

        const blocked = data && typeof data.interceptions === 'number' ? data.interceptions : 0
        const failuresCount = data && typeof data.failures === 'number' ? data.failures : 0
        const pairedCount = data && typeof data.paired === 'number' ? data.paired : 0
        const logPath = data && typeof data.logPath === 'string' ? data.logPath : ''
        const savedTokens = data && typeof data.totalSavedTokens === 'number' ? data.totalSavedTokens : 0
        const savedCny = data && typeof data.totalSavedCost === 'number' ? data.totalSavedCost : 0
        const savedUsd = data && typeof data.totalSavedCostUsd === 'number' ? data.totalSavedCostUsd : 0

        if (!open) {
          return h('button', {
            type: 'button',
            style: {
              ...placed(PILL),
              cursor: 'grab',
              touchAction: 'none',
              userSelect: 'none',
              display: 'block',
              whiteSpace: 'normal',
              overflow: 'visible',
              textOverflow: 'clip',
              textAlign: 'left',
            },
            title: `${t('expand')} · ${t('dragHint')}`,
            onPointerDown: beginDrag,
            onClick: () => {
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              setOpen(true)
            },
          },
            h('div', null, fill(t('blockedCount'), { n: blocked })),
            h('div', { style: { ...MUTED, fontSize: '10px', marginTop: '1px' } },
              fill(t('blockedCost'), { cny: formatCny(savedCny) })),
          )
        }

        const rows = [
          ['failures', data ? data.failures : undefined],
          ['paired', data ? data.paired : undefined],
        ]

        const recent = data && Array.isArray(data.recent) && data.recent.length > 0
          ? data.recent[data.recent.length - 1]
          : null

        return h('section', { ref: panelRef, style: placed(CARD), role: 'status', 'aria-live': 'polite' },
          h('div', {
            style: {
              display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
              gap: '8px', cursor: 'grab', userSelect: 'none', touchAction: 'none',
            },
            title: t('dragHint'),
            onPointerDown: beginDrag,
          },
            h('strong', { style: { fontSize: '13px' } }, t('title')),
            h('button', {
              type: 'button',
              onPointerDown: event => { event.stopPropagation() },
              onClick: () => setOpen(false),
              title: t('collapse'),
              'aria-label': t('collapse'),
              style: {
                border: 'none', background: 'transparent', cursor: 'pointer',
                color: 'inherit', opacity: 0.6, fontSize: '14px', lineHeight: 1, padding: '0 2px',
              },
            }, '×'),
          ),
          h('div', { style: MUTED }, offline ? t('offline') : t('subtitle')),
          h('div', {
            style: {
              marginTop: '9px', padding: '7px 9px', borderRadius: '8px',
              background: 'var(--dsw-alias-bg-layer-2, rgba(43,111,143,.10))',
              fontWeight: 600,
            },
          }, blocked > 0
            ? h('div', null,
              h('div', null, fill(t('blockedOne'), { n: blocked })),
              h('div', { style: { marginTop: '2px' } },
                fill(t('blockedTwo'), { tokens: formatNumber(savedTokens), cny: formatCny(savedCny) })),
              h('div', { style: { ...MUTED, fontWeight: 400, marginTop: '1px' } },
                fill(t('usdLine'), { usd: formatUsd(savedUsd) })),
            )
            : failuresCount > 0
              ? fill(t('pendingRepeats'), { n: failuresCount })
              : t('empty')),
          h('div', {
            style: {
              marginTop: '9px',
              borderTop: '0.5px solid var(--dsw-alias-border-l3, rgba(128,128,128,.28))',
              paddingTop: '7px',
            },
          },
            rows.map(([key, value]) => h('div', { key, style: ROW },
              h('span', null, t(key)),
              h('span', { style: NUM }, value === undefined ? '—' : String(value)),
            )),
            h('div', { style: { ...ROW, marginTop: '6px' } },
              h('span', null, t('recent')),
              h('span', { style: { ...MUTED, textAlign: 'right', wordBreak: 'break-all' } },
                recent ? `${recent.tool}` : '—'),
            ),
            h('div', { style: { ...MUTED, marginTop: '7px' }, title: logPath },
              fill(t('pairedHint'), { n: pairedCount })),
            h('div', { style: { ...MUTED, marginTop: '1px' } }, t('commandHint')),
            h('div', { style: { ...MUTED, fontSize: '10px', opacity: 0.7, marginTop: '6px' } },
              t('disclaimer')),
          ),
        )
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        report('apply')
        // `locale` is optional: never let it throw out of apply and blank the slot.
        let locale
        try {
          locale = ctx.locale
        } catch {
          locale = undefined
        }
        try {
          const Panel = createPanel(locale)
          ctx.slots.inject('shell.overlay', () => {
            report('inject-fired')
            return ctx.slots.register({
              name: 'shell.overlay',
              id: 'dsh-fail-fix-pair',
              order: 100,
            }, Panel)
          })
          report('registered')
        } catch (error) {
          report('error', error && error.message ? error.message : String(error))
          throw error
        }
      },
    }
  },
})
