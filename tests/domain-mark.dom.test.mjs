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
  for (const key of ['window', 'document', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT', 'matchMedia', 'FileReader', 'Image']) saved[key] = globalThis[key]
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.MutationObserver = dom.window.MutationObserver
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = require('react')
  const ReactDOM = require('react-dom')
  const { createRoot } = require('react-dom/client')

  let plugin
  let panel
  let schemeListener = null
  let themeHandler = null
  dom.window.__ModuleLoader__ = { load: ({ factory }) => { plugin = factory(() => React) } }
  new Function('window', source)(dom.window)

  // A matchMedia the test controls, so the boot effect's scheme listener can
  // be fired by hand; the plugin reads it through Node's globalThis.
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener: (_type, fn) => { schemeListener = fn },
    removeEventListener: () => {},
  })

  const observe = value => ({ getSnapshot: () => value, subscribe: () => () => {} })
  const disposers = []
  plugin.apply({
    sessions: { list: observe({ phase: 'ready', ids: [], byId: {} }) },
    workspaces: { list: observe({ phase: 'ready' }) },
    uiSession: { sessionStatus: observe(new Map()) },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    slots: {
      inject: (_, fn) => fn(),
      register: (options, component) => { if (options.name === 'plugins.bundle.config') panel = component },
    },
    get: () => undefined,
    effect: fn => { disposers.push(fn()) },
    on: (event, fn) => { if (event === 'theme/change') themeHandler = fn },
  })

  const root = createRoot(dom.window.document.querySelector('#root'))
  const act = fn => React.act(fn)
  const teardown = () => {
    act(() => root.unmount())
    for (const off of disposers.reverse()) if (typeof off === 'function') off()
    for (const [key, value] of Object.entries(saved)) globalThis[key] = value
  }
  // apply() publishes its live stores for tests; see the note in client.js.
  return {
    dom, React, ReactDOM, root, act, panel,
    settings: internals.lastApply.settings, domain: internals.lastApply.domain,
    themeFlip: () => themeHandler?.(),
    schemeFlip: () => schemeListener?.(),
    teardown,
  }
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

test('the This-domain section edits the per-origin store', () => {
  const env = setup()
  try {
    // The seat is the guarded wrapper: it renders with the live stores apply()
    // created, so assertions read the same store the painter subscribes to.
    env.act(() => env.root.render(env.panel({ view: 'page' })))
    const doc = env.dom.window.document
    const heading = [...doc.querySelectorAll('h4')].find(node => node.textContent === 'domain.heading')
    assert.ok(heading, 'the section renders its heading under the switches')
    const hueGroup = doc.querySelector('[role="group"][aria-label="domain.hue"]')
    assert.ok(hueGroup, 'the hue row renders')
    const swatches = [...hueGroup.querySelectorAll('button')]
    assert.equal(swatches.length, 9, 'Auto plus the eight palette swatches')
    assert.equal(swatches[0].getAttribute('aria-label'), 'domain.hue.auto')
    assert.equal(swatches[0].getAttribute('aria-pressed'), 'true', 'Auto starts pressed')
    assert.ok(swatches.slice(1).every(b => /^#[0-9a-f]{6}$/i.test(b.getAttribute('aria-label') ?? '')),
      'every swatch labels itself with its hex')

    env.act(() => swatches[7].click())        // PALETTE[6] = #bf5af2
    assert.deepEqual(env.domain.getSnapshot(), { hue: 6 }, 'the swatch writes the hue')
    env.act(() => swatches[0].click())        // Auto
    assert.deepEqual(env.domain.getSnapshot(), {}, 'Auto clears the hue override')

    const letter = doc.querySelector('input')
    assert.ok(letter, 'the letter input renders')
    // React shadows the value property to dedupe change events; the native
    // setter is the only way a synthesized event looks like real typing.
    const setValue = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value').set
    setValue.call(letter, 'p9!')
    env.act(() => letter.dispatchEvent(new env.dom.window.Event('input', { bubbles: true })))
    assert.deepEqual(env.domain.getSnapshot(), { label: 'P9' }, 'the input clips to two alphanumerics, uppercased')

    env.act(() => swatches[7].click())
    assert.deepEqual(env.domain.getSnapshot(), { hue: 6, label: 'P9' }, 'hue and label compose, neither drops the other')

    const clear = [...doc.querySelectorAll('button')].find(node => node.textContent === 'domain.clear')
    assert.ok(clear, 'the Clear button renders')
    env.act(() => clear.click())
    assert.deepEqual(env.domain.getSnapshot(), {}, 'Clear empties the per-origin store')
  } finally { env.teardown() }
})

test('the This-domain section follows the feature switch', () => {
  const env = setup()
  try {
    env.act(() => env.root.render(env.panel({ view: 'page' })))
    const doc = env.dom.window.document
    assert.ok(doc.querySelector('[role="group"][aria-label="domain.hue"]'), 'the feature defaults on')
    env.act(() => env.settings.set({ domainMark: false }))
    assert.ok(!doc.querySelector('[role="group"][aria-label="domain.hue"]'), 'the switch hides the whole section')
    env.act(() => env.settings.set({ domainMark: true }))
    assert.ok(doc.querySelector('[role="group"][aria-label="domain.hue"]'), 'and brings it back')
  } finally { env.teardown() }
})

test('a theme or scheme flip repaints the idle mark instead of dropping it', () => {
  const env = setup()
  try {
    const doc = env.dom.window.document
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'idle with the mark owns the tab')
    env.act(() => env.themeFlip())
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'theme/change keeps the mark owned')
    env.act(() => env.schemeFlip())
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'an OS scheme flip keeps the mark owned')
    // and it still survives an unrelated status tick afterwards
    env.act(() => env.domain.set({ label: 'P' }))
    assert.ok(doc.querySelector('link[rel~="icon"]#dsh-favicon-status'), 'the mark keeps working after the flip')
  } finally { env.teardown() }
})

test('upload caps decoded PNG bytes at 16 KB, matching the store', () => {
  const env = setup()
  try {
    let resizedUrl = ''
    globalThis.FileReader = class {
      readAsDataURL() {
        this.result = 'data:image/png;base64,AAAA'
        this.onload?.()
      }
    }
    globalThis.Image = class {
      naturalWidth = 64
      naturalHeight = 64
      set src(_value) { this.onload?.() }
    }
    env.dom.window.HTMLCanvasElement.prototype.getContext = () => ({
      clearRect() {},
      drawImage() {},
    })
    env.dom.window.HTMLCanvasElement.prototype.toDataURL = () => resizedUrl

    env.act(() => env.root.render(env.panel({ view: 'page' })))
    const doc = env.dom.window.document
    const fileInput = doc.querySelector('input[type="file"]')
    assert.ok(fileInput, 'the hidden file input renders')

    const pickFile = () => {
      Object.defineProperty(fileInput, 'files', {
        configurable: true,
        value: [new env.dom.window.File(['x'], 'logo.png', { type: 'image/png' })],
      })
      env.act(() => fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true })))
    }

    // 15,000 decoded bytes is under 16 KB (16,384), even though its base64 data URL exceeds 20,000 chars.
    const fits16Kb = 'data:image/png;base64,' + Buffer.alloc(15_000, 1).toString('base64')
    resizedUrl = fits16Kb
    pickFile()
    assert.equal(doc.querySelector('[role="alert"]')?.textContent ?? null, null, '15 KB decoded PNG raises no size alert')
    assert.equal(env.domain.getSnapshot().icon, fits16Kb, '15 KB decoded PNG is stored')

    // 16,385 decoded bytes is 1 byte over the 16 KB ceiling: rejected, prior icon preserved.
    resizedUrl = 'data:image/png;base64,' + Buffer.alloc(16_385, 1).toString('base64')
    pickFile()
    assert.equal(doc.querySelector('[role="alert"]')?.textContent, 'domain.tooLarge', 'over-16 KB decoded PNG shows tooLarge')
    assert.equal(env.domain.getSnapshot().icon, fits16Kb, 'rejected upload leaves stored icon untouched')
  } finally { env.teardown() }
})
