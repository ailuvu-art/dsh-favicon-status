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
