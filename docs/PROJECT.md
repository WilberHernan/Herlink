# Herlink — project guide

Last updated: 2026-11-23.

This is the orientation document for a new maintainer or agent. It explains what Herlink is,
how the pieces fit, what is already done and what comes next.

The other documents own their own territory:

| Document | Owns |
| --- | --- |
| `README.md` | User-facing behaviour, installation, flags, limitations |
| `ROADMAP.md` | Phase scope, subphase status, acceptance criteria, decision log |
| `AGENTS.md` | Working contract: commands, conventions, definition of done |
| `docs/ideas.md` | Reference study; ideas only, never copied code or assets |
| This file | The map that ties them together |

`ROADMAP.md` is the source of truth for phase status. If this guide and the roadmap disagree
about status, the roadmap wins.

---

## What Herlink is

Herlink is a terminal front-end for [yt-dlp](https://github.com/yt-dlp/yt-dlp). Paste a URL,
pick a format, get one finished file. It is built for people who live in a terminal, and
especially for Termux on Android.

It adds four things yt-dlp does not provide on its own:

1. A managed yt-dlp binary with verified updates.
2. A parallel download queue that survives a restart.
3. Network and retry behaviour that does not lose the run.
4. An honest explanation when a download fails.

The product thesis is simple: **one download, one file.** A finished download is a single
container with cover art, metadata, chapters and subtitles inside it. No loose sidecars unless
the user asks for them.

---

## Current state

| Measure | Value |
| --- | --- |
| Version | `0.5.1` (beta) |
| Active phase | 6 — Confidence (6.1 active) |
| Last completed subphase | 5.5 — App update check and `/update` (closed 2026-12-16) |
| Next subphase | 6.1 — Run the full test suite on Windows CI |
| CI matrix | Node 22, 24 and 26 on Ubuntu and Windows (`npm run verify` gates) |
| Build budget | 238 KB total; current build ~236 KB |
| Runtime | Node.js >= 22 |

Phase 1 (Foundations) closed on 2026-11-12. Phase 2 (Speed and engine) closed on 2026-11-24.
Phase 3 (Capabilities) closed the same day (3.5 skipped: no tag-editing surface). Phase 4
(Product) delivered 4.1–4.5 and was closed by the maintainer; the work is on `main` (#16–#21,
including backup/export, first-run, and settings search). Phase 5 (Hardening) delivered 5.1–5.5
(diagnostics, security review, cross-platform, performance budget, app update check and
`/update` screen) and was closed on 2026-12-16.

A phase is never closed by an agent. When every subphase and exit criterion passes, the agent
reports `Phase N ready to close` with evidence and stops. Only the maintainer closes it.

---

## Architecture at a glance

```text
src/cli.tsx
  -> src/lib/args.ts        parse flags, resolve locale, load config
  -> src/run.tsx            startup, scriptable mode, queue/history load
      -> src/app.tsx        Ink TUI, screens, commands, state transitions
          -> src/lib/queue.ts       parallel queue, retries, playlists
              -> src/lib/ytdlp.ts   probe, format picker, download, progress
                  -> yt-dlp / ffmpeg
          -> src/lib/engine.ts      managed yt-dlp releases
          -> src/lib/queue-store.ts durable backlog
          -> src/lib/failed.ts      durable failures
          -> src/lib/read-cache.ts  one-hour probe cache
          -> src/lib/i18n.ts        every user-facing string
```

The rule behind the shape: **the UI is a renderer, not the source of truth.** Queue, history,
engine state and probe cache each own their own store. Pure logic is extracted so it can be
tested without a terminal.

---

## Core flows

### 1. Startup

`cli.tsx` parses arguments, resolves the language and exits early for `--help`, `--version`,
`engine` and config inspection. A real run loads `run.tsx`, which reads the durable queue and
failed history, resolves yt-dlp, and only then loads Ink. The first frame must not wait on disk
or network work that can happen underneath it.

### 2. Probe and pick

`probe()` asks yt-dlp for JSON metadata. The result can be cached for one hour in
the read cache (`~/.cache/herlink/read` on Linux/Termux, `%LOCALAPPDATA%\herlink\cache\read` on Windows). `buildChoices()` turns the metadata into the format picker. The cache
key includes the engine binary, cookies and extra arguments, so a changed proxy or
impersonation setting never reuses stale metadata.

### 3. Download

`buildDownloadArgs()` constructs the yt-dlp argv. The download runs as a child process and its
stdout is parsed in one place:

- `HERLINK|` lines are progress ticks.
- `[Merger]`, `[Metadata]`, `[EmbedThumbnail]` and friends are post-processing stages.
- `after_move:filepath` is the final path.

Progress and stage parsing live in `src/lib/ytdlp.ts`; the queue and UI only carry the result.

### 4. Queue

`runQueue()` runs one item at a time for playlists and scriptable mode.
`createParallelQueue()` runs up to three items at once for the TUI. Both share the same item
logic: retries, audio fallback, pause/hold, cancellation and persistence.

Playlists use one of two strategies:

| Playlist size | Strategy |
| --- | --- |
| Known count <= 500 | One yt-dlp run per entry |
| Unknown count or > 500 | One whole-playlist run |

### 5. Engine

`src/lib/engine.ts` resolves yt-dlp in this order: `PATH`, Herlink's own verified copy, then a
release download. Updates are staged, checked against `SHA2-256SUMS`, health-checked with
`yt-dlp --version`, and only then swapped atomically under a lock. On Termux the glibc
standalone build is refused and the user is pointed at `pkg install python-yt-dlp`.

### 6. UI

`src/app.tsx` owns the screens and the item state machine. `src/lib/status.ts` owns the words
for a job's state, shared by the downloads screen and the background tray. Every user-facing
string lives in `src/lib/i18n.ts`, one key per locale. Spanish is the default; English must
read naturally, not as a literal translation.

---

## Progress and stages (2.5)

This is the newest load-bearing piece and the easiest to break.

The progress template starts with the format id:

```text
HERLINK|%(info.format_id)s|%(progress.downloaded_bytes)s|...
```

`createProgressState()` and `parseProgressLine()` own the parser state:

| Field | Meaning |
| --- | --- |
| `completedBytes` | Bytes from finished parts |
| `partDownloaded` | Bytes reported for the part in flight |
| `partTotal` | Total for the part in flight |
| `formatId` | Identity of the part in flight |

Rules that must stay true:

- A **different format id** is a part rollover: add the finished part's last reported bytes.
- A **same-format byte drop** is a retry: do not add the part twice.
- `speed` and `eta` latch across `NA` ticks; the row must not jump sideways because a segment
  disappeared for one tick.
- ETA is parsed but not shown, preserving REQ-053's two-segment progress line.
- A playlist suppresses per-entry stages and emits one `finalizing` tick after the last entry.

`postprocessStage()` maps markers to a named stage. It uses anchored `startsWith` checks, not
`includes`: a filename containing `[Merger]` must not turn a `[Metadata]` line into the wrong
stage.

The stage travels from `download()` to `queue.ts` to `app.tsx`. The processing row renders
`stageLabel(item.stage)` when a stage exists, otherwise the generic status label.

---

## Module map

| Path | Responsibility |
| --- | --- |
| `src/cli.tsx` | Entry point; fast exits before loading the TUI |
| `src/run.tsx` | Startup, scriptable mode, queue/history load |
| `src/app.tsx` | Ink screens, item state machine, commands |
| `src/components/` | Reusable TUI pieces: panel, list, progress bar, tray, etc. |
| `src/lib/args.ts` | CLI parsing and locale resolution |
| `src/lib/queue.ts` | Parallel queue, retries, playlist strategy, scriptable run |
| `src/lib/ytdlp.ts` | Probe, format choices, argv, download, progress, stages |
| `src/lib/engine.ts` | Managed yt-dlp releases and atomic updates |
| `src/lib/queue-store.ts` | Durable backlog with corruption quarantine |
| `src/lib/failed.ts` | Durable failed history and retry rows |
| `src/lib/backup.ts` | Backup schema, validation, sanitization and restore |
| `src/lib/backup-cli.ts` | `herlink backup export` / `restore`, preview by default |
| `src/lib/read-cache.ts` | One-hour probe cache |
| `src/lib/i18n.ts` | Every interface string, Spanish and English |
| `src/lib/status.ts` | Shared status and stage vocabulary |
| `src/lib/format.ts` | Sizes, speeds, durations, paths |
| `src/lib/termux.ts` | Termux detection, output directory, wake lock |
| `src/lib/release.ts` | Version/tag/changelog consistency gate |
| `scripts/` | Bundle budget, performance/startup benchmark, release check |

---

## Where state lives

| Path | Holds |
| --- | --- |
| `~/.config/herlink/config.json` (Linux/Termux) / `%APPDATA%\herlink\config.json` (Windows) | Filename template, language, theme, Cobalt token |
| `~/.config/herlink/templates.json` / `%APPDATA%\herlink\templates.json` | Named yt-dlp argument lists |
| `~/.config/herlink/history.json` / `%APPDATA%\herlink\history.json` | Last 50 URLs for input recall |
| `~/.config/herlink/queue.json` / `%APPDATA%\herlink\queue.json` | Durable backlog |
| `~/.config/herlink/failed.json` / `%APPDATA%\herlink\failed.json` | Last 100 failed links, one row per URL |
| `~/.local/state/herlink/herlink.log` / `%LOCALAPPDATA%\herlink\state\herlink.log` | Capped/rotated local diagnostic log, redacted |
| `~/.herlink/bin/yt-dlp` (`%USERPROFILE%\.herlink\bin\yt-dlp.exe` on Windows) | Herlink-managed binary |
| `~/.herlink/engine.json` (`%USERPROFILE%\.herlink\engine.json` on Windows) | Channel, installed tag, rejected tags |
| `~/.herlink/archive.txt` (Linux/Termux) / `%LOCALAPPDATA%\herlink\archive.txt` (Windows) | yt-dlp download archive |
| `~/.cache/herlink/read/` (Linux/Termux) / `%LOCALAPPDATA%\herlink\cache\read` (Windows) | Probe cache |

A missing file is normal. A corrupt file is quarantined and reported with its path; it is never
silently ignored.

`herlink backup export <file>` writes one JSON with the config, the recent-URL history, the failed
history and the queue, guarded by a schema version. `herlink backup restore <file>` previews it
without writing; `--apply` restores it. Cookie flags, cookie/authorization headers, credential
flags and the Cobalt token are excluded from the file.

---

## Development

Run from the repository root:

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run verify       # test + typecheck + build
npm run bench:startup -- --assert
npm start
```

Termux has no `/usr/bin/env`, so the package scripts call local tools through `node`. Keep the
test glob quoted when running it by hand: an unquoted `src/**/*.test.ts` is expanded by `sh`
and silently skips root-level test files.

The test suite is `node:test` plus `node:assert`; there is no test framework. Ink's test
renderer cannot see terminal height, so layout and vertical positioning claims need a real
pane:

```sh
tmux new-session -d -s herlink-check 'node dist/cli.js'
tmux capture-pane -p -t herlink-check
tmux kill-server
```

`npm run layout:check` does that for the whole supported matrix: 40×24, 60×24, 84×30 and
84×44. It runs `dist/cli.js`, so build first; it opens one detached tmux session per size,
captures the visible line range with `tmux capture-pane -p -S 0 -E <rows-1>`, and checks
that no line overflows the width and that the footer stays on one line with its keys intact.
Each pane gets a fresh temporary `HOME`, so saved history cannot silently change which keys
the footer offers, and `CI` and `CONTINUOUS_INTEGRATION` are set to `0` inside the pane: Ink
treats a real TTY under CI as non-interactive and would defer its first frame until unmount.
It needs tmux and a local build; it is intentionally not part of `npm run verify`, which must
stay runnable without tmux. CI installs tmux and runs it once on Node 26 after the build, so
the real pane check guards every pull request instead of only the machine of the person who
remembers to run it. The pure assertions behind it are covered by `npm run layout:test`, which
does run as part of `npm run verify`.

---

## Conventions that must survive

- **Requirement IDs are the spec trace.** Comments and test names carry tags such as `REQ-031`,
  `C11`, `D13`, `B2`, `MED-1`, `P2` and `s2`. Keep them intact.
- **Pure logic is exported and tested.** `buildDownloadArgs`, `buildChoices`,
  `parseSponsorBlockCategories`, `historyStep` and friends are unit-tested directly.
- **No user-facing literal outside `src/lib/i18n.ts`.** The suite enforces this.
- **One download is one file.** Do not introduce loose sidecars by default.
- **Failures are durable; cancellations are not.** A cancellation is a decision, a failure is
  an unfinished job.
- **The queue stores the chosen format, not the format list.** A resume must reproduce the
  decision, not re-litigate it.
- **Commits are conventional, English and have one reason to exist.** No AI attribution.
- **The agent proposes commits; the maintainer decides when history is written.** If the
  maintainer explicitly asks to commit and push, do it, but never merge a phase on your own.

---

## Roadmap: what is done and what is next

### Phase 1 — Foundations (closed 2026-11-12)

CI that blocks, a text gate, a durable queue, failed history with retry, and release
discipline.

### Phase 2 — Speed and engine (closed 2026-11-24)

| Subphase | State | What it did |
| --- | --- | --- |
| 2.1 Startup | done | Avoid paying for Ink, probe, queue and help on fast paths |
| 2.2 Single-file output | done | One merged file; no loose sidecars by default |
| 2.3 Read cache | done | One-hour probe cache replayed with `--load-info-json` |
| 2.4 Engine lifecycle | done | Channels, SHA-256, health check, atomic swap, lock |
| 2.5 Progress and stages | done | One parser, format-id rollover, named post-processing stages |
| 2.6 Network state | done | Wi-Fi-only once at start, proxy fail-closed, offline keeps queue |

### Phase 3 — Capabilities (closed 2026-11-24)

Search, storage safety, cookie identity and cut sections are done. Metadata editing (3.5) was
skipped at the time; it is now implemented in Phase 6.3 through `--title`/`--author`.

### Phase 4 — Product (closed)

Docs/guide/FAQ/config reference, real-terminal layout matrix, backup/export, first-run welcome,
and settings search are on `main`.

### Phase 5 — Hardening (closed 2026-12-16)

| Subphase | State | What it did |
| --- | --- | --- |
| 5.1 Diagnostics | done | `herlink doctor`, capped/rotated redacted log, redacted error reports |
| 5.2 Security review | done | argv safety, credential redaction, owner-only state files |
| 5.3 Cross-platform | done | Windows support (best-effort), Linux/Termux first-class, CI on both |
| 5.4 Performance budget | done | Measurable startup, memory and hot-path budgets enforced in CI |
| 5.5 App update check | done | Background release check, `/update` screen, release indicator, `herlink update` |

Phases 1–7 are closed. Phase 6 (Confidence) closed on 2026-12-17: 6.1 runs the full test
suite on Windows CI (PR #53, green on Node 22/24/26 with 54 documented POSIX-only harness
skips); 6.2 is the Termux verification checklist (`docs/termux-checklist.md`); 6.3 adds
title/author metadata editing via `--title`/`--author` (PR #55). Phase 7 (Frontier) closed on 2026-12-24 (toolchain, scrollable lists, headless retry, aria2c progress, polish audit). Phase 8 (Reach) is active in `ROADMAP.md`: completions, JS-runtime lending, rate
limit, subscriptions, impersonation, open-file/folder, custom player and doctor
aria2c are done; the winget submission waits on the maintainer's CLA signature and
Microsoft's merge.

---

## Known limitations and non-goals

- Windows is supported (best-effort) and covered by CI on Windows/Linux Node 22/24/26; Linux and Termux remain the most battle-tested targets.
- `--aria2c` progress comes from aria2c's own readout (about once a second), coarser than the native template bar.
- `herlink retry` opens the picker; `herlink retry --all` is the headless shape for cron and scripts.
- Very large filename lists show one window at a time on the done screen (↑↓, page keys and the mouse wheel move it); the error lines above them are not windowed.
- The reference study is GPL-3.0-or-later; Herlink is MIT. Never copy code, assets, copy text or
  resources from it. See `docs/ideas.md`.
- DRM is out of scope. Herlink is a yt-dlp front-end, not a bypass service.

---

## Where to start

1. Read `README.md` for what the product does.
2. Read this file for the code map.
3. Read `ROADMAP.md` for the current phase and the next subphase.
4. Read `AGENTS.md` before changing anything.
5. Run `npm run verify` before and after your change.
6. For layout claims, use a real terminal, not the test renderer.

If you are taking over mid-phase, check `ROADMAP.md` and `git log` first. The current branch and
any unmerged work are in `git status`; do not assume a clean tree means the phase is closed.
