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
    const SETTINGS_KEY = 'dsh-favicon-status.settings.v1'
    const DOMAIN_KEY = 'dsh-favicon-status.domain.v1'
    /** Decoded-byte ceiling for an uploaded icon: a 64 px PNG is a few KB. */
    const IDENTITY_LIMIT = 16384
    const LINK_ID = 'dsh-favicon-status'
    const NS = 'dsh-favicon-status'
    const SIZE = 64
    const FRAME_MS = 120
    const FRAMES = 12
    const FEATURES = [
      { key: 'badge', label: 'settings.badge', hint: 'settings.badge.hint' },
      { key: 'title', label: 'settings.title', hint: 'settings.title.hint' },
      { key: 'rowMark', label: 'settings.rowMark', hint: 'settings.rowMark.hint' },
      { key: 'failedList', label: 'settings.failedList', hint: 'settings.failedList.hint' },
      { key: 'domainMark', label: 'settings.domainMark', hint: 'settings.domainMark.hint' },
    ]
    /** Every feature on, so an untouched install behaves exactly as before. */
    const DEFAULT_SETTINGS = Object.fromEntries(FEATURES.map(feature => [feature.key, true]))
    /** Published when the row mark is switched off, so no seat renders a mark. */
    const NO_MARKS = new Map()
    /** Published when the failed list is switched off or empty. */
    const NO_ENTRIES = []
    /** Theme tokens shared by every seat, with fallbacks for a missing theme. */
    const TOKENS = {
      primary: 'var(--dsw-alias-label-primary, #f2f3f5)',
      secondary: 'var(--dsw-alias-label-secondary, #c9cdd2)',
      tertiary: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
      error: 'var(--dsw-alias-state-error-primary, #e5484d)',
      line: 'var(--dsw-alias-border-l2, rgba(128,128,128,.18))',
      fill: 'var(--dsw-specific-sidebar-fill, #1b1b1c)',
    }
    /** Theme token and fallback per state. */
    const COLORS = {
      red: ['--dsw-alias-state-error-primary', '#e5484d'],
      yellow: ['--dsw-alias-state-warn-primary', '#f5b301'],
      green: ['--dsw-alias-state-success-primary', '#30a46c'],
      loading: ['--dsw-alias-brand-primary', '#3e8cf0'],
    }
    /**
     * Fixed identity hues for the per-domain mark (spec 2026-12-06): eight
     * vivid colours that stay clear of the four status hues above, and do not
     * change with the theme — recognition beats colour-harmony.
     */
    const PALETTE = ['#f76b15', '#97d013', '#12a594', '#0091d3', '#5e5ce6', '#7c5cff', '#bf5af2', '#d6409f']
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
        'settings.heading': 'Features',
        'settings.hint': 'Saved in this browser only.',
        'settings.badge': 'Tab badge',
        'settings.badge.hint': 'Coloured dot on the tab icon; a ring spins while Sessions run.',
        'settings.title': 'Title prefix',
        'settings.title.hint': 'Status before the page title, such as \u201c\u26a0 2 Waiting \u00b7\u201d.',
        'settings.rowMark': 'Failed row mark',
        'settings.rowMark.hint': 'Red ! after a broken Session, with the reason on hover.',
        'settings.failedList': 'Failed list',
        'settings.failedList.hint': 'A count beside Settings; open it to jump to the broken Sessions.',
        'failedList.title': 'Failed sessions',
        'failedList.aria': 'Failed sessions: {n}',
        'failedList.now': 'now',
        'settings.reset': 'Reset to defaults',
        'settings.domainMark': 'Domain mark',
        'settings.domainMark.hint': 'This site\u2019s own tab icon: a hue from the address plus its letter; upload to replace it.',
        'domain.heading': 'This domain',
        'domain.hint': 'Stored for this site, in this browser.',
        'domain.hue': 'Hue',
        'domain.hue.auto': 'Auto \u2014 from the address',
        'domain.letter': 'Letter',
        'domain.letter.hint': 'Up to two characters; blank keeps the automatic one.',
        'domain.upload': 'Upload image\u2026',
        'domain.upload.hint': 'Resized to 64 px and stored here; at most 16 KB.',
        'domain.clear': 'Clear this domain',
        'domain.tooLarge': 'Too large after the 64 px resize \u2014 try a smaller image.',
        'domain.badImage': 'Could not decode that image.',
      },
      vi: {
        red: 'Lỗi', yellow: 'Chờ bạn', green: 'Xong', loading: 'Đang chạy',
        'failed.unknown': 'lượt chạy gần nhất bị lỗi',
        'failed.interrupted': 'bị ngắt giữa chừng',
        'failed.signedOut': 'phiên đăng nhập đã hết giữa lượt chạy',
        'failed.generic': 'gặp lỗi',
        'failed.aria': 'Lượt chạy gần nhất bị lỗi: {reason}',
        'settings.heading': 'Tính năng',
        'settings.hint': 'Chỉ lưu trong trình duyệt này.',
        'settings.badge': 'Huy hiệu trên tab',
        'settings.badge.hint': 'Chấm màu trên biểu tượng tab; vòng xoay khi phiên đang chạy.',
        'settings.title': 'Tiền tố tiêu đề',
        'settings.title.hint': 'Trạng thái trước tiêu đề trang, ví dụ \u201c\u26a0 2 Chờ bạn \u00b7\u201d.',
        'settings.rowMark': 'Dấu hàng lỗi',
        'settings.rowMark.hint': 'Dấu ! đỏ sau phiên bị lỗi, lý do hiện khi rê chuột.',
        'settings.failedList': 'Danh sách lỗi',
        'settings.failedList.hint': 'Số phiên lỗi cạnh Cài đặt; mở để mở các phiên bị lỗi.',
        'failedList.title': 'Phiên bị lỗi',
        'failedList.aria': 'Phiên bị lỗi: {n}',
        'failedList.now': 'vừa xong',
        'settings.reset': 'Đặt lại mặc định',
        'settings.domainMark': 'Dấu miền',
        'settings.domainMark.hint': 'Biểu tượng tab riêng của trang này: màu lấy từ địa chỉ kèm chữ cái; tải ảnh lên để thay thế.',
        'domain.heading': 'Miền này',
        'domain.hint': 'Lưu cho trang này, trong trình duyệt này.',
        'domain.hue': 'Màu',
        'domain.hue.auto': 'Tự động \u2014 theo địa chỉ',
        'domain.letter': 'Chữ',
        'domain.letter.hint': 'Tối đa hai ký tự; để trống giữ chữ tự động.',
        'domain.upload': 'Tải ảnh lên\u2026',
        'domain.upload.hint': 'Thu về 64 px và lưu tại đây; tối đa 16 KB.',
        'domain.clear': 'Xoá miền này',
        'domain.tooLarge': 'Sau khi thu 64 px vẫn quá lớn \u2014 hãy thử ảnh nhỏ hơn.',
        'domain.badImage': 'Không đọc được ảnh đó.',
      },
      'zh-CN': {
        red: '出错', yellow: '待处理', green: '已完成', loading: '进行中',
        'failed.unknown': '最后一轮出错',
        'failed.interrupted': '运行中途中断',
        'failed.signedOut': '运行中登录失效',
        'failed.generic': '失败',
        'failed.aria': '最后一轮失败：{reason}',
        'settings.heading': '功能',
        'settings.hint': '仅保存在此浏览器。',
        'settings.badge': '标签页角标',
        'settings.badge.hint': '标签图标上的彩色圆点；运行中显示旋转环。',
        'settings.title': '标题前缀',
        'settings.title.hint': '页面标题前的状态，例如 \u201c\u26a0 2 待处理 \u00b7\u201d。',
        'settings.rowMark': '失败行标记',
        'settings.rowMark.hint': '出错会话后的红色 !，悬停查看原因。',
        'settings.failedList': '失败列表',
        'settings.failedList.hint': '在“设置”旁的失败计数，打开可跳到出错的会话。',
        'failedList.title': '出错的会话',
        'failedList.aria': '出错的会话：{n}',
        'failedList.now': '刚刚',
        'settings.reset': '恢复默认',
        'settings.domainMark': '域名标记',
        'settings.domainMark.hint': '此站点专属的标签图标：颜色取自地址并配一个字母；可上传图片替换。',
        'domain.heading': '此域名',
        'domain.hint': '仅为该站点保存在此浏览器中。',
        'domain.hue': '颜色',
        'domain.hue.auto': '自动 \u2014 取自地址',
        'domain.letter': '字母',
        'domain.letter.hint': '最多两个字符；留空保持自动。',
        'domain.upload': '上传图片\u2026',
        'domain.upload.hint': '缩放至 64 px 并保存在本地；最大 16 KB。',
        'domain.clear': '清除此域名',
        'domain.tooLarge': '缩放到 64 px 后仍然过大 \u2014 请换更小的图片。',
        'domain.badImage': '无法解码该图片。',
      },
    }
    // DSH's built-in Chinese id is `zh`; `zh-CN` stays for older clients.
    WORDS.zh = WORDS['zh-CN']

    // ---------- pure state ----------

    // ---------- domain identity ----------

    /** 32-bit FNV-1a: a tiny stable hash for picking a domain's hue. */
    function fnv1a(text) {
      let h = 2166136261
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i)
        h = Math.imul(h, 16777619)
      }
      return h >>> 0
    }

    /** Palette index for a host: same domain, same hue, on every reload. */
    function hueIndexFor(host) {
      return fnv1a(host) % PALETTE.length
    }

    /**
     * The tile's letter: the first alphanumeric character of the host,
     * uppercased. A host with no A–Z letters at all (a bare IP) shows 'D'
     * (spec 2026-12-06, rule 1).
     */
    function letterFor(host) {
      if (!/[a-z]/i.test(host)) return 'D'
      const match = host.match(/[a-z0-9]/i)
      return (match ? match[0] : 'D').toUpperCase()
    }

    /**
     * The base layer the tab icon draws: the per-domain tile, an uploaded
     * icon, or — when the feature is off — `null` for the original whale.
     * @param flags - the feature switches (`domainMark` gates the mark).
     * @param domain - this origin's store value (`hue`, `label`, `icon`).
     * @param host - the origin's hostname.
     */
    function markBase(flags, domain, host) {
      if (!flags.domainMark) return null
      if (typeof domain.icon === 'string') return { mode: 'icon', href: domain.icon }
      return { mode: 'tile', hueIndex: domain.hue ?? hueIndexFor(host), letter: domain.label || letterFor(host) }
    }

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

    /** Compact age for the list: minutes, hours, days, then weeks. */
    function relativeTime(updatedAt, now, justNow = 'now') {
      if (!Number.isFinite(updatedAt)) return ''
      const minutes = Math.floor(Math.max(0, now - updatedAt) / 60000)
      if (minutes < 1) return justNow
      if (minutes < 60) return `${minutes}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${hours}h`
      const days = Math.floor(hours / 24)
      return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`
    }

    /**
     * The failed map as an ordered list for the footer, most recently updated first.
     * Rows the Host no longer lists are dropped rather than rendered nameless.
     */
    function failedEntries(list, marks, now, justNow = 'now') {
      const out = []
      for (const [id, mark] of marks) {
        const row = list.byId?.[id]
        if (row === undefined) continue
        out.push({
          id,
          title: typeof row.displayTitle === 'string' && row.displayTitle !== '' ? row.displayTitle : id,
          time: relativeTime(row.updatedAt, now, justNow),
          seq: mark.seq,
          updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
        })
      }
      // `seq` is a per-Session log position, so only the row's update time orders
      // failures across Sessions; the sequence breaks ties within one Session.
      out.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.seq - a.seq))
      return out.map(entry => ({ id: entry.id, title: entry.title, time: entry.time, seq: entry.seq }))
    }

    /** Count text capped for a small badge. */
    function shortCount(n) {
      return n > 9 ? '9+' : String(n)
    }

    /** Count shown inside the favicon dot; a lone Session or the spinner shows none. */
    function countFor(summary) {
      const n = summary.kind === 'loading' || summary.kind === 'idle' ? 0 : summary.counts[summary.kind]
      return n > 1 ? shortCount(n) : ''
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

    /**
     * Observable list of failed Sessions for the footer entry. Values are
     * compared field by field so a status tick that changes nothing else does
     * not re-render the footer.
     */
    function createEntryList() {
      let current = NO_ENTRIES
      const listeners = new Set()
      const same = (a, b) => a.length === b.length && a.every((entry, index) => {
        const other = b[index]
        return entry.id === other.id && entry.title === other.title
          && entry.time === other.time && entry.seq === other.seq
      })
      return {
        getSnapshot: () => current,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        publish(next) {
          const value = next.length === 0 ? NO_ENTRIES : next
          if (same(current, value)) return
          current = value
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

    // ---------- feature switches ----------

    /**
     * Coerce a stored or partial value into the switch set: unknown keys are
     * dropped and non-boolean fields fall back to the default, so a hand-edited
     * or stale store cannot take a surface down.
     * @param value - parsed store contents.
     * @returns a complete switch set.
     */
    function normalizeSettings(value) {
      const out = { ...DEFAULT_SETTINGS }
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (typeof value[key] === 'boolean') out[key] = value[key]
        }
      }
      return out
    }

    /**
     * Observable switch set persisted in this browser. It notifies only when a
     * switch really flips, so a reset that changes nothing repaints nothing.
     * @param storage - localStorage-like store; omitted resolves the browser's
     *   own on use, because a browser that blocks storage throws on the
     *   `localStorage` property itself and must not cost the surfaces.
     * @param events - target of `storage` events from other tabs; omitted uses
     *   the window.
     */
    function createSettings(storage, events = globalThis) {
      let warned = false
      /** Resolve the store on use; a blocked property access reads as no store. */
      const box = () => {
        try { return storage ?? globalThis.localStorage } catch { return undefined }
      }
      const warnUnpersisted = () => {
        if (warned) return
        warned = true
        console.warn('[dsh-favicon-status] settings are not persisted: this browser refused the write')
      }
      const read = () => {
        try {
          const raw = box()?.getItem(SETTINGS_KEY)
          return raw == null ? { ...DEFAULT_SETTINGS } : normalizeSettings(JSON.parse(raw))
        } catch {
          return { ...DEFAULT_SETTINGS }
        }
      }
      let current = read()
      // While writes are refused, storage holds no record of this tab's
      // switches, so it must not be read back over them.
      let persisted = true
      const listeners = new Set()
      const same = (a, b) => Object.keys(DEFAULT_SETTINGS).every(key => a[key] === b[key])
      const notify = () => { for (const fn of listeners) fn() }

      // Another tab may have written since this one last read: adopt the
      // stored value first, so a write here never reverts a switch flipped there.
      const refresh = () => {
        if (!persisted) return false
        const stored = read()
        if (same(stored, current)) return false
        current = stored
        return true
      }

      const set = (patch) => {
        const changedElsewhere = refresh()
        const next = normalizeSettings({ ...current, ...patch })
        if (same(next, current)) {
          if (changedElsewhere) notify()
          return
        }
        current = next
        try {
          const store = box()
          if (store === undefined || store === null) throw new Error('no storage')
          store.setItem(SETTINGS_KEY, JSON.stringify(current))
          persisted = true
        } catch {
          persisted = false
          warnUnpersisted()
        }
        notify()
      }

      const onStorage = (event) => {
        if (event?.key !== SETTINGS_KEY && event?.key !== null) return
        if (refresh()) notify()
      }
      try { events?.addEventListener?.('storage', onStorage) } catch { /* no cross-tab sync */ }

      return {
        getSnapshot: () => current,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        set,
        reset() { set(DEFAULT_SETTINGS) },
        dispose() {
          try { events?.removeEventListener?.('storage', onStorage) } catch { /* nothing to remove */ }
        },
      }
    }

    // ---------- domain mark store ----------

    /** Decoded byte count of a PNG data URL, or `null` when malformed. */
    function iconByteLength(href) {
      if (typeof href !== 'string' || !href.startsWith('data:image/png;base64,')) return null
      try {
        return globalThis.atob(href.slice(22)).length
      } catch {
        return null
      }
    }

    /**
     * Coerce stored or partial domain data: only fields the mark can actually
     * draw survive, so a hand-edited or stale store cannot break the tab icon.
     * An explicit `undefined` field clears it.
     * @param value - parsed store contents or a UI patch.
     */
    function normalizeDomain(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
      const out = {}
      if (Number.isInteger(value.hue) && value.hue >= 0 && value.hue < PALETTE.length) out.hue = value.hue
      if (typeof value.label === 'string') {
        const label = value.label.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase()
        if (label !== '') out.label = label
      }
      const bytes = iconByteLength(value.icon)
      if (bytes !== null && bytes <= IDENTITY_LIMIT) out.icon = value.icon
      return out
    }

    /**
     * Observable per-origin mark data, persisted beside the switches. Same
     * contract as `createSettings`: notify on real change only, keep working
     * from memory when the browser refuses storage, and adopt writes from
     * other tabs.
     * @param storage - localStorage-like store; omitted resolves the browser's
     *   own on use, because a browser that blocks storage throws on the
     *   `localStorage` property itself.
     * @param events - target of `storage` events from other tabs.
     */
    function createDomainStore(storage, events = globalThis) {
      let warned = false
      const box = () => {
        try { return storage ?? globalThis.localStorage } catch { return undefined }
      }
      const warnUnpersisted = () => {
        if (warned) return
        warned = true
        console.warn('[dsh-favicon-status] the domain mark is not persisted: this browser refused the write')
      }
      const read = () => {
        try {
          const raw = box()?.getItem(DOMAIN_KEY)
          return raw == null ? {} : normalizeDomain(JSON.parse(raw))
        } catch {
          return {}
        }
      }
      let current = read()
      let persisted = true
      const listeners = new Set()
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
      const notify = () => { for (const fn of listeners) fn() }
      const refresh = () => {
        if (!persisted) return false
        const stored = read()
        if (same(stored, current)) return false
        current = stored
        return true
      }
      const write = () => {
        try {
          const store = box()
          if (store === undefined || store === null) throw new Error('no storage')
          store.setItem(DOMAIN_KEY, JSON.stringify(current))
          persisted = true
        } catch {
          persisted = false
          warnUnpersisted()
        }
      }
      const set = (patch) => {
        const changedElsewhere = refresh()
        const next = normalizeDomain({ ...current, ...patch })
        if (same(next, current)) {
          if (changedElsewhere) notify()
          return
        }
        current = next
        write()
        notify()
      }
      const clear = () => {
        const changedElsewhere = refresh()
        if (same({}, current)) {
          if (changedElsewhere) notify()
          return
        }
        current = {}
        write()
        notify()
      }
      const onStorage = (event) => {
        if (event?.key !== DOMAIN_KEY && event?.key !== null) return
        if (refresh()) notify()
      }
      try { events?.addEventListener?.('storage', onStorage) } catch { /* no cross-tab sync */ }

      return {
        getSnapshot: () => current,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        set,
        clear,
        dispose() {
          try { events?.removeEventListener?.('storage', onStorage) } catch { /* nothing to remove */ }
        },
      }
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
    /** The current base layer, owned by the painter's `show`; null = whale. */
    let activeBase = null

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

    function roundRectPath(c, x, y, w, h, r) {
      c.beginPath()
      c.moveTo(x + r, y)
      c.arcTo(x + w, y, x + w, y + h, r)
      c.arcTo(x + w, y + h, x, y + h, r)
      c.arcTo(x, y + h, x, y, r)
      c.arcTo(x, y, x + w, y, r)
      c.closePath()
    }

    /**
     * Paint the base layer for a `markBase` decision with its loaded image —
     * the tile drawn in place, or the image (uploaded icon or whale) centred,
     * full size or 40 px for the spinner's ring. Shared by the tab painter and
     * the settings preview, so the preview can never drift from the tab.
     */
    function paintBase(c, base, image, scaled) {
      if (base !== null && base.mode === 'tile') {
        c.save()
        if (scaled) { c.translate(12, 12); c.scale(40 / SIZE, 40 / SIZE) }
        c.fillStyle = PALETTE[base.hueIndex]
        roundRectPath(c, 1, 1, SIZE - 2, SIZE - 2, 15)
        c.fill()
        c.fillStyle = '#ffffff'
        c.font = 'bold 34px system-ui, sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText(base.letter, SIZE / 2, SIZE / 2 + 2)
        c.restore()
        return
      }
      try {
        if (scaled) c.drawImage(image, 12, 12, 40, 40)
        else c.drawImage(image, 0, 0, SIZE, SIZE)
      } catch { /* undecodable */ }
    }

    /** The tab icon's base layer: whatever `show` last set as `activeBase`. */
    function drawBaseLayer(c, scaled) {
      paintBase(c, activeBase, baseImage, scaled)
    }

    function draw(kind, label, frame) {
      const canvas = document.createElement('canvas')
      canvas.width = SIZE
      canvas.height = SIZE
      const c = canvas.getContext('2d')
      if (c === null) return null
      // `idle` has no status colour — the bare base layer is the whole icon.
      const color = kind === 'idle' ? '' : colorOf(kind)
      if (kind === 'loading') {
        drawBaseLayer(c, true)
        c.lineWidth = 7
        c.lineCap = 'round'
        c.strokeStyle = 'rgba(128,128,128,.25)'
        c.beginPath(); c.arc(32, 32, 27, 0, Math.PI * 2); c.stroke()
        const start = (frame / FRAMES) * Math.PI * 2 - Math.PI / 2
        c.strokeStyle = color
        c.beginPath(); c.arc(32, 32, 27, start, start + Math.PI * 0.6); c.stroke()
      } else if (kind === 'idle') {
        // Idle with a mark: the domain icon alone carries the tab.
        drawBaseLayer(c, false)
      } else {
        drawBaseLayer(c, false)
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
      let whaleHref = null

      const sameBase = (a, b) => JSON.stringify(a) === JSON.stringify(b)

      function originals() {
        return [...document.querySelectorAll('link[rel~="icon"]')].filter(el => el.id !== LINK_ID)
      }

      function takeOver() {
        if (link !== null) return
        detached = originals().map(el => ({ el, parent: el.parentNode, next: el.nextSibling }))
        whaleHref = pickOriginalHref(detached.map(d => d.el))
        if (activeBase === null) loadBase(whaleHref, () => repaint())
        for (const d of detached) d.el.remove()
        link = document.createElement('link')
        link.id = LINK_ID
        link.rel = 'icon'
        link.type = 'image/png'
        document.head.appendChild(link)
      }

      /** Load the image the current base needs: the uploaded icon, or the whale. */
      function syncBaseImage() {
        if (activeBase !== null && activeBase.mode === 'icon') {
          if (baseHref !== activeBase.href) loadBase(activeBase.href, () => repaint())
        } else if (activeBase === null && baseHref !== whaleHref) {
          loadBase(whaleHref, () => repaint())
        }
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
        if (link === null) return
        // Idle without a mark owns nothing to draw; idle with one draws the mark.
        if (current.kind === 'idle' && activeBase === null) return
        const url = draw(current.kind, current.label, frame)
        if (url !== null) link.href = url
      }

      function show(kind, label, nextBase = null) {
        if (kind === current.kind && label === current.label && sameBase(activeBase, nextBase)) return
        activeBase = nextBase
        // The 0.4.0 contract: idle without a mark hands the tab back. With a
        // mark, the plugin keeps ownership and the icon carries the domain.
        if (kind === 'idle' && activeBase === null) { release(); return }
        current = { kind, label }
        takeOver()
        syncBaseImage()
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
        const base = activeBase
        // `release()` resets `current` to idle and drops the link; clearing
        // `activeBase` keeps `show` from deduping against that reset state, so
        // an idle mark is repainted instead of silently going away.
        release()
        baseHref = ''
        activeBase = null
        show(kind, label, base)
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
      const errorColor = TOKENS.error
      const tertiaryColor = TOKENS.tertiary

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
          style: { display: 'inline-flex', alignItems: 'center', pointerEvents: 'none' },
        }, alertIcon(14))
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

      return { FailedRowIcon, FailedRowReason }
    }

    // ---------- settings panel ----------

    /**
     * Feature switches shown on the bundle's Plugins page. A flip writes the
     * browser store, and the update the store notifies repaints every surface
     * in the same pass, so nothing waits for a reload.
     */
    function createSettingsPanel(React) {
      const h = React.createElement
      const { primary, secondary, tertiary, line: divider } = TOKENS

      /** DSH's own Switch shape: 36×20 track, 16px thumb, state keyed by aria-checked. */
      function switchControl(checked, label, onChange, describedBy) {
        return h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          'aria-describedby': describedBy,
          onClick: () => onChange(!checked),
          style: {
            flex: 'none',
            position: 'relative',
            boxSizing: 'border-box',
            width: '36px',
            height: '20px',
            padding: '2px',
            border: 0,
            borderRadius: '999px',
            cursor: 'pointer',
            background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3)',
          },
        }, h('span', {
          'aria-hidden': true,
          style: {
            display: 'block',
            width: '16px',
            height: '16px',
            borderRadius: '50%',
            background: checked ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-switch-thumb)',
            transform: checked ? 'translateX(16px)' : 'none',
            transition: 'transform 120ms ease',
          },
        }))
      }

      function FeatureSettings({ settings, domain, t, view }) {
        const flags = React.useSyncExternalStore(settings.subscribe, settings.getSnapshot, settings.getSnapshot)
        const mark = React.useSyncExternalStore(domain.subscribe, domain.getSnapshot, domain.getSnapshot)
        const field = React.useId()
        const [message, setMessage] = React.useState('')
        const fileRef = React.useRef(null)
        const canvasRef = React.useRef(null)
        const host = globalThis.location?.host ?? ''
        // A live thumbnail of what the tab really draws, from the same painter
        // code the favicon uses. jsdom has no 2d context; the try/catch makes
        // the preview a bonus, never a crash.
        React.useEffect(() => {
          const canvas = canvasRef.current
          if (canvas === null) return undefined
          let cancelled = false
          const render = image => {
            if (cancelled) return
            try {
              const c = canvas.getContext('2d')
              if (c === null) return
              c.clearRect(0, 0, SIZE, SIZE)
              paintBase(c, markBase({ domainMark: true }, mark, host), image, false)
            } catch { /* no 2d context here */ }
          }
          if (typeof mark.icon === 'string') {
            try {
              const image = new Image()
              image.onload = () => render(image)
              image.src = mark.icon
            } catch { /* undecodable */ }
          } else {
            render(null)
          }
          return () => { cancelled = true }
        }, [mark.hue, mark.label, mark.icon])
        /** Read the picked file, fit it into 64 px, and store it under the cap. */
        const onFile = event => {
          const file = event.target.files?.[0]
          event.target.value = '' // re-offering the same file must re-fire change
          if (file === undefined) return
          try {
            const reader = new FileReader()
            reader.onload = () => {
              try {
                const image = new Image()
                image.onload = () => {
                  try {
                    const width = image.naturalWidth
                    const height = image.naturalHeight
                    if (width === 0 || height === 0) { setMessage('domain.badImage'); return }
                    const canvas = document.createElement('canvas')
                    canvas.width = SIZE
                    canvas.height = SIZE
                    const c = canvas.getContext('2d')
                    if (c === null) { setMessage('domain.badImage'); return }
                    const scale = Math.min(SIZE / width, SIZE / height)
                    const w = width * scale
                    const fh = height * scale
                    c.drawImage(image, (SIZE - w) / 2, (SIZE - fh) / 2, w, fh)
                    const url = canvas.toDataURL('image/png')
                    const bytes = iconByteLength(url)
                    if (bytes === null) { setMessage('domain.badImage'); return }
                    if (bytes > IDENTITY_LIMIT) { setMessage('domain.tooLarge'); return }
                    domain.set({ icon: url })
                    setMessage('')
                  } catch { setMessage('domain.badImage') }
                }
                image.onerror = () => setMessage('domain.badImage')
                image.src = String(reader.result ?? '')
              } catch { setMessage('domain.badImage') }
            }
            reader.onerror = () => setMessage('domain.badImage')
            reader.readAsDataURL(file)
          } catch { setMessage('domain.badImage') }
        }
        const swatchStyle = (background, pressed) => ({
          width: '22px',
          height: '22px',
          padding: 0,
          flex: 'none',
          cursor: 'pointer',
          background,
          border: `1px solid ${divider}`,
          borderRadius: '7px',
          boxShadow: pressed ? `0 0 0 2px ${primary}` : 'none',
        })
        const actionStyle = {
          alignSelf: 'flex-start',
          marginTop: '8px',
          padding: '4px 10px',
          fontSize: '12px',
          lineHeight: '18px',
          cursor: 'pointer',
          color: secondary,
          background: 'transparent',
          border: `1px solid ${divider}`,
          borderRadius: '7px',
        }
        // The bundle page asks for the page view; anything else renders nothing
        // rather than dropping the whole form into a one-line summary cell.
        if (view !== undefined && view !== 'page') return null
        return h('section', { style: { display: 'flex', flexDirection: 'column' } },
          h('h3', {
            style: { margin: 0, fontSize: '13px', lineHeight: '20px', fontWeight: 600, color: primary },
          }, t('settings.heading')),
          h('p', {
            style: { margin: '2px 0 4px', fontSize: '11.5px', lineHeight: '16px', color: tertiary },
          }, t('settings.hint')),
          FEATURES.map((feature, index) => h('div', {
            key: feature.key,
            style: {
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
              padding: '8px 0',
              borderTop: index === 0 ? 'none' : `1px solid ${divider}`,
            },
          },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { fontSize: '13px', lineHeight: '18px', color: primary } }, t(feature.label)),
            h('div', {
              id: `${field}-${feature.key}`,
              style: { fontSize: '11.5px', lineHeight: '16px', color: tertiary },
            }, t(feature.hint)),
          ),
          switchControl(
            flags[feature.key],
            t(feature.label),
            next => settings.set({ [feature.key]: next }),
            `${field}-${feature.key}`,
          ),
          )),
          h('button', {
            type: 'button',
            onClick: () => { settings.reset(); setMessage('') },
            style: {
              alignSelf: 'flex-start',
              marginTop: '10px',
              padding: '4px 10px',
              fontSize: '12px',
              lineHeight: '18px',
              cursor: 'pointer',
              color: secondary,
              background: 'transparent',
              border: `1px solid ${divider}`,
              borderRadius: '7px',
            },
          }, t('settings.reset')),
          flags.domainMark ? h('div', {
            style: { display: 'flex', flexDirection: 'column', marginTop: '12px', paddingTop: '10px', borderTop: `1px solid ${divider}` },
          },
          h('h4', {
            style: { margin: 0, fontSize: '13px', lineHeight: '20px', fontWeight: 600, color: primary },
          }, t('domain.heading')),
          h('p', {
            style: { margin: '2px 0 4px', fontSize: '11.5px', lineHeight: '16px', color: tertiary },
          }, t('domain.hint')),
          h('div', {
            style: { marginTop: '4px', fontSize: '13px', lineHeight: '18px', color: primary },
          }, t('domain.hue')),
          h('div', {
            role: 'group',
            'aria-label': t('domain.hue'),
            style: { display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '6px 0' },
          },
          h('button', {
            type: 'button',
            'aria-label': t('domain.hue.auto'),
            title: t('domain.hue.auto'),
            'aria-pressed': mark.hue === undefined,
            onClick: () => domain.set({ hue: undefined }),
            style: swatchStyle(PALETTE[hueIndexFor(host)], mark.hue === undefined),
          }, h('span', { 'aria-hidden': true, style: { display: 'block' } })),
          PALETTE.map((hex, index) => h('button', {
            key: hex,
            type: 'button',
            'aria-label': hex,
            title: hex,
            'aria-pressed': mark.hue === index,
            onClick: () => domain.set({ hue: index }),
            style: swatchStyle(hex, mark.hue === index),
          }, h('span', { 'aria-hidden': true, style: { display: 'block' } }))),
          ),
          h('label', {
            style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' },
          },
          h('span', { style: { fontSize: '13px', lineHeight: '18px', color: primary } }, t('domain.letter')),
          h('input', {
            maxLength: 2,
            value: mark.label ?? '',
            'aria-label': t('domain.letter'),
            onChange: event => {
              const next = event.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase()
              domain.set({ label: next === '' ? undefined : next })
            },
            style: {
              width: '56px',
              padding: '4px 8px',
              fontSize: '12px',
              lineHeight: '18px',
              color: primary,
              background: 'var(--dsw-specific-sidebar-fill, #1b1b1c)',
              border: `1px solid ${divider}`,
              borderRadius: '7px',
              textAlign: 'center',
              textTransform: 'uppercase',
            },
          }),
          ),
          h('p', {
            style: { margin: '2px 0 0', fontSize: '11.5px', lineHeight: '16px', color: tertiary },
          }, t('domain.letter.hint')),
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', { type: 'button', onClick: () => fileRef.current?.click(), style: actionStyle }, t('domain.upload')),
            h('button', { type: 'button', onClick: () => { domain.clear(); setMessage('') }, style: actionStyle }, t('domain.clear')),
          ),
          h('input', {
            type: 'file',
            accept: 'image/png,image/jpeg,image/webp,image/gif',
            ref: fileRef,
            onChange: onFile,
            style: { display: 'none' },
          }),
          h('p', {
            style: { margin: '2px 0 0', fontSize: '11.5px', lineHeight: '16px', color: tertiary },
          }, t('domain.upload.hint')),
          message === '' ? null : h('p', {
            role: 'alert',
            style: { margin: '4px 0 0', fontSize: '11.5px', lineHeight: '16px', color: 'var(--dsw-alias-state-error-primary, #e5484d)' },
          }, t(message)),
          h('canvas', {
            ref: canvasRef,
            width: SIZE,
            height: SIZE,
            'aria-hidden': true,
            style: { width: '32px', height: '32px', marginTop: '6px', borderRadius: '8px', border: `1px solid ${divider}` },
          }),
          ) : null,
        )
      }

      return { FeatureSettings }
    }

    // ---------- failed-session footer ----------

    /** Fixed coordinates for the card above the footer trigger, kept inside the viewport. */
    function placePopover(rect, viewport, width = 264) {
      return {
        bottom: Math.max(8, viewport.height - rect.top + 6),
        left: Math.max(8, Math.min(rect.left, viewport.width - width - 8)),
      }
    }

    /**
     * The card itself, built apart from the component so its rows can be
     * exercised without React. `first` receives the first row, which takes focus
     * when the card opens.
     */
    function renderFailedList(h, { entries, box, t, first, onPick, card }) {
      return h('div', {
        ref: card,
        role: 'dialog',
        'aria-label': t('failedList.title'),
        style: {
          position: 'fixed',
          bottom: `${box.bottom}px`,
          left: `${box.left}px`,
          width: '264px',
          maxHeight: 'min(60vh, 320px)',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
          padding: '6px',
          borderRadius: '10px',
          background: TOKENS.fill,
          border: `1px solid ${TOKENS.line}`,
          boxShadow: '0 18px 40px -18px rgba(0,0,0,.7)',
          zIndex: 50,
        },
      },
      h('div', {
        style: { padding: '4px 8px 6px', fontSize: '11px', fontWeight: 600, color: TOKENS.secondary },
      }, `${t('failedList.title')} \u00b7 ${entries.length}`),
      entries.map((entry, index) => h('button', {
        key: entry.id,
        ref: index === 0 ? first : undefined,
        type: 'button',
        title: entry.title,
        onClick: () => onPick(entry.id),
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          width: '100%',
          padding: '7px 8px',
          border: 0,
          borderRadius: '7px',
          background: 'transparent',
          color: TOKENS.primary,
          cursor: 'pointer',
          textAlign: 'left',
        },
      },
      h('span', {
        style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12.5px' },
      }, entry.title),
      h('span', { style: { flex: 'none', fontSize: '10px', color: TOKENS.tertiary } }, entry.time),
      )),
      )
    }

    /**
     * The entry beside Settings: a failed count that opens the broken Sessions
     * themselves. It reads the same failed map as the row marks, so it clears
     * with them, and it takes itself away as soon as the list is empty.
     */
    function createFailedFooter(React) {
      const h = React.createElement

      function FailedFooter({ failedList, t, open, useDocumentPortal }) {
        const entries = React.useSyncExternalStore(failedList.subscribe, failedList.getSnapshot, failedList.getSnapshot)
        const [shown, setShown] = React.useState(false)
        const [box, setBox] = React.useState(null)
        const wrap = React.useRef(null)
        const trigger = React.useRef(null)
        const first = React.useRef(null)
        const card = React.useRef(null)
        // On a narrow window the sidebar is a transformed, clipped drawer, which
        // would trap a fixed card inside it; DSH's document portal lifts it out.
        // A composition without the hook keeps the card in place.
        const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : null

        // An emptied list closes the card, so a later failure cannot re-open it
        // at coordinates captured from an older layout.
        React.useEffect(() => {
          if (entries.length > 0) return
          setShown(false)
          setBox(null)
        }, [entries.length])

        React.useEffect(() => {
          if (!shown) {
            setBox(null)
            return undefined
          }
          const place = () => {
            const element = trigger.current
            if (element === null) return
            setBox(placePopover(element.getBoundingClientRect(), {
              width: globalThis.innerWidth ?? 0,
              height: globalThis.innerHeight ?? 0,
            }))
          }
          place()
          const onKey = event => {
            if (event.key !== 'Escape') return
            setShown(false)
            trigger.current?.focus?.()
          }
          const onPointer = event => {
            const path = typeof event.composedPath === 'function' ? event.composedPath() : []
            if (wrap.current !== null && path.includes(wrap.current)) return
            if (card.current !== null && path.includes(card.current)) return
            setShown(false)
          }
          document.addEventListener('keydown', onKey)
          document.addEventListener('pointerdown', onPointer)
          globalThis.addEventListener?.('resize', place)
          return () => {
            document.removeEventListener('keydown', onKey)
            document.removeEventListener('pointerdown', onPointer)
            globalThis.removeEventListener?.('resize', place)
          }
        }, [shown])

        // The first row mounts only after the trigger has been measured.
        // Resizing replaces the coordinates, not the open state or focus.
        const cardVisible = shown && box !== null && entries.length > 0
        React.useEffect(() => {
          if (cardVisible) first.current?.focus?.()
        }, [cardVisible])

        if (entries.length === 0) return null
        const label = t('failedList.aria', { n: entries.length })
        return h('div', { ref: wrap, style: { position: 'relative', display: 'inline-flex' } },
          h('button', {
            ref: trigger,
            type: 'button',
            'aria-label': label,
            'aria-haspopup': 'dialog',
            'aria-expanded': shown,
            title: label,
            onClick: () => { setShown(value => !value) },
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              height: '24px',
              padding: '0 8px',
              borderRadius: '7px',
              border: `1px solid ${TOKENS.line}`,
              background: 'transparent',
              color: TOKENS.secondary,
              fontSize: '11.5px',
              lineHeight: 1,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
            },
          },
          h('span', { 'aria-hidden': true, style: { color: TOKENS.error, fontSize: '10px' } }, '\u2715'),
          shortCount(entries.length),
          ),
          cardVisible
            ? (() => {
              const list = renderFailedList(h, {
                entries,
                box,
                t,
                first,
                card,
                onPick: id => { setShown(false); open(id) },
              })
              return Portal === null ? list : h(Portal, null, list)
            })()
            : null,
        )
      }

      return { FailedFooter }
    }

    const internals = {
      summarize, countFor, prefixOf, visibleSessions, isMainSession, subagentIds, isFailed, failureText, failedRows,
      createRowMarks, createEntryList, failedEntries, relativeTime, placePopover, renderFailedList,
      normalizeSettings, createSettings,
      PALETTE, fnv1a, hueIndexFor, letterFor,
      DOMAIN_KEY, IDENTITY_LIMIT, normalizeDomain, createDomainStore,
      markBase,
    }
    if (typeof globalThis.__dshFaviconStatusTestHook === 'function') globalThis.__dshFaviconStatusTestHook(internals)

    return {
      // DSH >= 0.2.3-alpha.1: the status table is its own service and must be injected.
      inject: ['sessions', 'uiSession', 'uiSession.sessionStatus', 'locale', 'workspaces', 'slots'],
      apply(ctx) {
        const painter = createPainter()
        const title = createTitle()
        const rowMarks = createRowMarks()
        const failedList = createEntryList()
        const settings = createSettings()
        const domain = createDomainStore()
        // Test-only handle: the DOM suite flips these stores through the same
        // instances the effect subscribes to, not through parallel copies.
        internals.lastApply = { settings, domain }
        const t = ctx.locale.bind(NS)
        let acks = readAcks()
        let initialized = acks !== null
        if (acks === null) acks = {}

        /** Open a Session from the footer list; the controller is optional. */
        const openSession = (sessionId) => {
          try {
            ctx.get('uiWorkspace')?.openSession?.(sessionId)
          } catch (error) {
            console.warn('[dsh-favicon-status] could not open the Session:', error)
          }
        }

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
          const flags = settings.getSnapshot()
          if (summary.ack.length > 0) {
            for (const [id, seq] of summary.ack) acks[id] = seq
            writeAcks(acks)
          }
          // Published after the acknowledgements commit, so the row, the footer
          // list and the favicon clear in the same update.
          const broken = failedRows(list, statuses, acks, archivedIds)
          rowMarks.publish(flags.rowMark ? broken : NO_MARKS)
          failedList.publish(flags.failedList ? failedEntries(list, broken, Date.now(), t('failedList.now')) : NO_ENTRIES)
          // A switched-off surface goes to its idle form: the painter restores
          // the original links and the title drops its prefix.
          painter.show(
            flags.badge ? summary.kind : 'idle',
            flags.badge ? countFor(summary) : '',
            markBase(flags, domain.getSnapshot(), globalThis.location?.host ?? ''),
          )
          title.set(!flags.title || summary.kind === 'idle' ? '' : prefixOf(summary, t(summary.kind)))
        }

        ctx.effect(() => ctx.locale.register(NS, WORDS), 'dsh-favicon-status.locale')
        // Seats are a bonus surface: neither a loader without React nor a
        // missing seat may take the favicon and title down with it, so setup
        // lives in its own effect and a seat that fails is skipped alone.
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
            const { FailedRowIcon, FailedRowReason } = createFailedSeat(React)
            const { FeatureSettings } = createSettingsPanel(React)
            const { FailedFooter } = createFailedFooter(React)
            // The owner may re-run the registration callback later, so the
            // callback stays guarded too: a throw while building the element
            // would surface outside the slot boundary that catches render errors.
            const guard = Component => props => {
              try {
                return React.createElement(Component, {
                  ...props, marks: rowMarks, failedList, settings, domain, open: openSession, t,
                })
              } catch (error) {
                console.warn('[dsh-favicon-status] seat render failed:', error)
                return null
              }
            }
            // Each seat stands alone: a seat another plugin already occupies, or
            // one an older composition does not declare, must not take the seats
            // that did mount (or the favicon) down with it.
            const mount = (seat, id, Component) => {
              try {
                const off = ctx.slots.inject(seat, () => ctx.slots.register({ name: seat, id, order: 500 }, Component))
                if (typeof off === 'function') offs.push(off)
              } catch (error) {
                console.warn(`[dsh-favicon-status] seat "${seat}" unavailable:`, error)
              }
            }
            // Keyed seats take a key instead of an id: the owner dispatches it.
            // A key another plugin already holds at this priority is rejected,
            // so this seat is skipped rather than replacing that occupant.
            const mountKeyed = (seat, key, Component) => {
              try {
                const off = ctx.slots.inject(seat, () => ctx.slots.register({ name: seat, key }, Component))
                if (typeof off === 'function') offs.push(off)
              } catch (error) {
                console.warn(`[dsh-favicon-status] seat "${seat}" unavailable:`, error)
              }
            }
            mount('sidebar.session.row.trailing', 'dsh-favicon-status-failed-icon', guard(FailedRowIcon))
            mount('sidebar.footer.action', 'dsh-favicon-status-failed-footer', guard(FailedFooter))
            mount('sidebar.session.row.hover', 'dsh-favicon-status-failed-reason', guard(FailedRowReason))
            // Keyed by the bundle's package name: the Plugins page dispatches
            // this exact key on the bundle's own page.
            mountKeyed('plugins.bundle.config', 'dsh-favicon-status', guard(FeatureSettings))
          } catch (error) {
            console.warn('[dsh-favicon-status] seats unavailable:', error)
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
            settings.subscribe(update),
            domain.subscribe(update),
          ]
          const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
          const onScheme = () => { painter.refresh() }
          media?.addEventListener?.('change', onScheme)
          update()
          return () => {
            for (const off of offs) off()
            media?.removeEventListener?.('change', onScheme)
            settings.dispose()
            domain.dispose()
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
