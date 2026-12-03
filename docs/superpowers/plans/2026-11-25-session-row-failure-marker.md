# Failed-Session Row Marker Implementation Plan

> **Superseded in part (2026-12-02):** tasks 4 and 5 below place the mark in
> `sidebar.session.row.leading` and describe the leading cell. The 2026-12-02
> amendment in the spec moved the mark to `sidebar.session.row.trailing` after core's
> own dot was found to occupy the leading cell. This includes the architecture line at
> the top of this plan. The spec amendment is authoritative.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mark a Session whose latest turn broke with a red dot in the sidebar row and a `Failed — <reason>` line in that row's hover card.

**Architecture:** Extend the `dsh-favicon-status` bundle. The Host half already publishes the durable `faviconTurnOutcome` projection (`{ seq, code } | null`), so all new code is in `client.js`: a pure predicate and reason formatter, a per-Session marks map derived on every existing `update()`, a tiny observable the React slot components read, and two slot registrations (`sidebar.session.row.leading`, `sidebar.session.row.hover`) reusing the bundle's existing acknowledgement store.

**Tech Stack:** Plain ESM JavaScript (no build step), `node:test` unit tests, React via the browser module loader (`require('react')`), DSH client slot API.

**Spec:** `docs/superpowers/specs/2026-11-24-session-row-failure-marker-design.md`

## Global Constraints

- Plain JavaScript, ESM, `"type": "module"`. No TypeScript, no bundler, no new dependencies.
- `client.js` stays one `window.__ModuleLoader__.load({ id: 'dsh-favicon-status', factory(require) {…} })` module. Its pure helpers are exposed only through `globalThis.__dshFaviconStatusTestHook`.
- Unit tests run under `node --test tests/*.test.mjs` and may not import React, jsdom, or any DOM. Everything rendering-related is verified by page reload, not by a test.
- Rows come from the snapshot as `{ id, blank, running, retainedBy, origin, parentId }`; outcomes from `list.projectionsBySession[id].values.faviconTurnOutcome`.
- Failure codes are the projection's own vocabulary: `UNKNOWN`, `INTERRUPTED`, `ACCOUNT_SIGNED_OUT`, or a provider code. A user's Stop is never a failure — do not invent a code for it.
- The red dot uses `var(--dsw-alias-state-error-primary)` with the bundle's existing `#e5484d` fallback. No other colours.
- The bundle's acknowledgement store (`localStorage` key `dsh-favicon-status.ack.v1`) is shared with the favicon: opening a Session must clear the row dot and the favicon together. Never write a second store.
- Locale words live in the existing inline `WORDS` map (`en`, `vi`, `zh-CN`). Route every user-visible string through it; no literal English in components.
- Slot props give only `sessionId` (plus `t`). Do not bind, retain, activate, or unarchive a Session from a row seat.
- Engines floor stays `dsh >= 0.2.2-rc.3`. Do not touch `index.js` or the projection.
- Verification commands: `npm run check`, `npm test`. The bundle is installed in the profile as `link:/home/openclaw/Projects/dsh-favicon-status`, so a page reload of the Web UI picks up `client.js` changes.

**Before you start:** `git switch -c feat/session-row-failure-marker` from a clean `main`.

## Review Focus

Inputs and conditions the spec implies but no task's happy-path test exercises — each one has a test in the task that owns the code:

1. A broken turn followed by a successful retry: the projection returns to `null`, so the dot must vanish even though the acknowledgement store still holds the old `seq`.
2. The same Session breaking twice: the second failure's `seq` is newer than the stored ack, so the dot must reappear.
3. A broken Session that is running again (retry in flight): the hover card must not claim `Failed` while the spinner is up.
4. A child/subagent row and a blank row. Neither may carry a marker, and a child's failure must not mark its parent.
5. A Session whose projection has not arrived yet (`projectionsBySession` entry missing). Rendering must degrade to "no marker", never throw inside the sidebar.

---

### Task 1: Failure predicate and reason text

**Files:**
- Modify: `client.js` (pure section, beside `outcomeOf`/`runningOf`; the `internals` object; the "broken" test inside `summarize`)
- Test: `tests/favicon-status.test.mjs`

**Interfaces:**
- Consumes: `outcomeOf(list, id)`, `runningOf(list, statuses, id)`, the `t` bound locale function from `ctx.locale.bind(NS)`.
- Produces:
  - `isFailed(outcome: { seq: number, code: string } | null, running: boolean, ackSeq: number | undefined) -> boolean`
  - `failureText(code: string, t: (key: string) => string) -> string`
  - both added to the `internals` object exposed to the test hook.

- [ ] **Step 1: Write the failing tests**

Append to `tests/favicon-status.test.mjs`:

```js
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: two failures reporting `isFailed is not a function` / `failureText is not a function`.

- [ ] **Step 3: Implement the two helpers in `client.js`**

`isFailed` is `outcome !== null && !running && (ackSeq ?? -1) < outcome.seq`. `failureText` maps the three known codes to `t('failed.unknown' | 'failed.interrupted' | 'failed.signedOut')` and returns `` `${t('failed.generic')} (${code})` `` otherwise.

- [ ] **Step 4: Replace `summarize`'s inline broken test with `isFailed`**

The current line is `if (outcome !== null && !ownRunning && (acks[row.id] ?? -1) < outcome.seq)`. Behaviour must not change; the existing `summarize` tests are the proof.

- [ ] **Step 5: Run the whole suite**

Run: `npm test && npm run check`
Expected: every test passes, including the pre-existing ones.

- [ ] **Step 6: Commit**

```bash
git add client.js tests/favicon-status.test.mjs
git commit -m "Extract the failure predicate and reason text"
```

---

### Task 2: Per-Session marks for the list

**Files:**
- Modify: `client.js` (pure section; `internals`)
- Test: `tests/favicon-status.test.mjs`

**Interfaces:**
- Consumes: `visibleSessions(list, archivedIds)`, `outcomeOf`, `runningOf`, `isFailed` from Task 1.
- Produces: `failedRows(list, statuses, acks, archivedIds) -> Map<string, { seq: number, code: string }>` — only top-level, non-blank, non-archived rows whose outcome is fresh and whose Session is not running. Added to `internals`.

- [ ] **Step 1: Write the failing tests**

```js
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: `failedRows is not a function`.

- [ ] **Step 3: Implement `failedRows` in `client.js`**

Iterate `visibleSessions(list, archivedIds)`, keep rows where `isFailed(outcomeOf(list, row.id), runningOf(list, statuses, row.id), acks[row.id])`, and store `{ seq, code }` in the returned `Map`. Do not acknowledge anything here — acknowledgement stays in `summarize`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run check`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add client.js tests/favicon-status.test.mjs
git commit -m "Derive per-Session failure marks for the list"
```

---

### Task 3: Marks observable and publish on every update

**Files:**
- Modify: `client.js` (`createRowMarks` beside `createTitle`; the `apply` body; `internals`)
- Test: `tests/favicon-status.test.mjs`

**Interfaces:**
- Produces:
  - `createRowMarks() -> { getSnapshot(): Map<string, { seq: number, code: string }>, subscribe(fn: () => void): () => void, publish(next: Map<…>): void }` — `publish` notifies only when the map's contents differ from the current one; `subscribe` returns its unsubscribe.
  - `apply` owns one instance and publishes `failedRows(list, statuses, acks, archivedIds)` inside the existing `update()`, after the ready-state guard so no row ever sees a half-loaded list.
  - `createRowMarks` added to `internals`.

- [ ] **Step 1: Write the failing tests**

```js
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
  assert.deepEqual(seen, [['a'], []])
  off()
  store.publish(new Map([['b', { seq: 2, code: 'E' }]]))
  assert.equal(seen.length, 2, 'unsubscribe stops notifications')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test`
Expected: `createRowMarks is not a function`.

- [ ] **Step 3: Implement the store and wire it into `apply`**

Equality is `size` plus a per-key `seq`/`code` comparison. Keep the instance in `apply`'s closure and hand it to the slot components in Task 4 through that same closure.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run check`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add client.js tests/favicon-status.test.mjs
git commit -m "Publish row failure marks from the status update"
```

---

### Task 4: Row dot, hover line, and slot registration

**Files:**
- Modify: `client.js` (factory signature, `inject`, `WORDS`, `apply`)
- Modify: `package.json` (`dsh.client.inject`)

**Interfaces:**
- Consumes: `createRowMarks` (Task 3), `failureText` (Task 1), `ctx.locale.bind(NS)`, `ctx.slots`.
- Produces: two registered occupants, ids `dsh-favicon-status-failed-dot` and `dsh-favicon-status-failed-reason`; locale keys `failed.unknown`, `failed.interrupted`, `failed.signedOut`, `failed.generic`, `failed.aria` in `en`, `vi`, `zh-CN`.

- [ ] **Step 1: Take React and the slot service**

Change the factory to `factory(require)` and take `const React = require('react')` inside it. Add `'slots'` to the returned `inject` array. In `package.json`, add `"@deepseek-ai/dsh-client-ui-workspace"` to `dsh.client.inject` (the package that declares these seats) next to the existing entries.

- [ ] **Step 2: Read the marks from React**

Write one hook, `useRowMark(store, sessionId)`, using `React.useState(() => store.getSnapshot().get(sessionId))` plus `React.useEffect` that reads again on mount and subscribes to `store`, returning the unsubscribe. Components take `{ sessionId }` and read the store from `apply`'s closure — the seat is declared per row, so the component must not fetch or retain Session data.

- [ ] **Step 3: Render the two seats**

`FailedRowDot` returns `null` when the mark is absent; otherwise a 6px `span` styled `{ width: 10px, height: 10px, borderRadius: '50%', background: 'var(--dsw-alias-state-error-primary, #e5484d)' }` with `role="img"` and `aria-label` from `t('failed.aria', …)` — this bundle's `t` takes no parameters, so build the label as `t('failed.aria')` and put the reason in `title` via `failureText(code, t)`.

`FailedRowReason` returns `null` when the mark is absent; otherwise a flex row with the same dot (8px) and a `span` reading `Failed — <failureText(code, t)>`, using `fontSize: 11`, `lineHeight: '15px'`, and `color: 'var(--dsw-alias-label-tertiary, #8a8a90)'`, matching the hover card's other status lines.

- [ ] **Step 4: Add the locale words and register both seats**

Add to `WORDS.en`: `'failed.unknown': 'turn ended with an error'`, `'failed.interrupted': 'interrupted before finishing'`, `'failed.signedOut': 'signed out mid-turn'`, `'failed.generic': 'failed'`, `'failed.aria': 'Latest turn failed'`; Vietnamese equivalents (`'lượt chạy gần nhất bị lỗi'`, `'bị ngắt giữa chừng'`, `'phiên đăng nhập đã hết giữa lượt chạy'`, `'gặp lỗi'`, `'Lượt chạy gần nhất bị lỗi'`); Chinese equivalents (`'最后一轮出错'`, `'运行中途中断'`, `'运行中登录失效'`, `'失败'`, `'最后一轮失败'`).

In `apply`, inside the existing `ctx.effect` block that already owns disposables, register both seats so they are released with the fiber:

```js
ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register(
  { name: 'sidebar.session.row.leading', id: 'dsh-favicon-status-failed-dot', order: 500 },
  FailedRowDot,
))
ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register(
  { name: 'sidebar.session.row.hover', id: 'dsh-favicon-status-failed-reason', order: 500 },
  FailedRowReason,
))
```

- [ ] **Step 5: Verify statically**

Run: `npm run check && npm test`
Expected: syntax clean, all unit tests pass.

- [ ] **Step 6: Verify in the running UI**

Reload `http://127.0.0.1:3080`. Open a Session that has already failed (any row the favicon counted as red); if none exists, point a Session at an unreachable model to produce a `UNKNOWN` failure. Confirm, in order:

1. The failed row shows a red dot in the leading cell, and its title is not shifted.
2. Hovering shows `Failed — …` between the time and the status lines.
3. Opening that Session clears the dot and the favicon's red state together.
4. A Session that is running shows the spinner and no red dot.
5. Reloading the page with an unacknowledged failure brings the dot back.

- [ ] **Step 7: Commit**

```bash
git add client.js package.json
git commit -m "Mark failed Sessions in the sidebar row and hover card"
```

---

### Task 5: Document the new surface

**Files:**
- Modify: `README.md` (States table and the bullets under it)
- Modify: `locale/en.json`, `locale/vi.json` (`meta.description`)

**Interfaces:**
- Consumes: the behaviour verified in Task 4.
- Produces: no code.

- [ ] **Step 1: Extend the README**

Add a bullet beside **Favicon badge** / **Title prefix**: `- **Row marker**: a red dot on the Session's sidebar row, with the reason on hover.` Then in the bullets under the States table, extend **Clearing** with "the red row dot clears the same way" and add a line stating that a Session that is running again shows the spinner instead of the dot.

- [ ] **Step 2: Update the two locale descriptions**

Append one sentence to `meta.description` in `locale/en.json` and `locale/vi.json`: the sidebar row now carries the same red state, with the reason on hover (Vietnamese: `Dòng trong danh sách phiên cũng hiện chấm đỏ, rê chuột để xem lý do.`).

- [ ] **Step 3: Verify and commit**

Run: `npm test && npm run check`
Expected: pass.

```bash
git add README.md locale/en.json locale/vi.json
git commit -m "Document the Session row failure marker"
```

---

## Finishing

After the last task: run `npm test && npm run check` once more, then follow the repository's review and PR workflow (the `requesting-code-review` skill on the branch range, fix Critical/Important findings, push, open the PR).
