// The domain mark's pure decision layer: palette, hostname hash, letter.
// Harness identical to favicon-status.test.mjs: the client file runs under a
// window shim and publishes its pure internals through the test hook.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let internals
let plugin
globalThis.__dshFaviconStatusTestHook = value => { internals = value }
globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { plugin = factory(name => {
  if (name === 'react') {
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

test('palette has eight hues, first and last pinned', () => {
  const { PALETTE } = internals
  assert.equal(PALETTE.length, 8)
  assert.deepEqual(PALETTE, ['#f76b15', '#97d013', '#12a594', '#0091d3', '#5e5ce6', '#7c5cff', '#bf5af2', '#d6409f'])
})

test('hue index is stable, in range, and pins the demo hosts', () => {
  const { hueIndexFor } = internals
  assert.equal(hueIndexFor('dsh-prod.team'), 1)
  assert.equal(hueIndexFor('dsh-qa.team'), 4)
  assert.equal(hueIndexFor('dsh-prod.team'), hueIndexFor('dsh-prod.team'))
  for (const host of ['a.test', 'b.test', 'x.y.z.test', '']) assert.ok(hueIndexFor(host) >= 0 && hueIndexFor(host) < 8)
})

test('letter comes from the hostname, with a fallback', () => {
  const { letterFor } = internals
  assert.equal(letterFor('dsh-prod.team'), 'D')
  assert.equal(letterFor('api.example.com'), 'A')
  assert.equal(letterFor('9box.test'), '9')
  assert.equal(letterFor('192.168.1.10'), 'D')
  assert.equal(letterFor(''), 'D')
})

const OK_ICON = 'data:image/png;base64,' + globalThis.btoa('tiny')

test('normalizeDomain keeps only valid fields', () => {
  const { normalizeDomain } = internals
  assert.deepEqual(normalizeDomain({ hue: 3, label: 'p9', icon: OK_ICON }), { hue: 3, label: 'P9', icon: OK_ICON })
  assert.deepEqual(normalizeDomain({ hue: 8, label: 'toolong', icon: 'data:image/gif;base64,AAAA' }), { label: 'TO' })
  assert.deepEqual(normalizeDomain({ hue: 1.5, label: '!!' }), {})
  assert.deepEqual(normalizeDomain(null), {})
  assert.deepEqual(normalizeDomain({ label: ' 9a ' }), { label: '9A' })
})

test('oversized icons are dropped', () => {
  const { normalizeDomain, IDENTITY_LIMIT } = internals
  const big = 'data:image/png;base64,' + globalThis.btoa('x'.repeat(IDENTITY_LIMIT + 1))
  assert.deepEqual(normalizeDomain({ icon: big }), {})
})

test('store merges, clears, persists, and survives a throwing browser', () => {
  const saved = new Map()
  const storage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) }
  const store = internals.createDomainStore(storage)
  let seen = []
  store.subscribe(v => seen.push(v))
  store.set({ label: 'p' })
  assert.deepEqual(store.getSnapshot(), { label: 'P' })
  store.set({ hue: 3 })
  store.set({ hue: undefined })        // an explicit undefined patch field clears it
  assert.deepEqual(store.getSnapshot(), { label: 'P' })
  assert.deepEqual(JSON.parse(saved.get('dsh-favicon-status.domain.v1')), { label: 'P' })
  const afterFirst = seen.length
  store.set({ label: 'P' })            // no change → no notification
  assert.equal(seen.length, afterFirst)
  store.clear()
  assert.deepEqual(store.getSnapshot(), {})
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  const privateStore = internals.createDomainStore(broken)
  privateStore.set({ hue: 2 })
  assert.deepEqual(privateStore.getSnapshot(), { hue: 2 })
})

test('markBase: off is null, on is tile or icon, overrides win', () => {
  const { markBase } = internals
  assert.equal(markBase({ domainMark: false }, {}, 'dsh-prod.team'), null)
  assert.deepEqual(markBase({ domainMark: true }, {}, 'dsh-prod.team'), { mode: 'tile', hueIndex: 1, letter: 'D' })
  assert.deepEqual(markBase({ domainMark: true }, { hue: 6, label: 'P' }, 'dsh-prod.team'), { mode: 'tile', hueIndex: 6, letter: 'P' })
  assert.deepEqual(markBase({ domainMark: true }, { icon: OK_ICON }, 'dsh-prod.team'), { mode: 'icon', href: OK_ICON })
})
