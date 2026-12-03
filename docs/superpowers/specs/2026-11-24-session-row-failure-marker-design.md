# Failed-session marker on the Session list — design

Date: 2026-11-24 · Bundle: `dsh-favicon-status` · Status: awaiting approval

## Intent

You cannot tell from the sidebar which Session broke. The favicon says "something
failed" only while you are on another tab, and it aggregates: it never names the row.
This adds the missing marker to the Session list itself, so a broken Session is
visible where you pick one.

Why the list and not the conversation: the failure is already shown inside the
conversation you open. The gap is *finding* the Session in the first place.

## What counts as failed (already decided by the data)

The Host half of this bundle already records it: projection `faviconTurnOutcome`
= `{ seq, code } | null`, folded from committed Session events.

| `turn/end` reason | Outcome | Marker |
|---|---|---|
| `error` | `{ seq, code }` (`code` from the error, else `UNKNOWN`) | failed |
| `interrupted` (process exit mid-turn) | `{ seq, code: 'INTERRUPTED' }` | failed |
| `aborted` by `deepseek-account/signed-out` | `{ seq, code: 'ACCOUNT_SIGNED_OUT' }` | failed |
| `aborted` by the user's Stop / `blocked` / `completed` | `null` | no marker |
| any later `turn/start` | `null` | marker clears |

A tool that errored but recovered is not a break, because only a turn *ending*
writes an outcome. This is durable — it survives reload — unlike live
`api-session/error`, which is why the projection is the source.

## Approach

Extend this bundle rather than change DSH core. Core already renders a dot for
running, waiting-on-you and finished-unread; failure is the one state it has no
vocabulary for, and the sidebar offers seats for exactly this:

- **`sidebar.session.row.leading`** — red dot for the failed row.
- **`sidebar.session.row.hover`** — a `Failed — <reason>` line in the row's hover
  card. The projection has no timestamp, so the card's existing "updated …" line
  stays the only time shown.

Alternatives rejected:

- **`sidebar.session.row.trailing`** (text label `Failed`, as mocked): the seat is
  documented as *non-interactive icons*, and it is hidden while the row is hovered —
  the opposite of what a failure label needs.
- **Replacing the row timestamp** with `Failed`: core owns that cell; a plugin
  cannot claim it.
- **A "needs attention" section** (mockup C): a core list-model change, not a
  plugin's to make.

### What you will actually see

```text
▾ dsh-favicon-status
  ● Add session status to sidebar        4min     ← red dot = failed, latest turn
  ◐ Upgrade plugin bundle to 1.4      Approval     ← core's amber dot, unchanged
  ○ Fix flaky session replay e2e        now        ← core's spinner, unchanged
  ○ Refactor workspace tree derivation   2h
```

Hover the failed row:

```text
Add session status to sidebar
~/Projects/dsh-favicon-status
updated 4min ago
Failed — stream closed before the response finished        ← new
```

Deviation from the approved mockup, stated plainly: **dot in the row, words in the
hover card.** The text label cannot live in the row without fighting the slot's
contract.

## Behaviour rules

1. Marker shows while the outcome exists, the Session is not running, and the
   outcome's `seq` is newer than your acknowledgement of that Session.
2. Acknowledgement is the bundle's existing per-browser store, shared with the
   favicon: opening a failed Session acknowledges it, so favicon and row clear
   together and can never disagree.
3. Running again (a retry) hides the marker — the spinner is the truth then.
4. Archived rows get neither marker nor reason: core mounts no leading seat there,
   and an archived Session is not actionable.
5. The dot carries `role="img"` + a localized label (`Failed: <reason>`) so it is
   not colour-only.

## Constraints and calls

- The leading seat mounts **only when the row's primary state is idle**. Failed +
  waiting-on-you therefore shows core's amber dot, not red. Accepted: the amber
  dot already means "you owe this Session something".
- Failure `code` → sentence map: `UNKNOWN` → "turn ended with an error",
  `INTERRUPTED` → "interrupted before finishing", `ACCOUNT_SIGNED_OUT` →
  "signed out mid-turn", otherwise the raw code. Unknown codes fall back to the
  generic sentence with the code in parentheses — no guessing at semantics.
- Verified live failures (`api-session/error`) are **not** used: they are
  memory-only and would make the marker vanish on reload.
- Locales: `en` and `vi` (the bundle's current set); no new locale directories.

## Non-goals

- No yellow/green row markers: core already renders them.
- No retry action from the list; opening the Session is the recovery path.
- No changes to DSH core, and no new bundle or package rename in this change.

## Verification

- Unit: row classification (outcome present/absent, acked, running, archived),
  reason text for each known code.
- Rendered seats: no React test lane exists in this bundle, so the dot and the
  hover line are verified by page reload — failed row shows the dot, acked/running/
  archived rows show none, hover line only on failed rows — not by a unit test.
- Manual: break a turn (or replay a recorded one), confirm the dot appears in the
  sidebar within a second, open the Session, confirm dot and favicon clear together,
  reload the page and confirm a still-unacknowledged failure returns.

## Amendment 2026-12-02 — the marker never appeared

Root cause (confirmed against core's row derivation): a turn that breaks leaves the
Session *completed-unread*, so core's `sessionStatuses` ranks `completed` above idle,
paints its own green finished dot in the leading cell, and never mounts the leading
seat. The red dot was therefore invisible for exactly the case it existed for, and the
green dot clears only when the Session is opened, which acknowledges the failure at
the same moment.

Rulings:

- The marker moves to **`sidebar.session.row.trailing`** as a non-interactive icon
  (visible at rest, hidden while the row is hovered, when the hover card's reason line
  takes over). The leading seat is removed.
- A count at `sidebar.toggle.badge` was **attempted and withdrawn**. That seat is
  `kind: 'single'` and core's `ui-settings-general` already occupies it at priority 0,
  so a second registration at the same priority throws; shadowing it at a lower
  priority would hide core's own update badge. The seat also renders only on the
  collapsed rail (`!wide`), so even a successful registration would not show the count
  in the default layout. The unacknowledged count therefore stays where it already is:
  in the favicon dot and the title prefix.
- Recolouring the row title and filtering the list stay **non-goals**: plugins receive
  no title hook and no list-level view control. Both belong in DSH core.

Verification note (2026-12-02): the seats are mounted independently — a seat another
plugin already occupies, or one an older composition does not declare, is skipped
instead of tearing down the seats that did mount. Tests cover an unavailable seat
(injection throws, as a rejected registration does) and assert that neither
`sidebar.session.row.leading` nor `sidebar.toggle.badge` is ever requested, so the
withdrawn seat cannot come back unnoticed. The single-seat collision itself is a
property of core's registry, not of this plugin, and is asserted by reading the
contract rather than by the fake registry.
