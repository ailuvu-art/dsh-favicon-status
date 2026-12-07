# dsh-favicon-status

Shows [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Session status on the browser tab, so you can tell what your agents are doing from any other tab or window.

- **Favicon badge**: a coloured dot on the tab icon, or a spinning ring while Sessions run.
- **Title prefix**: a short status in front of the page title, such as `⚠ 2 Waiting · `.
- **Row marker**: a red **!** after the broken Session's row, with the reason on hover.
- **Failed list**: a count beside Settings that opens just the broken Sessions.
- **Settings**: switch any surface off from the plugin's page.

It replaces [`@climber47/dsh-tab-status`](https://github.com/WsTe47/dsh-tab-status), which crashes on DSH 0.2.x, and adds a red "broken" state.

Version history, including every fix, lives in [CHANGELOG.md](CHANGELOG.md).

## States

| Favicon | Title prefix | When |
|---|---|---|
| 🔴 Red dot | `✕ 1 Failed · ` | A Session's latest turn broke (an error, DSH exiting mid-turn, or a sign-out) and you have not opened it since. Stopping a turn yourself does not count. |
| 🟡 Yellow dot | `⚠ 2 Waiting · ` | A Session waits on you: an approval, a question, or a plan review. |
| 🟢 Green dot | `✓ 3 Done · ` | A Session finished successfully while you were viewing another one. |
| 🔵 Spinning ring | `● Running · ` (`● 3 Running · ` for several) | A Session or one of its subagents is running, and nothing above applies. |
| Original icon | none | Nothing to report. |
| Domain icon | none | The domain mark — the per-domain tile or uploaded icon shows instead of the original, even when nothing is reported. |

- **Priority:** red > yellow > green > running > idle. The most urgent state wins.
- **Domain mark:** with the mark on, the tab shows your domain's tile (or uploaded icon) in every state — idle included — and the status dot rides on top of it. With the mark off, idle restores the original icon as before.
- **Counts:** the title always shows how many Sessions are in the winning state. The favicon dot shows a number only when there are several (up to `9+`).
- **Clearing:** open the Session. Red, yellow and green all clear the same way the sidebar dots do. The red **!** clears with them, because both read the same acknowledgement.
- **Row marker vs. spinner:** a Session that is running again shows its spinner instead; the **!** and the hover reason both disappear with the marker until the new turn fails too.
- **Reason on hover only:** the hover card is the only place the failure reason is written out. It is also on the marker's accessible name, so screen readers get it without hovering; keyboard focus and touch do not open the card.
- **Row marker vs. core's dot:** the leading cell belongs to DSH's own status dot, and a failed-but-unread row may already show core's red dot there. This plugin's **!** sits after the row's time label instead, because core mounts no decoration in a cell its own dot occupies — that is why the mark is durable even when core's record no longer reports the failure.
- **Main Sessions only:** only top-level Sessions you started count. Subagent and side-conversation Sessions never show red, yellow or green on their own — a failed subagent does not turn the tab red. A running subagent still keeps its parent's spinner going.

The DSH title (`<session> — DeepSeek Harness`) is kept; the prefix is layered in front of it.

## Settings

Open **Plugins** → **Tab status**. Under **Features**, each surface has its own switch:

| Switch | Turns off |
|---|---|
| Tab badge | The favicon dot and the spinning ring; the bare domain mark remains (or the original icon when Domain mark is also off). |
| Title prefix | The text layered in front of the page title. |
| Failed row mark | The red **!** after a failed Session and its reason in the hover card. |
| Failed list | The count beside Settings and the list it opens. |
| Domain mark | The per-domain icon; the original favicon returns when idle. |

Changes apply immediately and are stored in this browser (`dsh-favicon-status.settings.v1`), beside the acknowledgement. **Reset to defaults** turns them all back on.

**This domain** — with the mark on, one section for the site you are on:

- **Hue** — eight fixed colours. Your domain gets one automatically from its address; a swatch overrides it, **Auto** puts it back.
- **Letter** — the first character of the address, editable to any one or two characters, so same-hue domains tell themselves apart.
- **Upload image…** — a local PNG/JPEG/WebP/GIF becomes this domain's icon: contained into 64 px and stored here, refused with a message when the result is over 16 KB. **Clear this domain** removes it again.
- The mark is stored per origin (`dsh-favicon-status.domain.v1`) and stays in this browser — open the plugin's page on each DSH domain to set its own.

The switches are per browser, like the acknowledgements: a second browser keeps its own choice. Switching the mark off does not forget which failures you have seen, so switching it back on shows the same marks it would have shown.

## Requirements

- DeepSeek Harness **0.2.3-alpha.1 or later**, Web UI. The **!** marker, the failed list and the features panel are bonus surfaces: if a future DSH stops offering those seats, or the workspace controller is missing, the favicon, the title and whichever other surfaces did mount keep working.
- A browser that shows favicons in the tab bar. Some browsers hide favicons for pinned or grouped tabs.

## Install

### From the DSH marketplace (Discover)

This repository is also its own plugin index. In the DSH Web UI:

1. Open **Plugins** → **Discover** → **Add index source**.
2. Enter `https://github.com/ailuvu-art/dsh-favicon-status`
   (or the raw address `https://raw.githubusercontent.com/ailuvu-art/dsh-favicon-status/main/index.json`).
3. Open **Tab status** and choose **Install**.

If **Discover** is missing, turn on **Plugins** → **Experimental plugins** → **Custom plugin indexes** first.

The index pins an exact commit, so **Discover** can offer **Update** after a new release moves the pin.

### Direct install

From the DSH Web UI: **Plugins** → **Add plugin**, then enter `github:ailuvu-art/dsh-favicon-status`.

From the command line:

```sh
dsh plugin --profile <your-profile> add github:ailuvu-art/dsh-favicon-status
```

The plugin has a server-side part, so restart `dsh web` if the Plugins page says a restart is required. Then refresh the browser tab.

If `@climber47/dsh-tab-status` is installed, turn it off first: both plugins rewrite the favicon and the title.

## Language

Title words follow the DSH language setting: English, Vietnamese, and Simplified Chinese. Other languages fall back to English.

| State | English | Tiếng Việt | 简体中文 |
|---|---|---|---|
| Red | Failed | Lỗi | 出错 |
| Yellow | Waiting | Chờ bạn | 待处理 |
| Green | Done | Xong | 已完成 |
| Running | Running | Đang chạy | 进行中 |

## Colours

Badge colours come from the active DSH theme's state tokens and redraw when the theme or the system light/dark mode changes:

| State | Theme token | Fallback |
|---|---|---|
| Red | `--dsw-alias-state-error-primary` | `#e5484d` |
| Yellow | `--dsw-alias-state-warn-primary` | `#f5b301` |
| Green | `--dsw-alias-state-success-primary` | `#30a46c` |
| Running | `--dsw-alias-brand-primary` | `#3e8cf0` |

The domain mark's eight hues are fixed — theme-independent, and chosen clear of the four state colours above: `#f76b15`, `#97d013`, `#12a594`, `#0091d3`, `#5e5ce6`, `#7c5cff`, `#bf5af2`, `#d6409f`.

## How it works

- **Server** ([`index.js`](index.js)) registers a `faviconTurnOutcome` Session projection. Its value is `{ seq, code }` when the latest turn ended in a failure, and `null` otherwise. DSH sends it to the browser over the existing Session control stream, so nothing polls.
- **Browser** ([`client.js`](client.js)) reads the same session list and session status the sidebar uses, picks the state, and:
  - replaces the favicon `<link>` with a canvas-drawn PNG, putting the original links back when idle;
  - adds the title prefix and re-applies it, via a `MutationObserver`, whenever something else rewrites the title.
  - **Row marker**: the browser half also derives a failed-Session map on every update and publishes it to two seats — `sidebar.session.row.trailing` (red **!**) and `sidebar.session.row.hover` (`Failed — <reason>`). Only main, non-archived, non-running Sessions whose failure is newer than the acknowledgement carry a mark. Each seat mounts on its own: one that is unavailable is logged and skipped, and the favicon and title keep working.
- **Failed list**: the browser half registers one more seat, `sidebar.footer.action`, beside Settings. It renders a count of the same failed map and, on click, a small list of those Sessions; choosing one opens it through the workspace controller and the mark clears as always.
- **Red acknowledgement** is stored per browser in `localStorage` under `dsh-favicon-status.ack.v1`. The first time the plugin runs, failures that already exist count as seen, so the tab does not start out red.
- **Settings** are read from `localStorage` under `dsh-favicon-status.settings.v1` when the plugin starts. The **Features** panel on the plugin's page writes them, and the same update repaints the tab, so nothing waits for a reload.
- **Domain mark**: the painter draws a base layer under the status overlay — the per-domain tile (a hash of the address picks one of eight hues; its first letter rides on it), an uploaded icon, or the original whale when the feature is off. While the mark is on, the plugin stays the tab icon's owner in every state, idle included.

## Troubleshooting

- **A surface is missing:** check its switch under **Plugins** → **Tab status** → **Features**, then **Reset to defaults**.
- **No change at all:** hard-refresh the tab (Ctrl+Shift+R / Cmd+Shift+R). In **Plugins**, check that the `favicon-status` row is on. Then look in the browser console for `dsh-favicon-status` or `slot entry crashed` errors.
- **No ! on a failed row:** only Sessions whose latest turn broke, that you have not opened since, are marked — and the marker disappears while you hover the row, because the hover card carries `Failed — <reason>`. If the page has a `dsh-favicon-status seat` warning in the console, that seat was rejected (for example because another plugin occupies it); a seat a composition simply does not declare is skipped silently. The favicon and title carry on either way.
- **The ! never clears:** open the broken Session in the main view. To reset everything, run `localStorage.removeItem('dsh-favicon-status.ack.v1')` in the console and refresh.
- **The favicon flickers between two icons:** another plugin also rewrites the favicon. Turn it off.
- **Two domains share a hue:** eight hues for many domains makes collisions likely. Open **Plugins** → **Tab status** → **This domain** on one of them and set a **Letter** (or a **Hue** swatch).
- **Upload rejected:** an image the browser cannot decode, or one still over 16 KB after the 64 px resize, is refused with a message and the stored icon stays untouched. Local files only — a pasted URL would taint the canvas the icon is drawn from.

## Develop

```sh
npm install     # dev dependency: the official market-index validator
npm run check   # syntax check both halves
npm test        # projection fold and state derivation (Node test runner)
npm run market:build     # rewrite index.json pinned to HEAD
npm run market:validate  # validate the committed index.json
```

There is no build step: `index.js` and `client.js` are the files DSH loads. To try local changes, install the checkout directory from **Plugins** → **Add plugin**. A linked install picks up `client.js` edits after a page refresh; `index.js` edits need a `dsh web` restart.

### Marketplace packaging

`index.json` is a [plugin market index](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/util/plugin-market-index/README.md) (format 1) generated from `package.json`, `locale/*.json`, and `icon.svg`. It ships one version pinned to a Git commit, so installing needs no npm publish.

- `npm run market:build` pins the current `HEAD`; pass `-- --commit <sha>` to pin another commit.
- `npm run market:build -- --npm` records the version published on npm instead, with its registry publish time.
- `npm run market:validate` checks `index.json` against the manifest and the format before a release.
- `npm run market:validate -- --release` also requires the index to list the current package version.

The **Release** workflow runs on a `v*` tag: it checks, tests, publishes to npm when `NPM_TOKEN` is configured, regenerates `index.json` (npm source when published, otherwise the tagged commit), validates it, commits it to `main`, packs the tarball, and creates the GitHub release. A push to `main` re-pins a Git-sourced index to that commit while the version still matches the release. The **CI** workflow runs the same checks on pull requests.

## License

MIT
