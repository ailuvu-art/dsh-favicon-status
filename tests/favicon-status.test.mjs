import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyOutcome, failureCode, parseOutcome, outcomeProjection } from '../index.js'

const PACKAGE_NAME = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name

// ---------- Host projection ----------

test('turn/end error records the failure; next turn/start clears it', () => {
  let s = outcomeProjection.init()
  s = applyOutcome(s, { type: 'turn/start', seq: 1, data: {} })
  assert.equal(s, null)
  s = applyOutcome(s, { type: 'turn/end', seq: 9, data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT', message: 'x' } } } })
  assert.deepEqual(s, { seq: 9, code: 'RATE_LIMIT' })
  const same = applyOutcome(s, { type: 'assistant/message', seq: 10, data: {} })
  assert.equal(same, s, 'unrelated events keep the reference')
  assert.equal(applyOutcome(s, { type: 'turn/start', seq: 11, data: {} }), null)
})

test('completed, user abort, and blocked endings are not breaks', () => {
  const failed = { seq: 3, code: 'X' }
  assert.equal(applyOutcome(failed, { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } }), null)
  assert.equal(failureCode({ kind: 'aborted', reason: { kind: 'user' } }), undefined)
  assert.equal(failureCode({ kind: 'blocked' }), undefined)
  assert.equal(failureCode({ kind: 'interrupted' }), 'INTERRUPTED')
  assert.equal(failureCode({ kind: 'aborted', reason: { kind: 'hook', reason: 'deepseek-account/signed-out' } }), 'ACCOUNT_SIGNED_OUT')
})

test('schema accepts null and outcome, rejects garbage', () => {
  assert.equal(parseOutcome(null), null)
  assert.deepEqual(parseOutcome({ seq: 2, code: 'E' }), { seq: 2, code: 'E' })
  assert.throws(() => parseOutcome({ seq: -1, code: 'E' }))
  assert.throws(() => parseOutcome('x'))
})

// ---------- Client summary ----------

let internals
let plugin
globalThis.__dshFaviconStatusTestHook = value => { internals = value }
let loaderFails = false
globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { plugin = factory(name => {
  if (name === 'react') {
    if (loaderFails) throw new Error('module react is not loaded')
    return ReactStub
  }
  throw new Error(`module ${String(name)} is not loaded`)
}) } } }
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  useId: () => 'stub',
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: () => ({ current: null }),
  useEffect: () => {},
}
new Function(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))()

function row(id, extra = {}) {
  return { id, blank: false, running: false, retainedBy: {}, ...extra }
}
function list(rows, outcomes = {}) {
  return {
    phase: 'ready',
    ids: rows.map(r => r.id),
    byId: Object.fromEntries(rows.map(r => [r.id, r])),
    projectionsBySession: Object.fromEntries(Object.entries(outcomes)
      .map(([id, v]) => [id, { values: { faviconTurnOutcome: v } }])),
  }
}
const st = (o = {}) => ({ running: false, pendingInteraction: undefined, completionUnread: false, ...o })

test('priority red > yellow > green > loading > idle', () => {
  const { summarize } = internals
  const l = list([row('a'), row('b'), row('c'), row('d')], { a: { seq: 5, code: 'E' } })
  const statuses = new Map([
    ['a', st({ completionUnread: true })],
    ['b', st({ pendingInteraction: { kind: 'question' } })],
    ['c', st({ completionUnread: true })],
    ['d', st({ running: true })],
  ])
  assert.equal(summarize(l, statuses, {}).kind, 'red')
  assert.equal(summarize(l, statuses, { a: 5 }).kind, 'yellow', 'acknowledged break drops out')
  statuses.set('b', st())
  assert.equal(summarize(l, statuses, { a: 5 }).kind, 'green')
  statuses.set('c', st())
  assert.equal(summarize(l, statuses, { a: 5 }).kind, 'loading')
  statuses.set('d', st())
  assert.equal(summarize(l, statuses, { a: 5 }).kind, 'idle')
})

test('a failed Session that stopped unread is red, not green', () => {
  const { summarize } = internals
  const l = list([row('a')], { a: { seq: 2, code: 'E' } })
  const s = summarize(l, new Map([['a', st({ completionUnread: true })]]), {})
  assert.equal(s.kind, 'red')
  assert.equal(s.counts.green, 0)
})

test('opening a broken Session acknowledges it', () => {
  const { summarize } = internals
  const l = list([row('a', { retainedBy: { mainView: 1 } })], { a: { seq: 7, code: 'E' } })
  const s = summarize(l, new Map([['a', st()]]), {})
  assert.equal(s.kind, 'idle')
  assert.deepEqual(s.ack, [['a', 7]])
})

test('loading when any Session runs; subagents and blanks ignored', () => {
  const { summarize, countFor } = internals
  const l = list([row('a', { running: true }), row('b', { running: true }), row('s', { origin: 'subagent', parentId: 'a' }), row('x', { blank: true })])
  const s = summarize(l, new Map([['s', st({ pendingInteraction: { kind: 'question' } })]]), {})
  assert.equal(s.kind, 'loading')
  assert.equal(s.counts.loading, 2)
  assert.equal(countFor(s), '')
})

test('badge count shows for several Sessions', () => {
  const { countFor } = internals
  assert.equal(countFor({ kind: 'yellow', counts: { yellow: 1 } }), '')
  assert.equal(countFor({ kind: 'yellow', counts: { yellow: 3 } }), '3')
  assert.equal(countFor({ kind: 'red', counts: { red: 12 } }), '9+')
})

test('subagent running keeps the parent loading', () => {
  const { summarize } = internals
  const l = list([row('p'), row('c', { origin: 'subagent', parentId: 'p' })])
  l.projectionsBySession.p = { values: { subagentCatalog: [{ id: 'c' }] } }
  const s = summarize(l, new Map([['c', st({ running: true })]]), {})
  assert.equal(s.kind, 'loading')
})

test('title prefix follows tab-status format', () => {
  const { prefixOf } = internals
  assert.equal(prefixOf({ kind: 'idle', counts: {} }, ''), '')
  assert.equal(prefixOf({ kind: 'yellow', counts: { yellow: 2 } }, 'Waiting'), '\u26a0 2 Waiting \u00b7 ')
  assert.equal(prefixOf({ kind: 'loading', counts: { loading: 1 } }, 'Running'), '\u25cf Running \u00b7 ')
  assert.equal(prefixOf({ kind: 'loading', counts: { loading: 3 } }, 'Running'), '\u25cf 3 Running \u00b7 ')
  assert.equal(prefixOf({ kind: 'red', counts: { red: 1 } }, 'Failed'), '\u2715 1 Failed \u00b7 ')
})

test('archived Session with failed faviconTurnOutcome does not trigger red', () => {
  const { summarize } = internals
  const l = list([row('a')], { a: { seq: 5, code: 'E' } })
  const s = summarize(l, new Map([['a', st()]]), {}, new Set(['a']))
  assert.equal(s.kind, 'idle')
  assert.deepEqual(s.counts, { red: 0, yellow: 0, green: 0, loading: 0 })
  assert.deepEqual(s.ack, [])
})

test('archived Session with pendingInteraction, completionUnread, or running does not trigger yellow, green, or loading', () => {
  const { summarize } = internals
  const l = list([
    row('y'),
    row('g'),
    row('r', { running: true }),
    row('p'),
    row('c', { origin: 'subagent', parentId: 'p' }),
  ])
  l.projectionsBySession.p = { values: { subagentCatalog: [{ id: 'c' }] } }
  const statuses = new Map([
    ['y', st({ pendingInteraction: { kind: 'approval' } })],
    ['g', st({ completionUnread: true })],
    ['r', st({ running: true })],
    ['c', st({ running: true })],
  ])
  const s = summarize(l, statuses, {}, new Set(['y', 'g', 'r', 'p']))
  assert.equal(s.kind, 'idle')
  assert.deepEqual(s.counts, { red: 0, yellow: 0, green: 0, loading: 0 })
})

test('archiving clears status and unarchiving restores it', () => {
  const { summarize } = internals
  const l = list([row('a'), row('b')], { a: { seq: 4, code: 'E' } })
  const statuses = new Map([
    ['a', st()],
    ['b', st({ pendingInteraction: { kind: 'question' } })],
  ])

  assert.equal(summarize(l, statuses, {}, new Set()).kind, 'red')
  assert.equal(summarize(l, statuses, {}, new Set(['a'])).kind, 'yellow')
  assert.equal(summarize(l, statuses, {}, new Set(['a', 'b'])).kind, 'idle')
  assert.equal(summarize(l, statuses, {}, new Set()).kind, 'red')
})

test('archived Session opened in mainView acknowledges its failure without triggering red', () => {
  const { summarize } = internals
  const l = list([row('a', { retainedBy: { mainView: 1 } })], { a: { seq: 8, code: 'E' } })
  const s = summarize(l, new Map([['a', st()]]), {}, new Set(['a']))
  assert.equal(s.kind, 'idle')
  assert.deepEqual(s.ack, [['a', 8]])
})

test('plugin injects workspaces, waits for workspaces ready on first run, and reacts to archive changes', () => {
  assert.ok(plugin.inject.includes('workspaces'))

  const makeStore = (initial) => {
    let value = initial
    const listeners = new Set()
    return {
      getSnapshot: () => value,
      subscribe: (fn) => {
        listeners.add(fn)
        return () => { listeners.delete(fn) }
      },
      set: (next) => {
        value = next
        for (const fn of listeners) fn()
      },
      listenerCount: () => listeners.size,
    }
  }

  const sessionsList = makeStore({
    phase: 'ready',
    ids: ['arch', 'live'],
    byId: {
      arch: row('arch'),
      live: row('live'),
    },
    projectionsBySession: {
      arch: { values: { faviconTurnOutcome: { seq: 10, code: 'ERR' } } },
    },
  })
  const sessionStatus = makeStore(new Map([['arch', st()], ['live', st()]]))
  const workspacesList = makeStore({ phase: 'pending', archivedSessionIds: [] })
  const localeStore = makeStore('en')

  const storage = new Map()
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, v) },
    },
  })
  const titleState = { value: 'Home — DeepSeek Harness' }
  const fakeLink = { id: '', rel: '', type: '', href: '', remove() {} }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => tag === 'link'
      ? { ...fakeLink }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  }

  const cleanups = []
  const ctx = {
    sessions: { list: sessionsList },
    uiSession: { sessionStatus },
    workspaces: { list: workspacesList },
    locale: {
      bind: () => key => ({ red: 'Failed', yellow: 'Waiting', green: 'Done', loading: 'Running' }[key] ?? key),
      register: () => () => {},
      subscribe: localeStore.subscribe,
    },
    effect: (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
    on: () => () => {},
  }

  try {
    plugin.apply(ctx)

    // Still pending workspaces: must not initialize acks or paint archived failure.
    assert.equal(storage.get('dsh-favicon-status.ack.v1'), undefined)
    assert.equal(titleState.value, 'Home — DeepSeek Harness')

    // Workspaces becomes ready with 'arch' archived: 'arch' must NOT be acknowledged on first run.
    workspacesList.set({ phase: 'ready', archivedSessionIds: ['arch'] })
    assert.deepEqual(JSON.parse(storage.get('dsh-favicon-status.ack.v1')), {})
    assert.equal(titleState.value, 'Home — DeepSeek Harness')

    // Unarchiving 'arch' restores its red failure state.
    workspacesList.set({ phase: 'ready', archivedSessionIds: [] })
    assert.equal(titleState.value, '\u2715 1 Failed \u00b7 Home — DeepSeek Harness')

    // Re-archiving 'arch' clears it back to idle.
    workspacesList.set({ phase: 'ready', archivedSessionIds: ['arch'] })
    assert.equal(titleState.value, 'Home — DeepSeek Harness')

    assert.equal(workspacesList.listenerCount(), 1)
    for (const fn of cleanups) fn()
    assert.equal(workspacesList.listenerCount(), 0)
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

// ---------- main Session only ----------

test('plugin injects uiSession.sessionStatus (DSH >= 0.2.3-alpha.1)', () => {
  assert.ok(plugin.inject.includes('uiSession'))
  assert.ok(plugin.inject.includes('uiSession.sessionStatus'))
})

test('subagent failure never turns the favicon red', () => {
  const { summarize } = internals
  const l = list([row('p'), row('c', { origin: 'subagent', parentId: 'p' })], { c: { seq: 3, code: 'RATE_LIMIT' } })
  l.projectionsBySession.p = { values: { subagentCatalog: [{ id: 'c' }] } }
  const s = summarize(l, new Map([['p', st()], ['c', st({ completionUnread: true })]]), {})
  assert.equal(s.kind, 'idle')
  assert.equal(s.counts.red, 0)
  assert.deepEqual(s.ack, [])
})

test('cataloged child without origin metadata is still treated as a subagent', () => {
  const { summarize } = internals
  const l = list([row('p'), row('c')], { c: { seq: 3, code: 'SERVER' } })
  l.projectionsBySession.p = { values: { subagentCatalog: [{ id: 'c' }] } }
  assert.equal(summarize(l, new Map(), {}).kind, 'idle')
})

test('side conversation failure is ignored; main failure still shows', () => {
  const { summarize } = internals
  const l = list([row('m'), row('side', { origin: 'side', parentId: 'm' })], {
    side: { seq: 2, code: 'E' },
    m: { seq: 9, code: 'E' },
  })
  const s = summarize(l, new Map(), {})
  assert.equal(s.kind, 'red')
  assert.equal(s.counts.red, 1)
})

test('subagent waiting or unread does not show yellow or green', () => {
  const { summarize } = internals
  const l = list([row('p'), row('c', { origin: 'subagent', parentId: 'p' })])
  const s = summarize(l, new Map([['c', st({ pendingInteraction: { kind: 'approval' }, completionUnread: true })]]), {})
  assert.equal(s.kind, 'idle')
})

// ---------- Session row failure marker ----------

test('isFailed: only a fresh, non-running outcome counts', () => {
  const { isFailed } = internals
  assert.equal(isFailed(null, false, undefined), false, 'no outcome')
  assert.equal(isFailed({ seq: 4, code: 'E' }, false, undefined), true)
  assert.equal(isFailed({ seq: 4, code: 'E' }, true, undefined), false, 'retry in flight')
  assert.equal(isFailed({ seq: 4, code: 'E' }, false, 4), false, 'already acknowledged')
  assert.equal(isFailed({ seq: 4, code: 'E' }, false, 3), true, 'newer failure than the ack')
  assert.equal(isFailed({ seq: 9, code: 'E' }, false, 4), true, 'second break re-arms an acked row')
})

test('failureText names known codes, falls back to the raw code', () => {
  const { failureText } = internals
  const words = {
    'failed.unknown': 'turn ended with an error',
    'failed.interrupted': 'interrupted before finishing',
    'failed.signedOut': 'signed out mid-turn',
    'failed.generic': 'failed',
  }
  const t = key => words[key] ?? key
  assert.equal(failureText('UNKNOWN', t), 'turn ended with an error')
  assert.equal(failureText('INTERRUPTED', t), 'interrupted before finishing')
  assert.equal(failureText('ACCOUNT_SIGNED_OUT', t), 'signed out mid-turn')
  assert.equal(failureText('RATE_LIMIT', t), 'failed (RATE_LIMIT)')
})

test('failedRows marks exactly the broken rows', () => {
  const { failedRows } = internals
  const l = list(
    [row('a'), row('b'), row('c'), row('child', { origin: 'subagent', parentId: 'a' }), row('blank', { blank: true })],
    { a: { seq: 2, code: 'E' }, b: { seq: 5, code: 'INTERRUPTED' }, c: null, child: { seq: 1, code: 'E' }, blank: { seq: 1, code: 'E' } },
  )
  const statuses = new Map([['b', st({ running: true })]])

  const marks = failedRows(l, statuses, { a: 2 })
  assert.deepEqual([...marks.keys()], [], 'acked, running, clean, child and blank rows are unmarked')

  const fresh = failedRows(l, statuses, {})
  assert.deepEqual([...fresh.keys()], ['a'], 'b still excluded while its retry runs')
  assert.deepEqual(fresh.get('a'), { seq: 2, code: 'E' })

  statuses.set('b', st())
  assert.deepEqual([...failedRows(l, statuses, {}).keys()], ['a', 'b'])

  assert.equal(failedRows(l, statuses, {}, new Set(['a'])).has('a'), false, 'archived rows are unmarked')
})

test('a row without a projection value is not marked and does not throw', () => {
  const { failedRows } = internals
  const l = { phase: 'ready', ids: ['a'], byId: { a: row('a') } }
  assert.equal(failedRows(l, new Map(), {}).size, 0)
})

test('row-marks store notifies only on a real change', () => {
  const { createRowMarks } = internals
  const store = createRowMarks()
  const seen = []
  const off = store.subscribe(() => seen.push([...store.getSnapshot().keys()]))

  const first = new Map([['a', { seq: 1, code: 'E' }]])
  store.publish(first)
  assert.equal(store.getSnapshot(), first)

  store.publish(new Map([['a', { seq: 1, code: 'E' }]]))
  assert.equal(seen.length, 1, 'an equal map does not re-render rows')

  store.publish(new Map())
  assert.deepEqual(seen, [[ 'a' ], []])
  off()
  store.publish(new Map([['b', { seq: 2, code: 'E' }]]))
  assert.equal(seen.length, 2, 'unsubscribe stops notifications')
})

test('one unavailable seat does not take the other seat or the favicon down', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = new Map([['dsh-favicon-status.ack.v1', JSON.stringify({})]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, v) } },
  })
  const titleState = { value: 'Home — DeepSeek Harness' }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const listState = () => ({ phase: 'ready', ids: ['a'], byId: { a: row('a') }, projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } } })
  const store = { getSnapshot: listState, subscribe: () => () => {} }
  const registered = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => ({ phase: 'ready', archivedSessionIds: [] }), subscribe: () => () => {} } },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { fn() },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => {
        if (seat === 'sidebar.session.row.trailing') throw new Error('single slot is occupied')
        return fn()
      },
      register: spec => { registered.push(spec.name); return () => {} },
    },
  }
  try {
    plugin.apply(ctx)
    assert.deepEqual(registered, ['sidebar.footer.action', 'sidebar.session.row.hover', 'plugins.bundle.config'],
      'the seats after the rejected one still mount')
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the favicon state still runs')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('plugin registers both row seats with their locale words', () => {
  const registered = []
  const cleanups = []
  let mounted = []
  const injectedSeats = []
  let registeredWords
  let localeRegistered = ''
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => {} } })
  globalThis.document = {
    title: 'Home — DeepSeek Harness',
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = () => ({ getSnapshot: () => ({ phase: 'ready', ids: [], byId: {}, projectionsBySession: {} }), subscribe: () => () => {} })
  const ctx = {
    sessions: { list: store() },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store() },
    locale: {
      bind: () => key => key,
      register: (ns, words) => { localeRegistered = ns; registeredWords = words; return () => {} },
      subscribe: () => () => {},
    },
    effect: fn => { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => { injectedSeats.push(seat); return fn() },
      register: (options, Component) => {
        registered.push({ options, Component })
        return () => { const at = registered.findIndex(entry => entry.options === options); if (at >= 0) registered.splice(at, 1) }
      },
    },
  }
  try {
    plugin.apply(ctx)
    mounted = registered.map(entry => entry.options.name)
    assert.equal(registered.length, 4, 'both row seats, the footer entry and the settings panel are mounted')
    for (const fn of cleanups) fn()
    assert.equal(registered.length, 0, 'teardown unregisters every seat')
    assert.deepEqual(mounted.sort(),
      ['plugins.bundle.config', 'sidebar.footer.action', 'sidebar.session.row.hover', 'sidebar.session.row.trailing'])
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }

  assert.equal(localeRegistered, 'dsh-favicon-status')
  assert.ok(Array.isArray(mounted), 'mounted seats were observed before teardown')
  assert.deepEqual(injectedSeats,
    ['sidebar.session.row.trailing', 'sidebar.footer.action', 'sidebar.session.row.hover', 'plugins.bundle.config'])
  for (const words of ['failed.unknown', 'failed.interrupted', 'failed.signedOut', 'failed.generic', 'failed.aria',
    'settings.heading', 'settings.hint', 'settings.reset',
    'settings.badge', 'settings.badge.hint', 'settings.title', 'settings.title.hint',
    'settings.rowMark', 'settings.rowMark.hint', 'settings.failedList', 'settings.failedList.hint',
    'failedList.title', 'failedList.aria', 'failedList.now']) {
    for (const language of ['en', 'vi', 'zh-CN']) {
      assert.equal(typeof registeredWords[language][words], 'string', `${language} ${words}`)
    }
  }
})

test('opening a failed Session clears the prefix and row mark at once; the mark keeps the tab', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = new Map([['dsh-favicon-status.ack.v1', JSON.stringify({})]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, v) } },
  })
  const titleState = { value: 'Home — DeepSeek Harness' }
  // The page's real head, so the painted favicon link can be observed: the
  // painter owns one `link[rel~="icon"]` while a state is showing.
  const head = {
    children: [],
    appendChild(el) { this.children.push(el) },
  }
  const faviconLink = () => head.children.find(el => el.rel === 'icon')
  const context = {
    drawImage() {}, beginPath() {}, moveTo() {}, arcTo() {}, closePath() {},
    arc() {}, stroke() {}, fill() {}, fillText() {}, save() {}, restore() {}, translate() {}, scale() {},
  }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head,
    querySelector: () => null,
    querySelectorAll: selector => (selector === 'link[rel~="icon"]' ? head.children.filter(el => el.rel === 'icon') : []),
    createElement: tag => (tag === 'link'
      ? {
        id: '', rel: '', type: '', href: '', parentNode: head, nextSibling: null,
        getAttribute: () => null,
        remove() {
          const index = head.children.indexOf(this)
          if (index >= 0) head.children.splice(index, 1)
        },
      }
      : { width: 0, height: 0, getContext: () => context, toDataURL: () => 'data:image/png;base64,AAAA' }),
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const makeStore = (initial) => {
    let value = initial
    const listeners = new Set()
    return {
      getSnapshot: () => value,
      subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
      set: (next) => { value = next; for (const fn of listeners) fn() },
    }
  }
  const sessionsList = makeStore(list([row('a')], { a: { seq: 5, code: 'E' } }))
  const sessionStatus = makeStore(new Map([['a', st()]]))
  const workspacesList = makeStore({ phase: 'ready', archivedSessionIds: [] })
  const sync = []
  const seats = new Map()
  const ctx = {
    sessions: { list: sessionsList },
    uiSession: { sessionStatus },
    workspaces: { list: workspacesList },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { sync.push(fn) },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => fn(),
      register: (options, Component) => { seats.set(options.id ?? options.name, Component); return () => {} },
    },
  }
  try {
    assert.equal(plugin.apply(ctx), undefined, 'apply returns no effect handle for Cordis to reject')
    for (const fn of sync) fn()
    // The sidebar seat is the only supported reader of the marks; the props it
    // receives carry the store the favicon publishes into.
    const rowMarks = seats.get('dsh-favicon-status-failed-icon')({}).props.marks
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the failure is announced first')
    assert.equal(rowMarks.getSnapshot().has('a'), true, 'the row is marked first')
    assert.equal(faviconLink()?.href, 'data:image/png;base64,AAAA', 'the favicon paints the failure first')
    // Opening the Session acknowledges the failure: the next list notification must clear both.
    sessionsList.set(list([row('a', { retainedBy: { mainView: 1 } })], { a: { seq: 5, code: 'E' } }))
    assert.equal(titleState.value, 'Home — DeepSeek Harness', 'the title prefix is cleared too')
    assert.equal(rowMarks.getSnapshot().has('a'), false, 'the row mark is cleared too')
    // The domain mark owns the tab in every state: the ack repaints it as the
    // bare domain icon instead of releasing the link.
    assert.equal(faviconLink()?.href, 'data:image/png;base64,AAAA', 'the bare domain mark repaints in the same update')
    internals.lastApply.settings.set({ domainMark: false })
    assert.equal(faviconLink(), undefined, 'with the mark off the painted link is released as before')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('the Chinese dictionary is registered under the stock zh id as well as zh-CN', () => {
  let words
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => {} } })
  globalThis.document = {
    title: '',
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = { getSnapshot: () => ({ phase: 'ready', ids: [], byId: {}, projectionsBySession: {} }), subscribe: () => () => {} }
  try {
    plugin.apply({
      sessions: { list: store },
      uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
      workspaces: { list: store },
      locale: { bind: () => key => key, register: (ns, registered) => { words = registered; return () => {} }, subscribe: () => () => {} },
      effect: fn => fn(),
      on: () => () => {},
    })
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
  assert.ok(words.zh, 'stock DSH Chinese id is zh')
  assert.deepEqual(words.zh, words['zh-CN'], 'both ids carry the same dictionary')
})
test('a throwing module loader does not disable the favicon or title', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = new Map([['dsh-favicon-status.ack.v1', JSON.stringify({})]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, v) } },
  })
  const titleState = { value: 'Home — DeepSeek Harness' }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = {
    getSnapshot: () => ({ phase: 'ready', ids: ['a'], byId: { a: row('a') }, projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } } }),
    subscribe: () => () => {},
  }
  const sync = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { sync.push(fn) },
    on: () => () => {},
    slots: { inject: (seat, fn) => fn(), register: () => () => {} },
  }
  loaderFails = true
  try {
    plugin.apply(ctx)
    for (const fn of sync) fn()
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the core status still runs')
  } finally {
    loaderFails = false
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('a seat registration failure keeps the seat mounted before it and the favicon working', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = new Map([['dsh-favicon-status.ack.v1', JSON.stringify({})]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, v) } },
  })
  const titleState = { value: 'Home — DeepSeek Harness' }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = {
    getSnapshot: () => ({ phase: 'ready', ids: ['a'], byId: { a: row('a') }, projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } } }),
    subscribe: () => () => {},
  }
  const sync = []
  const mountedSeats = []
  let disposed = 0
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { sync.push(fn) },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => {
        if (seat === 'sidebar.session.row.hover') throw new Error('seat is not declared')
        return fn()
      },
      register: spec => { mountedSeats.push(spec.name); return () => { disposed++ } },
    },
  }
  try {
    plugin.apply(ctx)
    for (const fn of sync) fn()
    assert.deepEqual(mountedSeats,
      ['sidebar.session.row.trailing', 'sidebar.footer.action', 'plugins.bundle.config'],
      'the seats mounted before and after the rejected one stay')
    assert.equal(disposed, 0, 'no seat is torn down by another seat failing')
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the core status still runs')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

// ---------- Row marker placement (2026-12-02 amendment) ----------

test('a failed row that core also calls completed-unread still carries a mark', () => {
  const { failedRows } = internals
  const l = list([row('a')], { a: { seq: 4, code: 'E' } })
  const statuses = new Map([['a', st({ completionUnread: true })]])
  assert.deepEqual([...failedRows(l, statuses, {}).keys()], ['a'],
    'core paints its own finished dot in the leading cell, so the mark must not depend on that cell being idle')
})

test('seats are registered only where core leaves room', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = new Map([['dsh-favicon-status.ack.v1', JSON.stringify({})]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, v) } },
  })
  globalThis.document = {
    title: 'Home — DeepSeek Harness',
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = {
    getSnapshot: () => ({ phase: 'ready', ids: [], byId: {}, projectionsBySession: {} }),
    subscribe: () => () => {},
  }
  const requested = []
  const registered = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { fn() },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => { requested.push(seat); return fn() },
      register: spec => { registered.push(spec.name); return () => {} },
    },
  }
  try {
    plugin.apply(ctx)
    assert.deepEqual(registered,
      ['sidebar.session.row.trailing', 'sidebar.footer.action', 'sidebar.session.row.hover', 'plugins.bundle.config'])
    assert.equal(requested.includes('sidebar.session.row.leading'), false,
      'the leading cell belongs to core status dots and cannot carry the mark')
    assert.equal(requested.includes('sidebar.toggle.badge'), false,
      'the toggle badge is a single seat core already occupies; registering there throws')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

// ---------- feature switches ----------

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, value) },
    dump: () => Object.fromEntries(map),
  }
}

test('stored switches keep defaults for missing fields and drop junk', () => {
  const { normalizeSettings } = internals
  const defaults = { badge: true, title: true, rowMark: true, failedList: true, domainMark: true }
  assert.deepEqual(normalizeSettings(undefined), defaults)
  assert.deepEqual(normalizeSettings(null), defaults)
  assert.deepEqual(normalizeSettings([]), defaults)
  assert.deepEqual(normalizeSettings({ badge: false }), { ...defaults, badge: false })
  assert.deepEqual(
    normalizeSettings({ badge: 'no', title: 0, rowMark: null, extra: true }),
    defaults,
    'non-booleans fall back and unknown keys are dropped',
  )
})

test('a fresh browser starts with every feature on', () => {
  const { createSettings } = internals
  const settings = createSettings(memoryStorage())
  assert.deepEqual(settings.getSnapshot(), { badge: true, title: true, rowMark: true, failedList: true, domainMark: true })
})

test('an unreadable store falls back to defaults instead of throwing', () => {
  const { createSettings } = internals
  assert.deepEqual(createSettings(memoryStorage({ 'dsh-favicon-status.settings.v1': '{oops' })).getSnapshot(),
    { badge: true, title: true, rowMark: true, failedList: true, domainMark: true })
  const hostile = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
  const settings = createSettings(hostile)
  assert.deepEqual(settings.getSnapshot(), { badge: true, title: true, rowMark: true, failedList: true, domainMark: true })
  assert.doesNotThrow(() => { settings.set({ badge: false }) }, 'a refused write still applies in memory')
  assert.equal(settings.getSnapshot().badge, false)
})

test('flipping a switch persists it and notifies once', () => {
  const { createSettings } = internals
  const storage = memoryStorage()
  const settings = createSettings(storage)
  const seen = []
  const off = settings.subscribe(() => seen.push(settings.getSnapshot()))
  settings.set({ title: false })
  assert.deepEqual(settings.getSnapshot(), { badge: true, title: false, rowMark: true, failedList: true, domainMark: true })
  assert.deepEqual(JSON.parse(storage.dump()['dsh-favicon-status.settings.v1']),
    { badge: true, title: false, rowMark: true, failedList: true, domainMark: true })
  assert.equal(seen.length, 1)
  settings.set({ title: false })
  assert.equal(seen.length, 1, 'a write that changes nothing does not repaint')
  off()
  settings.set({ badge: false })
  assert.equal(seen.length, 1, 'unsubscribe stops notifications')
  assert.equal(createSettings(memoryStorage()).getSnapshot().badge, true, 'the store is per browser')
})

test('reset restores every feature and only notifies a changed store', () => {
  const { createSettings } = internals
  const store = memoryStorage({ 'dsh-favicon-status.settings.v1': JSON.stringify({ badge: false, title: false, rowMark: false, failedList: false }) })
  const settings = createSettings(store)
  const seen = []
  settings.subscribe(() => seen.push(settings.getSnapshot()))
  assert.deepEqual(settings.getSnapshot(), { badge: false, title: false, rowMark: false, failedList: false, domainMark: true })
  settings.reset()
  assert.deepEqual(settings.getSnapshot(), { badge: true, title: true, rowMark: true, failedList: true, domainMark: true })
  assert.equal(seen.length, 1)
  settings.reset()
  assert.equal(seen.length, 1, 'resetting an untouched store notifies nothing')
})

test('the settings panel renders one switch per feature and writes the browser store', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = memoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  globalThis.document = {
    title: 'Home — DeepSeek Harness',
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = () => ({ getSnapshot: () => ({ phase: 'ready', ids: [], byId: {}, projectionsBySession: {} }), subscribe: () => () => {} })
  const mounted = []
  const ctx = {
    sessions: { list: store() },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store() },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { fn() },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => fn(),
      register: (options, Component) => { mounted.push({ options, Component }); return () => {} },
    },
  }
  try {
    plugin.apply(ctx)
    const panel = mounted.find(entry => entry.options.name === 'plugins.bundle.config')
    assert.ok(panel !== undefined, 'the panel registers on the bundle config seat')
    assert.equal(panel.options.key, PACKAGE_NAME, 'the key is the bundle package name the page dispatches')

    // The registration is the guarded wrapper; render the component it builds.
    const element = panel.Component({ t: key => key })
    const tree = element.type(element.props)
    const switches = []
    const walk = node => {
      if (node === null || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const child of node) walk(child); return }
      if (node.props?.role === 'switch') switches.push(node)
      walk(node.children)
      if (node.props?.children !== undefined) walk(node.props.children)
    }
    walk(tree)
    assert.deepEqual(switches.map(node => node.props['aria-label']).sort(),
      ['settings.badge', 'settings.domainMark', 'settings.failedList', 'settings.rowMark', 'settings.title'], 'one switch per feature')
    assert.ok(switches.every(node => node.props['aria-checked'] === true), 'every feature starts on')

    const titleSwitch = switches.find(node => node.props['aria-label'] === 'settings.title')
    titleSwitch.props.onClick()
    const written = JSON.parse(storage.dump()['dsh-favicon-status.settings.v1'])
    assert.deepEqual(written, { badge: true, title: false, rowMark: true, failedList: true, domainMark: true }, 'the switch writes the store')

    const rerendered = panel.Component({ t: key => key })
    const reloadedTree = rerendered.type(rerendered.props)
    const after = []
    const walkAgain = node => {
      if (node === null || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const child of node) walkAgain(child); return }
      if (node.props?.role === 'switch') after.push(node)
      walkAgain(node.children)
      if (node.props?.children !== undefined) walkAgain(node.props.children)
    }
    walkAgain(reloadedTree)
    assert.equal(after.find(node => node.props['aria-label'] === 'settings.title').props['aria-checked'], false,
      'a re-render reflects the stored value')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('a browser that throws on localStorage still paints every surface', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const titleState = { value: 'Home — DeepSeek Harness' }
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = {
    getSnapshot: () => ({ phase: 'ready', ids: ['a'], byId: { a: row('a') }, projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } } }),
    subscribe: () => () => {},
  }
  const registered = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { fn() },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => fn(),
      register: options => { registered.push(options.name); return () => {} },
    },
  }
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('storage is blocked by policy') },
    })
    assert.doesNotThrow(() => plugin.apply(ctx), 'a blocked storage property is not an apply failure')
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the tab status still paints')
    assert.deepEqual(registered,
      ['sidebar.session.row.trailing', 'sidebar.footer.action', 'sidebar.session.row.hover', 'plugins.bundle.config'])
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('switches turn every surface off and on again in one update', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = memoryStorage({ 'dsh-favicon-status.ack.v1': JSON.stringify({}) })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  const titleState = { value: 'Home — DeepSeek Harness' }
  const links = []
  const removed = []
  globalThis.document = {
    get title() { return titleState.value },
    set title(v) { titleState.value = v },
    head: { appendChild: el => { links.push(el) } },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() { removed.push(this) } }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  const store = {
    getSnapshot: () => ({ phase: 'ready', ids: ['a'], byId: { a: row('a') }, projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } } }),
    subscribe: () => () => {},
  }
  const mounted = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    effect: fn => { fn() },
    on: () => () => {},
    slots: {
      inject: (seat, fn) => fn(),
      register: (options, Component) => { mounted.push({ options, Component }); return () => {} },
    },
  }
  try {
    plugin.apply(ctx)
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'defaults paint the prefix')
    assert.equal(links.length, 1, 'defaults take over the favicon')

    const mark = () => {
      const seat = mounted.find(entry => entry.options.id === 'dsh-favicon-status-failed-icon')
      const element = seat.Component({ sessionId: 'a', t: key => key })
      return element.type(element.props)
    }
    assert.notEqual(mark(), null, 'defaults mark the failed row')

    const panel = mounted.find(entry => entry.options.name === 'plugins.bundle.config')
    const switchFor = label => {
      const element = panel.Component({ t: key => key, view: 'page' })
      const found = []
      const walk = node => {
        if (node === null || typeof node !== 'object') return
        if (Array.isArray(node)) { for (const child of node) walk(child); return }
        if (node.props?.role === 'switch' && node.props['aria-label'] === label) found.push(node)
        walk(node.children)
        if (node.props?.children !== undefined) walk(node.props.children)
      }
      walk(element.type(element.props))
      assert.ok(found[0] !== undefined, `the panel renders the "${label}" switch`)
      return found[0]
    }

    switchFor('settings.title').props.onClick()
    assert.equal(titleState.value, 'Home — DeepSeek Harness', 'the title switch clears the prefix at once')
    switchFor('settings.badge').props.onClick()
    assert.equal(removed.length, 0, 'with the mark on the tab stays owned while idle')
    switchFor('settings.domainMark').props.onClick()
    assert.equal(removed.length, 1, 'the mark off hands the original icon back')
    switchFor('settings.rowMark').props.onClick()
    assert.equal(mark(), null, 'the mark switch removes the row mark')

    switchFor('settings.title').props.onClick()
    switchFor('settings.badge').props.onClick()
    switchFor('settings.rowMark').props.onClick()
    switchFor('settings.domainMark').props.onClick()
    assert.equal(titleState.value, '\u2715 1 red \u00b7 Home — DeepSeek Harness', 'the prefix comes back')
    assert.equal(links.length, 2, 'the favicon is taken over again')
    assert.notEqual(mark(), null, 'the mark comes back')
    assert.deepEqual(JSON.parse(storage.dump()['dsh-favicon-status.ack.v1']), {},
      'switching surfaces never touches the acknowledgement store')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

// ---------- failed-session footer ----------

test('relative time matches the sidebar time column', () => {
  const { relativeTime } = internals
  const now = 1_700_000_000_000
  assert.equal(relativeTime(now - 10_000, now), 'now')
  assert.equal(relativeTime(now - 5 * 60_000, now), '5m')
  assert.equal(relativeTime(now - 3 * 3_600_000, now), '3h')
  assert.equal(relativeTime(now - 2 * 86_400_000, now), '2d')
  assert.equal(relativeTime(now - 20 * 86_400_000, now), '2w')
  assert.equal(relativeTime(now + 60_000, now), 'now', 'clock skew never shows a negative age')
  assert.equal(relativeTime(undefined, now), '')
})

test('the footer list carries names, ages, and the newest failure first', () => {
  const { failedEntries } = internals
  const now = 1_700_000_000_000
  // `seq` is a per-Session log position: the older failure has the higher one.
  const marks = new Map([
    ['old', { seq: 90, code: 'E' }],
    ['fresh', { seq: 2, code: 'X' }],
    ['gone', { seq: 11, code: 'E' }],
  ])
  const l = {
    ids: ['old', 'fresh', 'gone'],
    byId: {
      old: row('old', { displayTitle: 'Old break', updatedAt: now - 3_600_000 }),
      fresh: row('fresh', { displayTitle: 'Fresh break', updatedAt: now - 60_000 }),
    },
    projectionsBySession: {},
  }
  const entries = failedEntries(l, marks, now)
  assert.deepEqual(entries, [
    { id: 'fresh', title: 'Fresh break', time: '1m', seq: 2 },
    { id: 'old', title: 'Old break', time: '1h', seq: 90 },
  ], 'the most recently updated row leads, whatever its log position; an unlisted row is dropped')
  assert.equal(failedEntries(l, new Map(), now).length, 0)
})

test('an unchanged entry list does not notify the footer', () => {
  const { createEntryList } = internals
  const store = createEntryList()
  const seen = []
  const off = store.subscribe(() => seen.push(store.getSnapshot()))
  const first = [{ id: 'a', title: 'A', time: '1m', seq: 3 }]
  store.publish(first)
  assert.equal(store.getSnapshot(), first)
  store.publish([{ id: 'a', title: 'A', time: '1m', seq: 3 }])
  assert.equal(seen.length, 1, 'an equal list does not re-render')
  store.publish([])
  assert.equal(store.getSnapshot().length, 0)
  assert.equal(seen.length, 2)
  off()
  store.publish(first)
  assert.equal(seen.length, 2, 'unsubscribe stops notifications')
})

test('the footer entry appears for a failure, follows its switch, and clears with the mark', () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDocument = globalThis.document
  const prevMutationObserver = globalThis.MutationObserver
  const prevImage = globalThis.Image
  const storage = memoryStorage({ 'dsh-favicon-status.ack.v1': JSON.stringify({}) })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  globalThis.document = {
    title: 'Home — DeepSeek Harness',
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => tag === 'link'
      ? { id: '', rel: '', type: '', href: '', remove() {} }
      : { width: 0, height: 0, getContext: () => null },
  }
  globalThis.Image = class {}
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
  let current = row('a', { displayTitle: 'Fix webhooks', updatedAt: Date.now() - 60_000 })
  const pump = []
  const store = {
    getSnapshot: () => ({
      phase: 'ready',
      ids: ['a'],
      byId: { a: current },
      projectionsBySession: { a: { values: { faviconTurnOutcome: { seq: 3, code: 'E' } } } },
    }),
    subscribe: fn => { pump.push(fn); return () => {} },
  }
  const mounted = []
  const ctx = {
    sessions: { list: store },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    workspaces: { list: store },
    locale: {
      bind: () => (key, params) => (params === undefined ? key : `${key}(${params.n})`),
      register: () => () => {},
      subscribe: () => () => {},
    },
    effect: fn => { fn() },
    on: () => () => {},
    get: () => undefined,
    slots: {
      inject: (seat, fn) => fn(),
      register: (options, Component) => { mounted.push({ options, Component }); return () => {} },
    },
  }
  try {
    plugin.apply(ctx)
    const footer = mounted.find(entry => entry.options.name === 'sidebar.footer.action')
    const render = () => {
      const element = footer.Component({ t: undefined })
      return element === null ? null : element.type(element.props)
    }
    const tree = render()
    assert.notEqual(tree, null, 'a failure puts the entry beside Settings')
    const button = tree.children[0]
    assert.equal(button.props['aria-label'], 'failedList.aria(1)', 'the label counts the broken Sessions')

    const panel = mounted.find(entry => entry.options.name === 'plugins.bundle.config')
    const flip = label => {
      const element = panel.Component({ t: ctx.locale.bind(), view: 'page' })
      const found = []
      const walk = node => {
        if (node === null || typeof node !== 'object') return
        if (Array.isArray(node)) { for (const child of node) walk(child); return }
        if (node.props?.role === 'switch' && node.props['aria-label'] === label) found.push(node)
        walk(node.children)
        if (node.props?.children !== undefined) walk(node.props.children)
      }
      walk(element.type(element.props))
      return found[0]
    }
    flip('settings.failedList').props.onClick()
    assert.equal(render(), null, 'the switch removes the entry')
    flip('settings.failedList').props.onClick()
    assert.notEqual(render(), null, 'and brings it back')

    // Opening the Session acknowledges it, so the entry clears on its own.
    current = { ...current, retainedBy: { mainView: 1 } }
    for (const fn of pump) fn()
    assert.equal(render(), null, 'acknowledging the failure clears the entry')
    assert.equal(JSON.parse(storage.dump()['dsh-favicon-status.ack.v1']).a, 3, 'the acknowledgement is recorded')
  } finally {
    if (prevStorageDesc !== undefined) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc)
    else delete globalThis.localStorage
    globalThis.document = prevDocument
    globalThis.MutationObserver = prevMutationObserver
    globalThis.Image = prevImage
  }
})

test('the card sits above the trigger and stays inside the viewport', () => {
  const { placePopover } = internals
  const viewport = { width: 1280, height: 1000 }
  assert.deepEqual(placePopover({ top: 900, left: 300 }, viewport), { bottom: 106, left: 300 })
  assert.deepEqual(placePopover({ top: 900, left: -40 }, viewport), { bottom: 106, left: 8 },
    'a trigger at the left edge keeps an 8px inset')
  assert.deepEqual(placePopover({ top: 900, left: 1200 }, viewport), { bottom: 106, left: 1008 },
    'a trigger at the right edge pulls the card back inside')
  assert.deepEqual(placePopover({ top: 900, left: 300 }, { width: 200, height: 1000 }), { bottom: 106, left: 8 },
    'a viewport narrower than the card still starts at the edge')
})

test('the card lists every failure with its title and age', () => {
  const { renderFailedList } = internals
  const h = (type, props, ...children) => ({ type, props, children })
  const first = { current: null }
  const picked = []
  const entries = [
    { id: 'a', title: 'Fix webhooks', time: '2m', seq: 4 },
    { id: 'b', title: 'Migrate orders', time: '1h', seq: 1 },
  ]
  const card = renderFailedList(h, {
    entries, box: { bottom: 120, left: 24 }, t: key => key, first, onPick: id => picked.push(id),
  })
  assert.equal(card.props.role, 'dialog')
  assert.equal(card.props.style.position, 'fixed')
  assert.equal(card.props.style.bottom, '120px')
  assert.equal(card.props.style.left, '24px')
  assert.equal(card.props.style.overflowY, 'auto', 'a long list scrolls instead of running offscreen')
  assert.equal(card.props.style.maxHeight, 'min(60vh, 320px)')
  const header = card.children[0]
  assert.ok(header.children.join('').includes('failedList.title'))
  const rows = card.children.slice(1).flat()
  assert.deepEqual(rows.map(row => row.props.title), ['Fix webhooks', 'Migrate orders'])
  assert.equal(rows[0].props.ref, first, 'the first row takes focus')
  assert.equal(rows[1].props.ref, undefined)
  rows[1].props.onClick()
  assert.deepEqual(picked, ['b'], 'choosing a row reports its Session id')
})

test('a switch flipped in another tab is neither lost nor resurrected', () => {
  const { createSettings } = internals
  const shared = memoryStorage()
  const tabA = createSettings(shared)
  const tabB = createSettings(shared)
  tabA.set({ badge: false })
  tabB.set({ title: false })
  const stored = JSON.parse(shared.dump()['dsh-favicon-status.settings.v1'])
  assert.equal(stored.badge, false, "tab B's write keeps tab A's choice")
  assert.equal(stored.title, false)
  assert.equal(tabB.getSnapshot().badge, false, 'tab B now shows the merged state')
})

test('a storage event from another tab repaints this one', () => {
  const { createSettings } = internals
  const shared = memoryStorage()
  const handlers = []
  const target = { addEventListener: (type, fn) => { if (type === 'storage') handlers.push(fn) }, removeEventListener: () => {} }
  const settings = createSettings(shared, target)
  let seen = 0
  settings.subscribe(() => { seen++ })
  shared.setItem('dsh-favicon-status.settings.v1', JSON.stringify({ badge: false }))
  for (const fn of handlers) fn({ key: 'dsh-favicon-status.settings.v1' })
  assert.equal(settings.getSnapshot().badge, false)
  assert.equal(seen, 1)
  for (const fn of handlers) fn({ key: 'unrelated' })
  assert.equal(seen, 1, 'other keys are ignored')
})

test('the card root carries the ref that marks clicks inside it as inside', () => {
  const { renderFailedList } = internals
  const h = (type, props, ...children) => ({ type, props, children })
  const card = { current: null }
  const tree = renderFailedList(h, {
    entries: [{ id: 'a', title: 'A', time: '1m', seq: 1 }],
    box: { bottom: 10, left: 10 }, t: key => key, first: { current: null }, card, onPick: () => {},
  })
  assert.equal(tree.props.ref, card, 'without it a portaled card would close on its own row click')
})

test('when the browser refuses to save, earlier switches stay off for the session', () => {
  const { createSettings } = internals
  const refusing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') } }
  const settings = createSettings(refusing, null)
  settings.set({ badge: false })
  settings.set({ title: false })
  assert.equal(settings.getSnapshot().badge, false, 'a second flip does not revert the first')
  assert.equal(settings.getSnapshot().title, false)
})
