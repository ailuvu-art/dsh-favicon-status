// The failed-session footer rendered by real React into a real DOM. The stub
// suite in favicon-status.test.mjs cannot see effect ordering, focus, or
// portals; these cases exist because each of them once broke unnoticed there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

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
  let footer
  dom.window.__ModuleLoader__ = { load: ({ factory }) => { plugin = factory(() => React) } }
  new Function('window', source)(dom.window)

  const observe = value => ({ getSnapshot: () => value, subscribe: () => () => {} })
  const opened = []
  const disposers = []
  plugin.apply({
    sessions: { list: observe({ phase: 'ready', ids: [], byId: {} }) },
    workspaces: { list: observe({ phase: 'ready' }) },
    uiSession: { sessionStatus: observe(new Map()) },
    locale: { bind: () => key => key, register: () => () => {}, subscribe: () => () => {} },
    slots: {
      inject: (_, fn) => fn(),
      register: (options, component) => { if (options.name === 'sidebar.footer.action') footer = component },
    },
    get: name => (name === 'uiWorkspace' ? { openSession: id => { opened.push(id) } } : undefined),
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
  return { dom, React, ReactDOM, root, act, footer, opened, teardown }
}

const ONE_FAILURE = [{ id: 'a', title: 'Fix webhooks', time: '2m', seq: 3 }]

test('opening the list moves focus to the first failed Session', () => {
  const env = setup()
  try {
    const element = env.footer({})
    element.props.failedList.publish(ONE_FAILURE)
    env.act(() => env.root.render(element))
    const doc = env.dom.window.document
    const trigger = doc.querySelector('button')
    trigger.focus()
    env.act(() => trigger.click())
    const dialog = doc.querySelector('[role=dialog]')
    assert.ok(dialog, 'the card renders on first open')
    assert.ok(doc.activeElement === dialog.querySelector('button'), 'focus is inside the card on the first open, not only the second')
  } finally {
    env.teardown()
  }
})

test('Escape returns focus to the trigger and the list reopens focused', () => {
  const env = setup()
  try {
    const element = env.footer({})
    element.props.failedList.publish(ONE_FAILURE)
    env.act(() => env.root.render(element))
    const doc = env.dom.window.document
    const trigger = doc.querySelector('button')
    env.act(() => trigger.click())
    env.act(() => doc.activeElement.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(doc.querySelector('[role=dialog]'), null, 'Escape closes the card')
    assert.ok(doc.activeElement === trigger, 'focus returns to the trigger')
    env.act(() => trigger.click())
    assert.equal(doc.activeElement.getAttribute('title'), 'Fix webhooks', 'a reopen focuses the first row again')
  } finally {
    env.teardown()
  }
})

test('choosing a row opens that Session and closes the card', () => {
  const env = setup()
  try {
    const element = env.footer({})
    element.props.failedList.publish(ONE_FAILURE)
    env.act(() => env.root.render(element))
    const doc = env.dom.window.document
    env.act(() => doc.querySelector('button').click())
    env.act(() => doc.querySelector('[role=dialog] button').click())
    assert.deepEqual(env.opened, ['a'])
    assert.equal(doc.querySelector('[role=dialog]'), null)
  } finally {
    env.teardown()
  }
})

test('the card portals out of a clipped drawer and still treats its own clicks as inside', () => {
  const env = setup('<div id="drawer" style="transform:translateX(0);overflow:hidden"><div id="root"></div></div><div id="portal"></div>')
  try {
    const doc = env.dom.window.document
    const host = doc.querySelector('#portal')
    const Portal = ({ children }) => env.ReactDOM.createPortal(children, host)
    const element = env.footer({ useDocumentPortal: () => Portal })
    element.props.failedList.publish(ONE_FAILURE)
    env.act(() => env.root.render(element))
    const trigger = doc.querySelector('#root button')
    env.act(() => trigger.click())
    const dialog = doc.querySelector('[role=dialog]')
    assert.ok(host.contains(dialog), 'the card mounts through the document portal')
    assert.ok(!doc.querySelector('#drawer').contains(dialog), 'so the drawer cannot clip it')
    const row = dialog.querySelector('button')
    env.act(() => row.dispatchEvent(new env.dom.window.Event('pointerdown', { bubbles: true, composed: true })))
    assert.ok(doc.querySelector('[role=dialog]'), 'a pointerdown on a portaled row does not close the card')
    env.act(() => doc.body.dispatchEvent(new env.dom.window.Event('pointerdown', { bubbles: true, composed: true })))
    assert.equal(doc.querySelector('[role=dialog]'), null, 'a pointerdown elsewhere does')
  } finally {
    env.teardown()
  }
})

test('an emptied list closes the card and a later failure does not reopen it', () => {
  const env = setup()
  try {
    const element = env.footer({})
    const list = element.props.failedList
    list.publish(ONE_FAILURE)
    env.act(() => env.root.render(element))
    const doc = env.dom.window.document
    env.act(() => doc.querySelector('button').click())
    env.act(() => list.publish([]))
    assert.equal(doc.querySelector('button'), null, 'nothing renders while nothing is broken')
    env.act(() => list.publish(ONE_FAILURE))
    assert.ok(doc.querySelector('button'), 'the trigger returns')
    assert.equal(doc.querySelector('[role=dialog]'), null, 'but the card stays closed until clicked')
  } finally {
    env.teardown()
  }
})
