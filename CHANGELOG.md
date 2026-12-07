# Changelog

Notable changes to **dsh-favicon-status**. Versions match `package.json`; the page you
are reading ships with the bundle, so a fix listed here is present in every install that
took that version or later.

## 0.5.0 — 2026-12-06

### Added

- **The domain mark.** Every DSH domain you run side by side gets its own tab icon: a
  rounded tile in one of eight fixed hues derived from the address, with the address's
  first letter on it. No setup — the same domain picks the same tile on every reload, and
  the status dot and spinner ride on top of it exactly as before. **This is a visual change
  on upgrade: with nothing configured, the tab now shows the tile instead of the whale.**
  One switch (**Domain mark** on the plugin's page) turns it off and returns the 0.4
  behaviour.
- **A This-domain section** under the switches. **Hue** swatches override the automatic
  colour, **Letter** (up to two characters) tells same-hue domains apart, **Upload image…**
  stores a local PNG/JPEG/WebP/GIF as the domain's own icon, and **Clear this domain**
  removes the overrides. Everything is stored per origin in this browser
  (`dsh-favicon-status.domain.v1`), so each domain keeps its own choice.

### Changed

- **Idle keeps the tab when the mark is on.** Without the mark, idle hands the favicon back
  to the original links (unchanged from 0.4). With the mark on, the plugin stays the tab
  icon's owner in every state and shows the bare mark when nothing is reported — the status
  dot and prefix still clear as always.
- Uploads are local files only, show the first frame of an animation, and are refused with
  a message when the 64 px resize leaves them over 16 KB — the stored icon stays untouched.

## 0.4.0 — 2026-12-04

### Added

- **Feature switches on the plugin's page.** **Plugins** → **Tab status** now shows a
  **Features** panel with one switch per surface: tab badge, title prefix, the failed row
  mark, and the failed list. A switch takes effect in the same update, so the tab repaints
  without a reload. The choice is stored per browser under `dsh-favicon-status.settings.v1`,
  beside the acknowledgements, and **Reset to defaults** restores every switch.
- **A failed list beside Settings.** `sidebar.footer.action` carries a count of the broken
  Sessions; opening it lists just those, newest failure first, with each row's age. Choosing
  one opens the Session through the workspace controller, so its mark clears the usual way.
  It reads the same failed map as the row mark, so the two always agree, and it takes itself
  away when nothing is broken. It has its own switch on the Features panel.
- The panel registers in `plugins.bundle.config` under the bundle's package name. It mounts
  in its own guarded registration, so a composition without that seat keeps the favicon,
  the title and the row marker working.

## 0.3.2 — 2026-12-03

### Fixed

- **The failed-Session marker is visible again.** It was registered in the row's leading
  cell, which DSH gives to its own status dot: a turn that breaks leaves the Session
  completed-unread, core paints its dot there and never mounts a plugin decoration, so the
  mark was missing for exactly the case it exists for. It now sits after the row's time
  label as a red `!`, with `Failed — <reason>` in the row's hover card.
- **One unavailable seat no longer removes the others.** Every row seat mounts on its own:
  a rejected registration is logged and skipped, and the seats that did mount — plus the
  favicon and title — keep working.

### Changed

- The sidebar count that 0.3.2 development briefly carried is withdrawn: `sidebar.toggle.badge`
  is a single seat DSH already occupies, and it renders only on the collapsed rail. The
  count stays in the favicon dot and the title prefix.
- README, the plugin detail page and both locale descriptions describe the trailing-cell
  design; `package-lock.json` matches the published version.

## 0.3.1 — 2026-12-02

### Fixed

- The browser half no longer returns a value from `apply()`. Cordis read that value as a
  lifecycle effect and rejected the whole client half with `TypeError: Invalid effect`,
  which surfaced in the console as the plugin failing to apply.

## 0.3.0 — 2026-12-02

### Changed

- Injects the separate `uiSession.sessionStatus` service introduced in DSH 0.2.3, so the
  status table keeps updating on newer Hosts.
- Only main Sessions set the tab state; a subagent or side-conversation Session no longer
  does so on its own, and the live status is read from main Sessions only.
