// The domain mark's tab ownership, rendered by the real apply() flow in a real
// DOM. The unit suite cannot see the painter's takeOver/release contract; this
// case exists because idle ownership is a behaviour change, not a refactor.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let internals
globalThis.__dshFaviconStatusTestHook = value => { internals = value }

/** A fresh DOM and plugin per test; React itself is shared through the module cache. */
function setup(html = '<div id="root"></div>') {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { pretendToBeVisual: true })
  const saved = {}
  for (const key of ['window', 'document', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT']) saved[key] = globalThis[key]
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.MutationObserver = dom.window.MutationObserver
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = require('react')
  const ReactDOM = require('react-dom')
  const { createRoot } = require('react-dom/client')

  let plugin
  dom.window.__ModuleLoader__ = { load: ({ factory }) => { plugin = factory(() => React) } }
  new Function('window', source)(dom.window)

  const observe = value => ({ getSnapshot: () => value, subscribe: () => () => {} })
  const disposers = []
  plugin.apply({
    sessions: { list: observe({ phase: 'ready', ids: [], byId: {} }) },
    workspaces: { list: observe({ phase: 'ready' }) },
    uiSession: { sessionStatus: observe(new Map()) },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    slots: {
      inject: (_, fn) => fn(),
      register: () => {},
    },
    get: () => undefined,
    effect: fn => { disposers.push(fn()) },
    on: () => {},
  })

  const root = createRoot(dom.window.document.querySelector('#root'))
  const act = fn => React.act(fn)
  const teardown = () => {
    act(() => root.unmount())
    for (const off of disposers.reverse()) if (typeof off === 'function') off()
    for (const [key, value] of Object.entries(saved)) globalThis[key] = value
  }
  // apply() publishes its live stores for tests; see the note in client.js.
  return { dom, React, ReactDOM, root, act, settings: internals.lastApply.settings, domain: internals.lastApply.domain, teardown }
}

test('with the mark on, idle keeps the plugin favicon; off restores the originals', () => {
  const env = setup()          // empty session list → summary.kind === 'idle'
  try {
    const doc = env.dom.window.document
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'mark owns the tab even when idle')
    // flip the switch off through the real settings store the effect subscribes to
    env.act(() => env.settings.set({ domainMark: false }))
    assert.ok(!doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'mark off → 0.4.0 behaviour: originals restored')
    env.act(() => env.settings.set({ domainMark: true }))
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'the mark takes the tab back')
  } finally { env.teardown() }
})

test('a settings flip repaints the mark without waiting for a Session tick', () => {
  const env = setup()
  try {
    const doc = env.dom.window.document
    const link = doc.querySelector('link[rel~="icon"]#dsh-favicon-status')
    assert.ok(link, 'owned from the first update')
    env.act(() => env.domain.set({ label: 'P' }))
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'a domain-store change keeps ownership')
  } finally { env.teardown() }
})
