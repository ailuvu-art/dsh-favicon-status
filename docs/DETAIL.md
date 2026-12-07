![Favicon badges: red, yellow, green, and a loading ring](preview.svg)

# Tab status

Keeps the state of your DeepSeek Harness Sessions visible from any browser tab: a coloured favicon badge, a short page-title prefix, a matching red marker on a failed Session's sidebar row, and a per-domain mark so side-by-side DSH tabs tell themselves apart.

## What it shows

| State | Favicon | Title | Meaning |
|---|---|---|---|
| Failed | Red dot | `✕ 1 Failed · ` | A Session's latest turn broke and you have not opened it since. Stopping a turn yourself does not count. |
| Waiting | Yellow dot | `⚠ 2 Waiting · ` | A Session waits for an approval, an answer, or a plan review. |
| Done | Green dot | `✓ 3 Done · ` | A Session finished successfully while you were viewing another one. |
| Running | Spinning ring | `● Running · ` | A Session or one of its subagents is running. |
| Idle | Domain icon (or original icon) | none | Nothing to report; the bare domain mark remains while **Domain mark** is on, or the original favicon returns when it is off. |

Red wins over yellow, yellow over green, and green over running. The title always names the count; the favicon adds a number when several Sessions share the state. Opening a Session clears its badge, the same way the sidebar dots clear.

With **Domain mark** on, your site gets a rounded tile in one of eight fixed colours chosen from its address, carrying its first letter, and the status dot or spinner rides on top of it in every state — idle included.

Subagent and side-conversation Sessions never set the tab state on their own. A running subagent still keeps its parent's spinner going.

A **failed list** sits beside Settings: it counts the Sessions whose latest turn broke and opens them in one click, so a failure can be reached without scrolling the sidebar. It reads the same map as the row marks and disappears when nothing is broken.

Each surface is a switch under **Features** on the bundle's page in **Plugins**: **Tab badge**, **Title prefix**, **Failed row mark**, **Failed list**, and **Domain mark** can be turned off independently, and **Reset to defaults** turns them all back on. Changes apply at once and are stored in this browser, beside the acknowledgements.

While **Domain mark** is on, **This domain** lets you customise the current site's icon: pick one of eight **Hue** swatches (or **Auto**), set a one- or two-character **Letter**, **Upload image…** to use a local PNG/JPEG/WebP/GIF resized into 64 px, or **Clear this domain** to restore the automatic tile.

## Install

In DSH, open **Plugins** → **Add plugin** and enter:

```text
github:ailuvu-art/dsh-favicon-status
```

Or add `https://github.com/ailuvu-art/dsh-favicon-status` as a **Discover** index source and choose **Tab status**. If **Discover** is missing, turn on **Plugins** → **Experimental plugins** → **Custom plugin indexes** first. The plugin has a server-side part, so restart `dsh web` if the Plugins page asks for it, then refresh the tab.

Turn off `@climber47/dsh-tab-status` first: both plugins rewrite the favicon and title.

## Requirements and limits

- DeepSeek Harness 0.2.3-alpha.1 or later, Web UI.
- A browser that shows favicons in the tab bar; some hide them for pinned or grouped tabs.
- Badge colours follow the active DSH theme and its light/dark mode; the eight domain-mark hues stay fixed across themes so each site keeps the same colour.
- Title words follow the DSH language setting: English, Vietnamese, and Simplified Chinese, with English as the fallback.
- The failed-Session marker is stored per browser in `localStorage`; opening the Session acknowledges it. Clear `dsh-favicon-status.ack.v1` there to reset every mark.
- Feature switches are stored the same way under `dsh-favicon-status.settings.v1`, so another browser keeps its own choice.
- Per-domain overrides and uploaded icons are stored per origin under `dsh-favicon-status.domain.v1`. Uploads accept local files only and refuse images still over 16 KB after the 64 px resize without changing the stored icon.
- The failed list appears only while at least one Session's latest turn is broken and unopened.
- The failed marker is a red **!** after the row's time label; the reason appears in the row's hover card, and the marker hides while you hover.
