/**
 * Browser half of dsh-favicon-status.
 *
 * Mirrors Session status onto the browser tab — the favicon and a title prefix:
 *   red     — a Session's latest turn broke and you have not opened it since
 *   yellow  — a Session waits on you (approval, question, plan review)
 *   green   — a Session finished successfully while you were elsewhere
 *   loading — Sessions (or their subagents) are running and none of the above applies
 *   idle    — the original favicon and title, restored untouched
 * Priority: red > yellow > green > loading > idle.
 *
 * Title layering is ported from @climber47/dsh-tab-status: the built-in layout
 * plugin keeps writing "<session> — DeepSeek Harness"; this plugin only layers
 * its own prefix on top and re-applies it after any foreign write.
 */
window.__ModuleLoader__.load({
  id: 'dsh-favicon-status',
  factory(require) {
    const PROJECTION_KEY = 'faviconTurnOutcome'
    const STORAGE_KEY = 'dsh-favicon-status.ack.v1'
    const LINK_ID = 'dsh-favicon-status'
    const NS = 'dsh-favicon-status'
    const SIZE = 64
    const FRAME_MS = 120
    const FRAMES = 12
    /** Theme token and fallback per state. */
    const COLORS = {
      red: ['--dsw-alias-state-error-primary', '#e5484d'],
      yellow: ['--dsw-alias-state-warn-primary', '#f5b301'],
      green: ['--dsw-alias-state-success-primary', '#30a46c'],
      loading: ['--dsw-alias-brand-primary', '#3e8cf0'],
    }
    const SYMBOL = { red: '\u2715 ', yellow: '\u26a0 ', green: '\u2713 ', loading: '\u25cf ' }
    const SEPARATOR = ' \u00b7 '
    const WORDS = {
      en: {
        red: 'Failed', yellow: 'Waiting', green: 'Done', loading: 'Running',
        'failed.unknown': 'turn ended with an error',
        'failed.interrupted': 'interrupted before finishing',
        'failed.signedOut': 'signed out mid-turn',
        'failed.generic': 'failed',
        'failed.aria': 'Latest turn failed: {reason}',
        'failed.badge': 'Failed Sessions: {n}',
      },
      vi: {
        red: 'Lỗi', yellow: 'Chờ bạn', green: 'Xong', loading: 'Đang chạy',
        'failed.unknown': 'lượt chạy gần nhất bị lỗi',
        'failed.interrupted': 'bị ngắt giữa chừng',
        'failed.signedOut': 'phiên đăng nhập đã hết giữa lượt chạy',
        'failed.generic': 'gặp lỗi',
        'failed.aria': 'Lượt chạy gần nhất bị lỗi: {reason}',
        'failed.badge': 'Phiên bị lỗi: {n}',
      },
      'zh-CN': {
        red: '出错', yellow: '待处理', green: '已完成', loading: '进行中',
        'failed.unknown': '最后一轮出错',
        'failed.interrupted': '运行中途中断',
        'failed.signedOut': '运行中登录失效',
        'failed.generic': '失败',
        'failed.aria': '最后一轮失败：{reason}',
        'failed.badge': '失败的会话：{n}',
      },
    }
    // DSH's built-in Chinese id is `zh`; `zh-CN` stays for older clients.
    WORDS.zh = WORDS['zh-CN']

    // ---------- pure state ----------

    /** Ids of every Session some listed Session records as its subagent child. */
    function subagentIds(list) {
      const ids = new Set()
      for (const projection of Object.values(list.projectionsBySession ?? {})) {
        const children = projection?.values?.subagentCatalog
        if (!Array.isArray(children)) continue
        for (const child of children) {
          if (child !== null && typeof child === 'object' && typeof child.id === 'string') ids.add(child.id)
        }
      }
      return ids
    }

    /**
     * Whether a row is a main (user-facing, top-level) Session. Subagents, side
     * conversations, and any Session a parent catalogs as its child are not.
     */
    function isMainSession(row, children) {
      return row !== undefined && !row.blank
        // Any origin ('subagent', 'side', or a future kind) marks a non-main Session on purpose.
        && row.origin === undefined && row.parentId === undefined
        && !children.has(row.id)
    }

    /** Main, non-blank, non-archived Sessions that the Host lists. */
    function visibleSessions(list, archivedIds, children = subagentIds(list)) {
      const out = []
      for (const id of list.ids ?? []) {
        if (archivedIds?.has(id)) continue
        const row = list.byId?.[id]
        if (!isMainSession(row, children)) continue
        out.push(row)
      }
      return out
    }

    function outcomeOf(list, id) {
      const value = list.projectionsBySession?.[id]?.values?.[PROJECTION_KEY]
      return value !== null && typeof value === 'object' && Number.isSafeInteger(value.seq) ? value : null
    }

    /**
     * Whether a Session's latest turn still counts as a failure for it.
     * @param outcome - projected `{ seq, code }` or null.
     * @param running - whether this Session itself is running a retry.
     * @param ackSeq - failure seq this browser already acknowledged.
     */
    function isFailed(outcome, running, ackSeq) {
      return outcome !== null && !running && (ackSeq ?? -1) < outcome.seq
    }

    /** Sentence for a failure code, in the active locale. */
    function failureText(code, t) {
      if (code === 'UNKNOWN') return t('failed.unknown')
      if (code === 'INTERRUPTED') return t('failed.interrupted')
      if (code === 'ACCOUNT_SIGNED_OUT') return t('failed.signedOut')
      return `${t('failed.generic')} (${code})`
    }

    function isOpenInMainView(row) {
      return (row.retainedBy?.mainView ?? 0) > 0
    }

    function runningOf(list, statuses, id) {
      return statuses.get(id)?.running ?? list.byId?.[id]?.running ?? false
    }

    /** Whether the Session or any of its direct subagents is running. */
    function isWorking(list, statuses, id) {
      if (runningOf(list, statuses, id)) return true
      const children = list.projectionsBySession?.[id]?.values?.subagentCatalog
      if (!Array.isArray(children)) return false
      return children.some(child => child !== null && typeof child === 'object' && runningOf(list, statuses, child.id))
    }

    /**
     * Derive the tab state and the acknowledgements to record.
     * @param list - Session list snapshot.
     * @param statuses - unified Session status map.
     * @param acks - Session id → acknowledged failure seq.
     * @param archivedIds - optional Set of archived Session ids to exclude.
     * @returns `{ kind, counts, ack }`, where `ack` lists failures the user is looking at now.
     */
    function summarize(list, statuses, acks, archivedIds) {
      const counts = { red: 0, yellow: 0, green: 0, loading: 0 }
      const ack = []
      const children = subagentIds(list)
      for (const row of visibleSessions(list, archivedIds, children)) {
        const status = statuses.get(row.id)
        const outcome = outcomeOf(list, row.id)
        const working = isWorking(list, statuses, row.id)
        const ownRunning = runningOf(list, statuses, row.id)
        let broken = false
        if (isFailed(outcome, ownRunning, acks[row.id])) {
          if (isOpenInMainView(row)) ack.push([row.id, outcome.seq])
          else broken = true
        }
        if (broken) counts.red++
        else if (status?.pendingInteraction !== undefined) counts.yellow++
        else if (status?.completionUnread === true && outcome === null) counts.green++
        if (working) counts.loading++
      }
      if (archivedIds !== undefined) {
        for (const id of archivedIds) {
          const row = list.byId?.[id]
          if (!isMainSession(row, children) || !isOpenInMainView(row)) continue
          const outcome = outcomeOf(list, row.id)
          if (isFailed(outcome, runningOf(list, statuses, row.id), acks[row.id])) {
            ack.push([row.id, outcome.seq])
          }
        }
      }
      const kind = counts.red > 0 ? 'red'
        : counts.yellow > 0 ? 'yellow'
          : counts.green > 0 ? 'green'
            : counts.loading > 0 ? 'loading'
              : 'idle'
      return { kind, counts, ack }
    }

    /**
     * Failure marks for the Session list, keyed by Session id.
     * Only main, non-archived, non-running rows whose outcome is newer than the
     * acknowledgement carry a mark. Never acknowledges anything: the tab summary
     * owns that, so both surfaces clear together.
     */
    function failedRows(list, statuses, acks, archivedIds) {
      const marks = new Map()
      for (const row of visibleSessions(list, archivedIds)) {
        const outcome = outcomeOf(list, row.id)
        if (!isFailed(outcome, runningOf(list, statuses, row.id), acks[row.id])) continue
        marks.set(row.id, { seq: outcome.seq, code: outcome.code })
      }
      return marks
    }

    /** Count shown inside the favicon dot; a lone Session or the spinner shows none. */
    function countFor(summary) {
      const n = summary.kind === 'loading' || summary.kind === 'idle' ? 0 : summary.counts[summary.kind]
      return n > 9 ? '9+' : n > 1 ? String(n) : ''
    }

    /**
     * Count shown by the sidebar toggle badge. Unlike the favicon, a lone
     * failure still shows a number: inside the page there is room for it, and
     * "1" is the answer to "which Session broke?".
     * @param {number} n - number of unacknowledged failures.
     * @returns {string} '' for none, '9+' above nine, the count otherwise.
     */
    function badgeText(n) {
      return n <= 0 ? '' : n > 9 ? '9+' : String(n)
    }

    /**
     * Title prefix, e.g. `⚠ 2 Waiting · `. A single running Session writes no number.
     * @param summary - result of summarize.
     * @param word - localized state word.
     */
    function prefixOf(summary, word) {
      if (summary.kind === 'idle') return ''
      const n = summary.counts[summary.kind]
      const count = summary.kind === 'loading' && n <= 1 ? '' : `${n} `
      return SYMBOL[summary.kind] + count + word + SEPARATOR
    }

    // ---------- row marks ----------

    /**
     * Observable map Session id → `{ seq, code }` for the sidebar seats. It
     * notifies only when the contents change, so an unrelated status update
     * does not re-render every row.
     */
    function createRowMarks() {
      let current = new Map()
      const listeners = new Set()

      const same = (a, b) => {
        if (a.size !== b.size) return false
        for (const [id, mark] of a) {
          const other = b.get(id)
          if (other === undefined || other.seq !== mark.seq || other.code !== mark.code) return false
        }
        return true
      }

      return {
        getSnapshot: () => current,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        publish(next) {
          if (same(current, next)) return
          current = next
          for (const fn of listeners) fn()
        },
      }
    }

    // ---------- acknowledgement storage ----------

    function readAcks() {
      try {
        const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
        if (raw == null) return null
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }

    function writeAcks(acks) {
      try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(acks)) } catch { /* storage unavailable */ }
    }

    // ---------- title layering ----------

    function createTitle() {
      let desired = ''
      let applied = ''
      let observer = null

      function base(title) {
        return applied !== '' && title.startsWith(applied) ? title.slice(applied.length) : title
      }

      function sync() {
        const seen = document.title
        const next = desired + base(seen)
        applied = desired
        // Writing only on change keeps the observer from re-triggering itself.
        if (seen !== next) document.title = next
      }

      return {
        set(prefix) {
          if (prefix === desired && document.title.startsWith(prefix)) return
          desired = prefix
          sync()
        },
        watch() {
          const element = document.querySelector('title')
          observer = new MutationObserver(sync)
          observer.observe(element ?? document.head, { childList: true, characterData: true, subtree: true })
        },
        dispose() {
          observer?.disconnect()
          observer = null
          desired = ''
          sync()
          applied = ''
        },
      }
    }

    // ---------- drawing ----------

    let baseImage = null
    let baseHref = ''

    function isDark() {
      return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches === true
    }

    function colorOf(kind) {
      const [token, fallback] = COLORS[kind]
      try {
        const value = getComputedStyle(document.body).getPropertyValue(token).trim()
        return value === '' ? fallback : value
      } catch {
        return fallback
      }
    }

    function pickOriginalHref(links) {
      const match = links.find(link => {
        const media = link.getAttribute('media')
        return media === null || globalThis.matchMedia?.(media).matches !== false
      })
      return (match ?? links[0])?.href ?? (isDark() ? '/favicon-dark.svg' : '/favicon.svg')
    }

    function loadBase(href, onReady) {
      if (href === baseHref) return
      baseHref = href
      baseImage = null
      const image = new Image()
      image.onload = () => { if (baseHref === href) { baseImage = image; onReady() } }
      image.src = href
    }

    function draw(kind, label, frame) {
      const canvas = document.createElement('canvas')
      canvas.width = SIZE
      canvas.height = SIZE
      const c = canvas.getContext('2d')
      if (c === null) return null
      const color = colorOf(kind)
      if (kind === 'loading') {
        if (baseImage !== null) {
          try { c.drawImage(baseImage, 12, 12, 40, 40) } catch { /* undecodable */ }
        }
        c.lineWidth = 7
        c.lineCap = 'round'
        c.strokeStyle = 'rgba(128,128,128,.25)'
        c.beginPath(); c.arc(32, 32, 27, 0, Math.PI * 2); c.stroke()
        const start = (frame / FRAMES) * Math.PI * 2 - Math.PI / 2
        c.strokeStyle = color
        c.beginPath(); c.arc(32, 32, 27, start, start + Math.PI * 0.6); c.stroke()
      } else {
        if (baseImage !== null) {
          try { c.drawImage(baseImage, 0, 0, SIZE, SIZE) } catch { /* undecodable */ }
        }
        const r = label === '' ? 15 : 19
        const x = SIZE - r - 1
        const y = SIZE - r - 1
        c.beginPath(); c.arc(x, y, r + 3, 0, Math.PI * 2)
        c.fillStyle = isDark() ? '#1c1c1e' : '#ffffff'
        c.fill()
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2)
        c.fillStyle = color
        c.fill()
        if (label !== '') {
          c.fillStyle = kind === 'yellow' ? '#1c1c1e' : '#ffffff'
          c.font = `bold ${label.length > 1 ? 18 : 24}px system-ui, sans-serif`
          c.textAlign = 'center'
          c.textBaseline = 'middle'
          c.fillText(label, x, y + 1)
        }
      }
      try { return canvas.toDataURL('image/png') } catch { return null }
    }

    // ---------- favicon ownership ----------

    function createPainter() {
      let detached = null
      let link = null
      let timer
      let frame = 0
      let current = { kind: 'idle', label: '' }

      function originals() {
        return [...document.querySelectorAll('link[rel~="icon"]')].filter(el => el.id !== LINK_ID)
      }

      function takeOver() {
        if (link !== null) return
        detached = originals().map(el => ({ el, parent: el.parentNode, next: el.nextSibling }))
        loadBase(pickOriginalHref(detached.map(d => d.el)), () => repaint())
        for (const d of detached) d.el.remove()
        link = document.createElement('link')
        link.id = LINK_ID
        link.rel = 'icon'
        link.type = 'image/png'
        document.head.appendChild(link)
      }

      function stopTimer() {
        if (timer !== undefined) { clearInterval(timer); timer = undefined }
      }

      function release() {
        stopTimer()
        current = { kind: 'idle', label: '' }
        if (link === null) return
        link.remove()
        link = null
        for (const d of detached ?? []) {
          if (d.parent === null) continue
          d.parent.insertBefore(d.el, d.next !== null && d.next.parentNode === d.parent ? d.next : null)
        }
        detached = null
      }

      function repaint() {
        if (link === null || current.kind === 'idle') return
        const url = draw(current.kind, current.label, frame)
        if (url !== null) link.href = url
      }

      function show(kind, label) {
        if (kind === current.kind && label === current.label) return
        if (kind === 'idle') { release(); return }
        current = { kind, label }
        takeOver()
        if (kind === 'loading') {
          if (timer === undefined) timer = setInterval(() => { frame = (frame + 1) % FRAMES; repaint() }, FRAME_MS)
        } else {
          stopTimer()
        }
        repaint()
      }

      /** Redraw after colors or the base mark changed. */
      function refresh() {
        const { kind, label } = current
        release()
        baseHref = ''
        show(kind, label)
      }

      return { show, release, repaint, refresh }
    }

    // ---------- sidebar seats ----------

    /**
     * Build the two Session-row seats. React arrives through the module loader,
     * so it is read only when the seats are actually registered.
     */
    function createFailedSeat(React) {
      const h = React.createElement
      const errorColor = 'var(--dsw-alias-state-error-primary, #e5484d)'
      const tertiaryColor = 'var(--dsw-alias-label-tertiary, #8a8a90)'

      /** This row's mark, or undefined when it is clean or already acknowledged. */
      function useMark(marks, sessionId) {
        const read = () => marks.getSnapshot().get(sessionId)
        return React.useSyncExternalStore(marks.subscribe, read, read)
      }

      function dot(size) {
        return h('span', {
          'aria-hidden': true,
          style: {
            flex: 'none',
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: '50%',
            background: errorColor,
          },
        })
      }

      /** Round "!" glyph: the mark says failure without relying on colour alone. */
      function alertIcon(size) {
        return h('span', {
          'aria-hidden': true,
          style: {
            flex: 'none',
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: '50%',
            background: errorColor,
            color: '#ffffff',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: `${size - 5}px`,
            fontWeight: 700,
            lineHeight: 1,
          },
        }, '!')
      }

      /**
       * Failed mark after the row's time label. The leading cell belongs to the
       * row's own status dot, which core paints for a finished-unread turn, so
       * it cannot carry this mark; this seat is visible at rest, and the hover
       * card's reason line takes over while the row is hovered.
       */
      function FailedRowIcon({ sessionId, marks, t }) {
        const mark = useMark(marks, sessionId)
        if (mark === undefined) return null
        const reason = failureText(mark.code, t)
        return h('span', {
          role: 'img',
          'aria-label': t('failed.aria', { reason }),
          title: reason,
          style: { display: 'inline-flex', alignItems: 'center', pointerEvents: 'none' },
        }, alertIcon(14))
      }

      /** Count of unacknowledged failures, pinned to the sidebar toggle. */
      function FailedCountBadge({ marks, t }) {
        const count = React.useSyncExternalStore(marks.subscribe, () => marks.getSnapshot().size, () => 0)
        const text = badgeText(count)
        if (text === '') return null
        const label = t('failed.badge', { n: count })
        return h('span', {
          role: 'img',
          'aria-label': label,
          title: label,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: '16px',
            height: '16px',
            padding: '0 4px',
            borderRadius: '8px',
            background: errorColor,
            color: '#ffffff',
            fontSize: '10px',
            fontWeight: 600,
            lineHeight: 1,
            pointerEvents: 'none',
          },
        }, text)
      }

      /** `Failed — <reason>` line inside the row's hover card. */
      function FailedRowReason({ sessionId, marks, t }) {
        const mark = useMark(marks, sessionId)
        if (mark === undefined) return null
        return h('div', {
          style: {
            display: 'flex',
            alignItems: 'flex-start',
            gap: '6px',
            fontSize: '11px',
            lineHeight: '15px',
            color: tertiaryColor,
          },
        }, h('span', { style: { display: 'flex', marginTop: '3px' } }, dot(8)), h('span', null, t('red'), ' \u2014 ', failureText(mark.code, t)))
      }

      return { FailedRowIcon, FailedRowReason, FailedCountBadge }
    }

    const internals = { summarize, countFor, badgeText, prefixOf, visibleSessions, isMainSession, subagentIds, isFailed, failureText, failedRows, createRowMarks }
    if (typeof globalThis.__dshFaviconStatusTestHook === 'function') globalThis.__dshFaviconStatusTestHook(internals)

    return {
      // DSH >= 0.2.2-rc.2: the status table is its own service and must be injected.
      inject: ['sessions', 'uiSession', 'uiSession.sessionStatus', 'locale', 'workspaces', 'slots'],
      apply(ctx) {
        const painter = createPainter()
        const title = createTitle()
        const rowMarks = createRowMarks()
        const t = ctx.locale.bind(NS)
        let acks = readAcks()
        let initialized = acks !== null
        if (acks === null) acks = {}

        const update = () => {
          const list = ctx.sessions.list.getSnapshot()
          const statuses = ctx.uiSession.sessionStatus.getSnapshot()
          const workspaces = ctx.workspaces.list.getSnapshot()
          if (list.phase !== 'ready' || workspaces.phase !== 'ready') return
          const archivedIds = new Set(workspaces.archivedSessionIds ?? [])
          if (!initialized) {
            // First run on this browser: treat breaks that already exist as seen.
            for (const row of visibleSessions(list, archivedIds)) {
              const outcome = outcomeOf(list, row.id)
              if (outcome !== null) acks[row.id] = outcome.seq
            }
            initialized = true
            writeAcks(acks)
          }
          const summary = summarize(list, statuses, acks, archivedIds)
          if (summary.ack.length > 0) {
            for (const [id, seq] of summary.ack) acks[id] = seq
            writeAcks(acks)
          }
          // Published after the acknowledgements commit, so the row and the
          // favicon clear in the same update.
          rowMarks.publish(failedRows(list, statuses, acks, archivedIds))
          painter.show(summary.kind, countFor(summary))
          title.set(summary.kind === 'idle' ? '' : prefixOf(summary, t(summary.kind)))
        }

        ctx.effect(() => ctx.locale.register(NS, WORDS), 'dsh-favicon-status.locale')
        // Seats are a bonus surface: neither a loader without React nor a
        // missing seat may take the favicon and title down with it, so setup
        // stays in its own effect and every partial mount is released.
        ctx.effect(() => {
          const offs = []
          const release = () => {
            while (offs.length > 0) {
              const off = offs.pop()
              if (typeof off === 'function') off()
            }
          }
          try {
            const React = require?.('react')
            if (ctx.slots === undefined) return release
            const { FailedRowIcon, FailedRowReason, FailedCountBadge } = createFailedSeat(React)
            // The owner may re-run the registration callback later, so the
            // callback itself stays guarded too (a throw there would surface
            // as an uncaught error outside this effect).
            const guard = Component => props => {
              try {
                return React.createElement(Component, { ...props, marks: rowMarks, t })
              } catch (error) {
                console.warn('[dsh-favicon-status] row seat render failed:', error)
                return null
              }
            }
            const mount = (seat, id, Component) => {
              const off = ctx.slots.inject(seat, () => ctx.slots.register({ name: seat, id, order: 500 }, Component))
              if (typeof off === 'function') offs.push(off)
            }
            mount('sidebar.session.row.trailing', 'dsh-favicon-status-failed-icon', guard(FailedRowIcon))
            mount('sidebar.session.row.hover', 'dsh-favicon-status-failed-reason', guard(FailedRowReason))
            mount('sidebar.toggle.badge', 'dsh-favicon-status-failed-count', guard(FailedCountBadge))
          } catch (error) {
            console.warn('[dsh-favicon-status] row seats unavailable:', error)
            release()
          }
          return release
        }, 'dsh-favicon-status.row-seats')
        ctx.on('theme/change', () => { painter.refresh() })
        ctx.effect(() => {
          title.watch()
          const offs = [
            ctx.sessions.list.subscribe(update),
            ctx.uiSession.sessionStatus.subscribe(update),
            ctx.locale.subscribe(update),
            ctx.workspaces.list.subscribe(update),
          ]
          const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
          const onScheme = () => { painter.refresh() }
          media?.addEventListener?.('change', onScheme)
          update()
          return () => {
            for (const off of offs) off()
            media?.removeEventListener?.('change', onScheme)
            painter.release()
            title.dispose()
          }
        }, 'dsh-favicon-status')
        // apply() returns nothing: Cordis reads apply's return value as a
        // lifecycle effect, so a plain object here surfaces as `Invalid effect`.
      },
    }
  },
})
