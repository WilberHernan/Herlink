# Ideas from a mature downloader — reference study

Source: a mature Android downloader (Kotlin + Jetpack Compose), studied at a released
commit. This document is original analysis: no code, resources, copy or assets were taken.
The reference app is **GPL-3.0-or-later**; herlink is MIT.

> **Licence boundary.** This study is for **ideas and engineering patterns only**. Do not
> copy code, resource files, copy text or assets from the reference app. Every idea below
> is to be reimplemented independently in our own idiom.
>
> **Scope boundary.** The reference app talks to yt-dlp, a public downloader. It does not
> break DRM, and neither should we. The "access" section documents compatibility knobs that
> use the user's own session and yt-dlp's documented interface. Keep every one of them
> opt-in, off by default, and never build token farming or a bypass service.

---

## Contents

1. [Snapshot](#1-snapshot)
2. [Product model and transferable UX](#2-product-model-and-transferable-ux)
3. [Architecture and data flow](#3-architecture-and-data-flow)
4. [The yt-dlp request, field by field](#4-the-yt-dlp-request-field-by-field)
5. [Format model and selection](#5-format-model-and-selection)
6. [Engine management](#6-engine-management)
7. [Reliability, queue and state](#7-reliability-queue-and-state)
8. [Access, privacy and the compatibility toolbox](#8-access-privacy-and-the-compatibility-toolbox)
9. [Engineering system](#9-engineering-system)
10. [Library inventory](#10-library-inventory)
11. [Gap analysis against herlink](#11-gap-analysis-against-herlink)
12. [Backlog for herlink](#12-backlog-for-herlink)
13. [What not to copy](#13-what-not-to-copy)
14. [Evidence index](#14-evidence-index)

---

## 1. Snapshot

| Measure | Value |
| --- | --- |
| Platform | Android (minSdk 24, target 35, compile 37), Kotlin + Jetpack Compose |
| Size | 185 Kotlin files in `app/src/main`, 51,481 lines |
| Tests | 61 Kotlin test files, 6,096 lines, JVM only (Robolectric for layout) |
| Harnesses | 15 Python source-reading harnesses, 6,044 lines (local, not CI) |
| Text | 877 strings + 16 plurals, 10 translation folders, Weblate-managed |
| Releases | 19 changelog versions, 60 store changelogs |
| Stack | Compose BOM 2026.09, Media3 1.11, NewPipeExtractor, youtubedl-android 0.18.1 |
| Distribution | GitHub APK, F-Droid, Obtainium, OpenAPK; `github`/`fdroid` flavors |

The product thesis: *a front end for yt-dlp that behaves like a finished consumer app* —
1,500+ sites, no accounts, no tracking, no ads.

---

## 2. Product model and transferable UX

Surfaces: download home (link, batch, search), download sheet (quality ladder, audio
track, subtitles, chapters, cut, SponsorBlock, metadata, filename), queue (running /
finished / failed), history (files, properties, open/share), search + in-app playback,
converter, cookies/sign-in, settings (fetch, processing, appearance, storage, backup,
updates, advanced/proxy), first-run guidance, share target, an "instant" alias, home-screen
widget.

Concretely: four bottom tabs (`download`, `history`, `queue`, `more`), 58 screen files,
and 18 pushed routes — cookies, storage cleanup, fetch settings, sponsor, processing,
advanced, proxy, backup, storage locations, appearance, tools, converter, settings search,
documentation, and four update entry points. The More tab is a directory of 14
destinations, not a flat list of switches.

### 2.1 Decisions that transfer directly to a TUI

- **One screen owns the job.** Input, options and the go button live together. A terminal
  has even less room than a phone: one screen, one purpose, and a footer that never lies.
- **Progressive disclosure.** The sheet starts on the likely tab (audio when the link has
  audio), shows counts on each chip, and only exposes the long tail in sub-sheets. In a
  TUI this becomes: main screen → advanced panel → raw-args panel.
- **The queue is visible and durable.** Running, waiting, paused, finished and failed are
  all first-class. A terminal user switching sessions expects `herlink queue` to know what
  happened, not to have forgotten it.
- **Pause is a decision, not a failure.** Paused items are stepped over and survive a
  restart; they never auto-resume just because another download started.
- **A failure names its cause and its exit.** "Video unavailable" is not useful; "the site
  wants a session — pass `--cookies`" is. The error taxonomy below is the model.
- **Pre-read ladder.** A pasted link opens immediately with best/height/worst rows before
  metadata arrives, so the user can choose while the read runs. In a terminal the same
  trick removes the blank wait after paste.
- **Filters, not forty rows.** `suggested`, `smallest`, `all`, `generic` reduce a noisy
  format list to the choices a person actually makes.
- **Batch is a mode, not a loop.** One action bar, one settings set, one progress surface
  for N links. Do not make the user repeat flags per URL.
- **First run and what's new.** A short guided first download, and a one-time note after an
  upgrade. A TUI can do both in a single panel without a wizard.
- **Settings search.** Once there are more than ~15 options, a `/` filter is cheaper than
  reorganising the menu.
- **Language picker reads back the effective value.** Android 13 may own the choice; a TUI
  owns its config file, so read the file, not the flag you think you set.

### 2.2 TUI translations

| Reference behaviour | Terminal shape |
| --- | --- |
| Bottom tabs | Single screen with a mode line, or `1..4` accelerators |
| Download sheet with chips | Inline options row + `a` advanced panel |
| Foreground service + notification | Detached process + lockfile + desktop notification |
| Share target | `herlink <url>` alias and clipboard read |
| Home-screen widget | `herlink status --json` for a shell prompt/status bar |
| In-app playback | Hand off to `mpv`/`vlc` with the resolved stream URL |
| Robolectric screenshots | tmux capture matrix at fixed sizes |

---

## 3. Architecture and data flow

### 3.1 Wiring

No DI container. The application class wires singletons by hand; repositories are objects
over DataStore; one ViewModel owns the queue and the engine. This keeps the graph readable
at the cost of a 3,630-line ViewModel — the main structural weakness. herlink must keep the
same clarity without a god object: split the queue runner, the engine client and the view
state into separate modules from the start.

### 3.2 The one door to the engine

`download/YtDlpEngine.kt` serialises every run behind a `ReentrantReadWriteLock`:

- runs share a read lock;
- the binary is replaced only under the write lock, only when nothing is running;
- a damaged or too-old binary is restored from the bundled copy and the run retried once.

Reason: the engine zip is read lazily, so replacing it mid-run breaks post-processing with
"bad local file header".

`update/YtDlpUpdater.kt` adds channels (stable / nightly / master), a staged download that
goes live when the engine is free, a validity check, a health check (`--version`), a
"rejected tag" memory so a build that will not start is skipped, and an atomic rename.

### 3.3 Queue and state

- The queue is **persisted** as JSON, with a separate `held` flag, so a process kill loses
  nothing.
- `QueuedDownload` stores exactly what a download needs (chosen format, merge-audio
  selector, naming, options, `paused`, `requiresSignIn`) and deliberately **not** every
  format the source offered.
- Pause is a decision: a paused item is stepped over, never auto-restarted.
- Resume progress is measured from the files on disk (`fractionOnDisk`), because files
  survive a kill and memory does not.
- Failed attempts persist with their log, separate from cancellations, and are retryable
  across sessions.
- Runs are **sequential by design**, not parallel: yt-dlp already saturates the link, and
  every run shares one temp directory whose sweep cannot tell two runs' output apart.
  herlink's bounded parallel queue is a different, valid tradeoff — do not copy this
  constraint without copying the reason.
- `InfoCache` keeps parsed info + the engine's JSON, keyed and stamped by `ReadProfile`
  (player clients, tokens, metadata language, impersonation, proxy). A read is reused only
  while it still answers the same question; downloads replay the cached JSON with
  `--load-info-json`.

### 3.4 Background execution

A foreground service exists only to keep the process alive and to host the same progress
notification as the download (one notification, not two). The download coroutine is
process-scoped, not screen-scoped. Notification policy: progress silent and ongoing;
completion sound/popup only when backgrounded; cancel/error silent.

Terminal equivalent: the TUI detaches the runner into a child process with a lockfile and
a Unix socket/status file; the next `herlink` invocation attaches to the same state.

### 3.5 Storage, two tiers

- yt-dlp writes to app-specific storage (no permission);
- the finished file is published to public storage through MediaStore (zero-copy), with
  SAF user-picked folders for audio and video separately;
- if the picked folder refuses the file, it is **kept** and the user is told where it went
  (`SaveFallback`) instead of losing it;
- removable cards get an app folder and are listed with free space.

Terminal equivalent: write to the target directory; if it vanishes or is read-only,
finish into a fallback directory (`$HOME/Downloads` or the config dir) and print the real
path. Never delete a completed file because the destination moved.

### 3.6 Reading, listing, playing

- `MediaProbe` runs `--dump-single-json` with the downloader's fixed options and **degrades
  fields instead of failing**: Instagram commonly omits title, uploader, duration, codecs
  and sizes, so every field has a fallback and a format is dropped only when provably
  undownloadable.
- `LinkResolver` / `MediaSearch`: NewPipe is a **listing fast path** with yt-dlp behind it;
  downloads and format ids are always yt-dlp's. A site only one engine can list goes to it.
- Playback resolves streams, falls back through candidate URLs, handles chunked sources,
  and moves to a mini player when the screen scrolls away.

### 3.7 Sign-in, proxy, privacy

- `SiteAccess` carries the cookie file **and the browser identity** it was collected under;
  the same access object is used for the probe and the download, so formats cannot change
  between the two.
- An in-app sign-in writes Netscape cookies from a WebView.
- `NetworkProxy` covers all four network paths: yt-dlp (`--proxy`), OkHttp clients, the
  process-wide `ProxySelector`, and WebViews.
- Incognito is enforced at one gate (`recordHistory`), not at every call site.

### 3.8 Settings, backup, updates

- One repository over DataStore, with typed accessors and defaults.
- Backup: categories (settings, history, queue, failed, cookies, search), schedule
  (off/daily/weekly), retention, folder choice, preview on restore, blocks backups from
  newer versions, restores the app language, redacts the proxy password.
- App update checks GitHub releases, downloads the APK, uses `FileProvider`; the F-Droid
  flavor does not self-update (F-Droid owns updates). App channels: stable / beta /
  nightly.

### 3.9 End-to-end flow

```
input (arg, paste, file, search, clipboard)
  → resolve listing (optional fast reader) ──fallback──→ yt-dlp --dump-single-json
  → normalize into MediaInfo (formats, audio languages, subtitles, chapters)
  → choose format/options (or generic ladder before the read lands)
  → append QueuedDownload (chosen selector + merge audio + options)
  → runner claims the queue (single owner)
  → build request (cached --load-info-json or URL)
  → engine run (read lock) → progress/step markers
  → post-process (merge, extract, remux, subs, sponsorblock, tags, cover, split)
  → publish (MediaStore/SAF; fallback if refused)
  → history entry (unless incognito) / failure entry with log
```

### 3.10 Where the code actually lives

Measured at the studied commit (`app/src/main`, Kotlin):

| Area | Files | Lines | Share | What it means |
| --- | --- | --- | --- | --- |
| `ui/` | 99 | 32,650 | 63% | Screens, sheets, theme, navigation |
| `download/` | 40 | 9,932 | 19% | Engine, request building, queue runner, probe |
| `data/` | 10 | 2,946 | 6% | Settings, queue, history, failed, backup, cookies |
| `update/` | 8 | 2,559 | 5% | Engine updater and app updater |
| `util/` | 20 | 2,178 | 4% | Storage, notifications, locale, formatting |
| `converter/`, `widget/`, `utils/` | 6 | 823 | 2% | Converter UI, widget, crash logger |

Two lessons for a TUI:

- **The engine and queue are 19% of the app; the UI is 63%.** In herlink the ratio should be
  closer to even, because Ink has no layout system to fight and no 58 screens to build. If
  `app.tsx` starts to dominate, that is the warning the reference already earned.
- **Persistence is small but load-bearing (6%).** Ten files hold every fact that must survive
  a restart. Treat that folder as one module with a schema version and a test per file, not
  as helpers sprinkled through the UI.

Individually: `SettingsRepository` 762 lines, `CookieRepository` 550, `BackupRepository` 545,
`DownloadQueueRepository` 423, `DownloadHistoryRepository` 261, `FailedDownloadRepository` 173,
`HomeResultsRepository` 100, `SearchHistoryRepository` 57, `SaveDirs` 24,
`GlassDefaultMigration` 51. Settings is the largest because every feature adds a key; herlink
should group keys by feature and keep one typed default per group, not one flat namespace.

---

## 4. The yt-dlp request, field by field

This is the most reusable part: the app is a careful client of a complex CLI. Every flag
below is a decision herlink can make too. Order matters; later arguments intentionally win.

### 4.1 Base

| Arg | Why |
| --- | --- |
| `-o <dir>/<template>` | Absolute path; a bare template resolves against the process cwd, which is not writable on Android. |
| `--no-playlist` | One link is one item unless the user chose a collection. |
| `--no-mtime` | Do not inherit the source's timestamp; the file is new here. |
| `--windows-filenames` | Only when the target is FAT/exFAT (removable card); avoids a failure at the very end. |
| `--cache-dir <dir>` | Keep extraction caches beside the app, not in an unwritable default. |
| `--load-info-json <file>` | Reuse a recent read; skip repeated extraction (5.8 s → 3.2 s measured). |

### 4.2 Transfer and network

| Arg | Why |
| --- | --- |
| `--limit-rate <rate>` | User ceiling; omitted entirely when unset, never a huge number. |
| `--concurrent-fragments <n>` | Only affects segmented streams; safe for every source. |
| `--throttled-rate <rate>` | Re-fetch when the site throttles below this floor. |
| `--force-ipv4` | Escape broken IPv6 routes on some networks. |
| `--proxy <url>` | Same proxy as the metadata read; fail closed if it is down. |
| `--sleep-requests <s>` | Politeness for rate-limited sites; off by default. |
| `--no-check-certificates` | Only as an explicit advanced opt-in. |
| `--retries` / `--socket-timeout` | Exposed as Fast/Balanced/Thorough fetch modes (5 s/1, 10 s/3, 20 s/10). |

### 4.3 Access

| Arg | Why |
| --- | --- |
| `--cookies <file>` | The user's own session, collected under a matching user agent. |
| `--user-agent <ua>` | Must match the cookie jar, or the site sees a different client. |
| `--impersonate <browser>` | Only when `--list-impersonate-targets` says the engine supports it. |
| `--extractor-args youtube:...` | One value only: `player_client`, `po_token`, `visitor_data`, `lang`, extra `key=value`. |
| `--extractor-args` for other sites | Raw `key=value;key=value`, passed through untouched. |

### 4.4 Format selection

- Generic row: `-f <selector>` plus `-S <sort>`; a preferred codec is appended to the sort
  (`vcodec:h264`, `acodec:opus`) so it never costs resolution or bitrate.
- Video-only row: `<video>+<audioId>/<video>+ba[language^=xx]/<video>+bestaudio/<video>/<nearest>`.
  The chain is the point: a soundtrack that disappeared must not fail the download.
- Audio: `<audio>/ba[language^=xx]/<nearest audio>`.
- Merge container: the user's choice, else `mp4` when a merge happened; never guessed for a
  single ready-made file.
- Audio always extracts (`-x`), even with no conversion: an Opus stream inside WebM must
  become an `.opus` file, not a `.webm` with an audio extension.

### 4.5 Post-processing

| Feature | Args and decisions |
| --- | --- |
| Cover | `--embed-thumbnail`; `--convert-thumbnails jpg`; crop with `jpg>png/jpg` + `--ppa ThumbnailsConvertor:-vf crop=...` because yt-dlp skips conversion when the format already matches, which left JPEG covers uncropped. |
| Cover-safe container | Remux to MKV for video (takes any codec); convert audio to a cover-capable format; skip the cover for WebM/AVI/FLV/WAV rather than fail. |
| Chapters | `--embed-chapters`; `--sponsorblock-mark all` so SponsorBlock segments become chapters; `--split-chapters` with an absolute `chapter:` output template. |
| SponsorBlock | `--sponsorblock-remove <ids>`, `--sponsorblock-mark all`, `--sponsorblock-api <url>`; yt-dlp owns the API and its changes. |
| Subtitles | `--write-subs` even when embedding (embed alone does not fetch uploaded subs with auto-captions on), `--embed-subs`, `--compat-options no-keep-subs`, `--write-auto-subs`, `--sub-langs`. |
| Subtitle languages | Narrow default (`en,en-US,en-GB,en-IN,en-CA,en-AU,.*-orig`) instead of `en.*`, which fetches every machine translation and one 429 fails the download. |
| Metadata | `--embed-metadata`, `--parse-metadata` with literal escaping; copy uploader to artist for music sites; give album-less audio its title as album so covers do not merge. |
| Cut | `--download-sections "*start-end"` in seconds; `--force-keyframes-at-cuts` for exact cuts (4.52 s vs 4.72 s) at the cost of re-encoding. |
| Live | `--live-from-start`; `--wait-for-video 60-600` (poll slowly, not every few seconds). |
| Extra args | Shell-like split, quote-aware; reserved options removed (`-o`, `--paths`, `--load-info-json`, `--quiet`, `--dump-json`, `--cookies`, ...) so a user cannot break the app's own output contract; download-only extras go last. |

### 4.6 Filename templates

- Offer named fields and presets; keep `%()` expressions exactly as written.
- Outside fields: `/ \ : * ? " < > |`, control chars → `_`; a lone `%` → `%%`.
- Strip leading dots/spaces (hidden files are swept as leftovers); append `%(ext)s` if absent.
- Cap free-text fields in bytes (`%(title).120B`), not characters: 255 bytes is the limit,
  and CJK/emoji take 3–4 bytes each; leave room for extension, `.part`, and chapters.
- Substitute edited title/author as literal text, never as a template.
- Chapter output also absolute and bounded: `%(title)s - %(section_number)02d %(section_title)s.%(ext)s`.

---

## 5. Format model and selection

`MediaFormat` carries: id, selector, sort, label, ext, vcodec, acodec, height, fps,
bitrate, size, hasVideo/hasAudio, generic flag, audio language.

Selection rules worth reimplementing:

- **Quality rung normalization.** A 1920×800 film is 1080p; a vertical 1080×1920 clip is
  1080p; 1072/1088 lines round to the same rung. Do not trust raw height as the label.
- **Language-aware picks.** Prefer the sheet's audio language, then the codec, then size.
- **Ceiling, not exact match.** "720p max" means the tallest stream at or below 720, with
  a fallback to the nearest available when the source offers nothing that low.
- **Filters:** `SUGGESTED` (one per resolution/fps/codec/language, drop loudness
  duplicates), `SMALLEST` (smallest per level, unknown sizes excluded), `GENERIC` (best
  rows only), `ALL`.
- **Generic before read.** `best`, `~2160p`…`~144p`, `worst` exist before metadata; when
  the read lands, map the choice onto a concrete stream, keeping it if the id still exists.
- **Degrade, do not fail.** Missing title/uploader/size/codec are normal; drop a format only
  when it cannot be downloaded.

Codec preferences are sort hints, never hard filters. The download must always have a
fallback path.

---

## 6. Engine management

What the reference does, and why each piece exists:

1. **Read/write lock.** Runs share reads; replacement takes the write lock and only when
   idle. Without it, a lazy zip import breaks mid-post-process.
2. **Staged update.** Download next to the live binary, validate the zip (`PK` header, size
   sanity ≥500 KB), run `--version`, then rename atomically. Keep the previous binary until
   the new one starts.
3. **Rejected builds.** A tag that fails the health check is remembered and skipped, so
   auto-update does not loop on a broken release.
4. **Bundled fallback.** A damaged ("bad local file header", `ZipImportError`) or too-old
   ("no such option") binary is restored from the bundled copy and retried once.
5. **Channels.** Stable / nightly / master, each with its own GitHub repo. The user chooses
   freshness vs stability; the app never silently switches.
6. **Idle swap.** A staged binary applies when the last run releases the read lock, or at
   the next launch — never mid-download.
7. **Version cache.** Keyed by file size + mtime, so showing the version does not spawn the
   engine each time.
8. **Two updaters, two contracts.** The engine updater replaces a binary inside the app; the
   app updater downloads an APK from GitHub releases and hands it to `FileProvider`. The
   F-Droid flavor **does not self-update** — the store owns that path. In a CLI these collapse
   into `herlink update` (app) and `herlink engine update` (binary), with different trust and
   restart rules.
9. **An update is cancellable and single-flight.** The active HTTP call is tracked so a
   progress screen can abort it without leaving a half file behind; a second start does not
   silently double the work.
10. **Release notices are posted once per version**, except "installed", which is always
    news. Each event (available / installed / failed) has its own user toggle, and the check
    goes through the same proxy as everything else.

Terminal translation: `herlink engine status|update --channel stable|nightly|master`,
lockfile + PID check, atomic rename, health check, and a `~/.cache/herlink/engine/` layout.
Do not run two engine updates concurrently.

---

## 7. Reliability, queue and state

### 7.1 Error taxonomy

The classifier's **order** is the design:

1. `unsupported url` → unsupported site.
2. Region markers → refused (proxy/region may help).
3. Removed/terminated/deleted → gone (no retry).
4. Cookie/sign-in markers → sign in.
5. Rate-limit markers → refused (retry later).
6. Unavailable/404/not found → gone.
7. 401/403/429 → refused.
8. Everything else → unknown (the download may still work).

Each class maps to one action: sign in, add cookies, change proxy, stop, retry, or "try
anyway". A single "download failed" string is a product bug.

### 7.2 Queue

- Durable JSON: queue + `held` flag; write atomically; read once at startup.
- Per-item record: URL, title, author, thumbnail, duration, format id/selector/sort/label,
  ext, hasVideo/hasAudio, size estimates, merge audio, output dir, options, paused,
  requiresSignIn. **Not** the full format list.
- One owner token prevents two runners from draining the same queue.
- Paused items are skipped, not removed; `held` survives restart.
- Duplicate URLs are ignored on add.
- A save that runs later must read the queue at write time (`saveCurrent`), or a
  concurrently added item is overwritten by an older copy.
- Failed items keep a log tail and the original payload; retry groups by (options, folder)
  and writes once per group, not once per item.

### 7.3 Storage

- Two tiers: private temp → public publish; SAF for user folders.
- Publish failure must keep the file and report the fallback path.
- Free-space preflight before a batch; removable cards need `--windows-filenames` and an
  app-owned folder.
- Filename sanitation at two levels: the template (structure) and each substituted value
  (bytes, rejected characters, never empty).

### 7.4 Progress and stages

- Parse `[download] 42.5% ... at 2.35MiB/s ETA 00:10`; show rate and ETA from the same
  source in every surface so they never disagree.
- Pace UI updates by time, not by percentage: a large transfer repeats the same percentage
  for seconds while speed/ETA move.
- Map post-processor markers (`[merger]`, `[extractaudio]`, `[videoremuxer]`,
  `[embedsubtitle]`, `[modifychapters]`, `[metadata]`, `[embedthumbnail]`,
  `[splitchapters]`) to named stages. Unknown markers are skipped, not errors.
- Expected total bytes uses the chosen video + merge audio sizes; progress never regresses
  below what is already on disk.

### 7.5 Cache

- Three artifacts: parsed info (fast UI), engine JSON (fast download), collection listing.
- TTLs: metadata 6 h; engine JSON 1 h (signed URLs die); max 50 payloads on disk, 200 reads
  per reader in memory.
- Stamp includes only what changes the answer: proxy, impersonation, YouTube clients/tokens/
  visitor/lang/extra args. Timeouts/retries/pacing do not invalidate.
- A cookie change clears the cache wholesale; incognito reads stay in memory.
- Treat every miss, expiry and decode failure as ordinary.

### 7.6 Network state

- No internet: keep the queue, stop the service, tell the user; do not mark items failed.
- Wi-Fi-only is checked **once at run start**, not throughout: dropping Wi-Fi mid-transfer
  must not waste what was already fetched. Ask "is this Wi-Fi/Ethernet", not "is this
  cellular" (USB/Bluetooth tethering is neither).
- Proxy down means fail, not fall back to a direct connection.

### 7.7 Notifications, and what a TUI owes instead

The policy is deliberate, not incidental:

| Event | App visible | App not visible | Why |
| --- | --- | --- | --- |
| Progress | silent, ongoing | silent, ongoing | It changes every second; alerting would be noise |
| Paused | silent, ongoing, Resume + Cancel | same | A held download is still owed; the shade is the only place it exists |
| Completed | silent, low priority | sound + heads-up | A finished download is only news when nobody is watching |
| Failed | silent, low priority | sound + heads-up | Failure found later is worse than being told |
| Batch summary | silent | loud only if failures and not cancelled | A run the user cancelled is not an alert |
| Wi-Fi-only wait | not posted | silent | The screen already says it; the shade is for when there is no screen |

In a terminal the equivalents are: a progress line that updates in place and never rings; a
bell only for a failure the user is not looking at, and only when the terminal's focus state
can be trusted; an exit code that separates cancelled from failed; and a one-line batch
summary with `done / failed / cancelled`, because reporting a cancelled 80-item playlist as
"1 failed" is a lie by omission.

Notification-shaped traps worth carrying over:

- **A paused item gets its own notification id.** The running notification belongs to the
  foreground service; stopping the service removes it, so reusing the id posts into a
  notification on its way out.
- **Every action needs a distinct request code.** Two buttons built with the same pending
  intent are the same intent; the second silently replaces the first.
- **The failure reason travels in the tap target.** State can be gone by the time the user
  taps; carry the message, not a pointer to where it used to be.
- **Progress is the app's own arithmetic; speed and ETA come from the engine.** A line that
  fails to parse must still leave a usable percentage.
- **Titles are shortened to one line, on a word boundary.** In a terminal: truncate by display
  width, not code points, and never let an absolute path eat the line.

### 7.8 Diagnostics that stay local

The reference keeps a **last-session, in-memory** buffer: uncaught exceptions with stack
trace, app version, Android version, device and ABI; plus a download-error report with time,
URL, platform, error and the engine's log lines. Nothing is written to disk, nothing leaves
the device, and the buffer dies with the process.

For herlink, the same shape with a terminal flavour:

- `--verbose` prints the engine argv and its stderr to the terminal, redacted.
- `~/.local/state/herlink/herlink.log` is capped and rotated (for example 1 MB × 3), so a
  user can attach it to an issue without a debug build.
- `herlink doctor` prints versions (herlink, Node, yt-dlp, ffmpeg), config path, writable
  checks, proxy reachability, and the last N errors.
- Error reports include the **shape** of the command, not the user's URL. Replace host and
  query with placeholders; never include cookies, tokens or headers.
- A crash handler must never throw while handling a crash. Wrap its own body and delegate to
  the previous handler.

### 7.9 Defaults the reference ships

These are product decisions, not neutral zeroes. Copy the reasoning, not necessarily the value.

| Setting | Default | Reason |
| --- | --- | --- |
| `embedThumbnail` | on | Cover art is expected in music players; off was the old default and surprised people |
| `addChapters` | on | Chapters are metadata the source already provides |
| `embedSubs` | on | Subtitles are part of the file, not an extra step |
| `deleteSubsAfterEmbed` | on | Once embedded, sidecar files are clutter |
| `useSponsorBlock` | on (cut list empty) | Useful the moment a category is chosen |
| `videoQuality` | 0 (best) | "Best available" is the honest default; a ceiling is opt-in |
| `filenameTemplate` | `%(title)s.%(ext)s` | Predictable and readable |
| `subLanguages` | `en,en-US,en-GB,en-IN,en-CA,en-AU,.*-orig` | Prefer authored English, fall back to original-language subs |
| Search results | 25 | Enough to choose, cheap to list |
| In-app play quality | 720 | Streaming is not archival |
| yt-dlp update notices | off | Update noise is opt-in |

Two rules behind the table: a default must be the answer most users would choose, and a
migration must preserve a user's explicit choice even when the default changes (the reference
rewrites the legacy subtitle string instead of letting it win).

### 7.10 Edge cases that exist for a reason

| Symptom | The real cause | The reference fix | herlink translation |
| --- | --- | --- | --- |
| Post-processing fails with "bad local file header" | the engine zip is read lazily and was swapped mid-run | write lock; swap only when idle | lockfile, wait for the child to exit |
| A build updates but never starts | release is fine for most devices, broken on this Python/ABI | `--version` before the swap; remember the rejected tag | health check; skip that version |
| A downloaded file disappears | it was published to a folder that had been removed | keep the temp file and report the fallback path | finish to a fallback dir and print it |
| A resume restarts from zero | progress lived in memory only | measure the fraction from the files on disk | read `.part` size |
| A queued item vanishes after adding another | an older in-memory copy was saved over the new file | read the queue at write time | single writer; reload before save |
| Signed media URLs expire | cached engine JSON outlives the signature | 1 h TTL; invalidate on stamp change | same |
| A site checks UA vs cookies | the jar was collected under a different user agent | store the UA with the jar and use both | same (P1) |
| A FAT card gets odd filenames | `:` `?` `*` and long names are illegal | `--windows-filenames`, byte-capped substitution | same when the target is FAT |
| A playlist reports "1 failed" after cancel | cancellation was counted as failure | summary reports done/failed/cancelled separately | same in the exit summary |
| A backup restores an older schema over a newer app | no version guard | refuse backups from a newer version | schemaVersion check |
| A backup leaks the proxy password | it was serialized verbatim | redact on write and on display | same |

---

## 8. Access, privacy and the compatibility toolbox

This section is about **legitimate compatibility**: the user's own session, their own
network, and options yt-dlp documents. It is not a DRM or anti-bot circumvention guide.

- **Cookies are the user's.** Never ship, scrape or share a cookie jar. Pair the jar with
  the user agent it was collected under, and use the same object for read and download.
- **Advanced options are off by default.** Player clients, PO tokens, visitor data,
  impersonation, extra extractor args, raw download args — all opt-in, all visible, all
  removable.
- **Validate before passing.** Impersonation targets are checked against
  `--list-impersonate-targets`; PO tokens must match `client.context+token`; YouTube
  language codes must be from yt-dlp's accepted set; reserved output/parse options are
  stripped from user args.
- **Never interpolate a user string into a shell.** Pass argv arrays. If a raw-args feature
  exists, parse quotes yourself (or accept a JSON array, as herlink already does) and
  reject options that would move the output or change the parse format.
- **Proxy every path.** Engine, HTTP clients and any embedded browser. Redact the password
  in backups and UI; fail closed when the proxy is unreachable.
- **Rate limiting is politeness.** `--sleep-requests`, bounded retries and backoff reduce
  load; they are not a way to hammer a site harder.
- **PO tokens.** The reference offers an optional on-device source and accepts pasted
  tokens, used only when no token was supplied. That is a compatibility feature for the
  user's own playback session, not something herlink should automate at scale. If we ever
  expose it, it is a pass-through string and nothing more.
- **Incognito at one gate.** One `recordHistory` decision; no per-call-site checks.
- **No telemetry.** Crash logs stay local, bounded, and never include URLs, cookies or
  tokens.

---

## 9. Engineering system

### 9.1 Build and release

- Versions are **literals** in the Gradle file because F-Droid reads the file with a regex
  and never runs Gradle.
- Per-ABI `versionCode` offsets (universal lowest, 64-bit above the 32-bit build it can
  also run), so a device installs the best APK it can.
- Two flavors (`github`, `fdroid`); release signing read from an external directory, with a
  warning instead of an unexplained failure when it is missing.
- Reproducibility: `dependenciesInfo` off, one native library kept unstripped because NDK
  strip output differed byte-for-byte, no minification.
- Release workflow: tests first, tag must equal `versionName`, five store changelogs must
  exist, keystore only in the publishing job, publishing action pinned to a commit.
- Branch model: `feat/* → nightly (squash PR) → main (merge commit) → tag → release`.
  Reverting a release is one `git revert -m 1`.

### 9.2 CI

Three jobs by design: string resources (seconds), unit tests, build. Debug on PRs, signed
release on `main` only. Concurrency cancels superseded runs. Test counts are posted as a
non-required check so forks are not blocked. Artifact upload is `continue-on-error` — a
storage quota is not a failed build. Permissions are split: `checks: write` for tests,
`contents: write` only in the publishing job.

### 9.3 Text and translations

`tools/strings/check.py` is a gate, not advice: a non-zero exit blocks every further edit.
The rules it enforces are the transferable part, not the Python:

- **Find the literals that reach users.** It matches `Text(`, `contentDescription`,
  `title`, `label`, `hint`, `placeholder`, `description`, `subtitle`, `value`, `message`,
  toast and notification setters, across line breaks. A literal is allowed only if it is on
  `literal-allowlist.txt` as `file:line: reason` — the reason is mandatory.
- **Naming.** Keys are `lower_snake_case`; `text_1`, `button_2`, `guide_step_3` are rejected
  because the number stands in for a meaning. A number that *is* the meaning (a resolution)
  is allowed.
- **No duplicate keys** — the last one silently wins. **No dangling references**, no
  `R.string` name used but missing. **No orphan keys** — defined and referenced nowhere,
  which is the signature of writing strings from a plan instead of from the source.
- **Values.** Not empty; not starting with `@` or `?` (read as a reference); apostrophes
  escaped as `\'` unless the whole value is wrapped in double quotes; a stray `"` is dropped
  by Android unless escaped.
- **Placeholders.** Every call site of a key containing `%1$s` must pass the argument, or
  the user sees the raw token. The placeholder set must match across translations. yt-dlp's
  `%(title)s` templates pass through untouched and are exempt.
- **Markup survives.** `<b>`, `<i>`, `<a>`, `xliff:g` must be present in the translation,
  with the same tags.
- **URLs must exist in the source.** A translation may not send users to an address the
  English text never mentioned — the one way a translator can add a destination.
- **Plurals** need `one` and `other` (Android requires `other`), and must actually show the
  count, or they did not need to be plurals.
- **One sentence, one key.** Building a sentence from two translated strings is grammatical
  in English and wrong in most other languages; the checker fails on it.
- CI fails on **wrong** translations, not on **untranslated** ones. Coverage is reported, a
  language is *offered* at 80%, and a partial folder still ships for the system to use.
- Weblate owns translations; contributors never edit `values-*` directly.

The lesson for herlink's `src/lib/i18n.ts`: the same test, not the same convention. A test
that scans for literals outside the catalogue, checks placeholder parity between `es` and
`en`, and fails on unused keys is worth more than a README paragraph.

### 9.4 Documentation and community

- Website + guide + FAQ + What's new are generated from the repo (`pages/`,
  `tools/site/build_site.py`), with checks for placeholders, broken links, and plain
  punctuation. Version, languages and screenshots fill themselves in.
- `CHANGELOG.md` follows Keep a Changelog; store changelogs are per version code.
- `CONTRIBUTING.md` states the review contract; `SECURITY.md` routes vulnerabilities
  privately; issue templates require evidence.

### 9.5 Tests

- Kotlin unit tests are the only ones in CI. They cover pure logic (format parsing, queue
  state, link keys, template args), infrastructure (proxy, backups, updaters) and
  **layout with Robolectric**: bounds, ordering, overlap at several font scales and widths,
  plus PNG dumps for a human to look at.
- Python harnesses are explicitly local tools; the README says why they are not in CI
  (they read source as text and can pass while the app is wrong).
- The test runner prints per-test lines, a bar, counts and elapsed time.

### 9.6 Documentation pipeline (worth copying in miniature)

A `docs/` folder plus a generated index is enough for herlink. The transferable rules:
validate links, forbid empty placeholders, keep version/language/screenshot facts in one
source, and fail the build when a page references something that no longer exists.

### 9.7 How a language is chosen

The reference resolves language in three layers, and the first one is "do nothing":

1. **No choice stored** → the platform picks the closest `values-xx` to the device language,
   falling back to English. Most users never open the picker.
2. **A choice stored** → Android 13+ keeps it in the platform (`LocaleManager`), so it appears
   beside every other app in system settings and survives the app's data being cleared.
   Below 13 the tag lives in preferences and the activity context is wrapped at creation.
   That read is the reason it uses `SharedPreferences` and not the suspending DataStore: it
   is needed in `attachBaseContext`, before anything can await.
3. **The picker** lists each language by its **endonym** (`Español`, `简体中文`, `हिन्दी`),
   with the English name under it only as a rescue for someone who arrived by accident.

Rules worth taking to a CLI:

- `LANG`/`LC_ALL` is layer 1; a `--lang` flag and a config key are layer 2; a picker is layer 3.
- Name languages in their own script and sort by that name.
- Ship partial translations, but only *offer* a language once it is mostly translated (the
  reference uses 80%), so nobody chooses a language that is half English.
- Read the locale once per process, before constructing anything that emits text.

---

## 10. Library inventory

The Android libraries are mostly platform glue. The transferable value is **what each one
buys**, not the dependency itself.

| Library | Role | herlink equivalent / verdict |
| --- | --- | --- |
| youtubedl-android 0.18.1 | Bundles yt-dlp + FFmpeg, manages the binary, exposes a request API | Shell out to the system `yt-dlp`/`ffmpeg`; keep a version check and a managed binary only if Termux cannot provide one |
| NewPipeExtractor 0.26.5 | In-process fast listing/search/playback for a few sites; never downloads | No mature Node equivalent; yt-dlp listing is fast enough. Skip unless a specific site needs it |
| OkHttp 5 | HTTP for release metadata, URL checks, thumbnails | Node 22+ `fetch`; no dependency needed |
| DataStore Preferences | Typed key/value persistence with flows | Versioned JSON files + atomic write; no dependency |
| kotlinx-coroutines | Structured concurrency, cancellation, flows | `AbortController` + promises; already the model |
| Compose / Material 3 / Navigation | UI, motion, routing | Ink + a small screen state machine |
| Coil 3 | Image loading/caching | Not applicable in a terminal (optionally `chafa` for previews) |
| Media3 / ExoPlayer | In-app playback and cut preview | Hand off to `mpv`/`vlc`; do not embed a player |
| androidx.browser / webkit | Custom Tabs, WebView proxy, sign-in | Not applicable; cookies come from the user's browser or a file |
| org.json | JSON in tests and payload parsing | `JSON.parse` |
| Robolectric + Compose UI test | JVM layout bounds and screenshots | tmux capture matrix + assertions on the rendered text |
| profileinstaller | Startup profile outside Play | Not applicable |
| `--load-info-json` (yt-dlp feature) | Reuse extraction | **Adopt**; biggest single latency win |
| `--extractor-args` (yt-dlp feature) | Site-specific compatibility | **Adopt** as opt-in passthrough |
| `--impersonate` (yt-dlp feature) | Browser TLS/HTTP fingerprint | **Adopt** only after `--list-impersonate-targets` |
| `--download-sections` (yt-dlp feature) | Cut before download | **Adopt** in P2 |
| `--sponsorblock-*` (yt-dlp feature) | Segment removal/marking | Already present in herlink |
| `--parse-metadata` (yt-dlp feature) | Tag editing | **Adopt** if metadata editing is exposed |

**Takeaway:** do not add Android-shaped dependencies to a terminal app. Copy the protocol:
argv arrays, typed options, persisted state, atomic files, bounded caches.

---

## 11. Gap analysis against herlink

herlink today: Node/TypeScript + Ink, yt-dlp front end, bounded parallel queue with
per-item state machines, playlist strategy, error translation, SponsorBlock, cookies and
`--cookies-from-browser`, filename templates, `--arg`/`--template` passthrough with a
dangerous-option blocklist, DRM/403 audio fallback, retry/backoff, Termux storage/wakelock,
es/en voice, 502 behaviour tests, tmux layout checks, CI on Node 22/24/26, no docs beyond the README, no
persisted queue.

| Capability | Reference | herlink today | Verdict |
| --- | --- | --- | --- |
| Per-item state machine, pause, cancel | yes | yes | **On par** |
| Queue concurrency | one at a time, deliberate | parallel, bounded | **Different tradeoffs; keep ours** |
| Playlist strategy | yes | yes (documented) | **On par** |
| Error taxonomy with fix | yes | yes | **On par** |
| SponsorBlock, chapters, subtitles | yes | partial | **Extend (P1/P2)** |
| Cookies + browser identity pairing | yes | cookies yes, UA pairing no | **Adopt (P1)** |
| Extra-args safety | yes | yes, with blocklist | **On par**; add reserved-option audit |
| Durable queue across restarts | yes | no | **Adopt (P0)** |
| Failed history with log + retry | yes | in-session only | **Adopt (P0)** |
| CI on every change | yes | no | **Adopt (P0)** |
| String literal + placeholder gate | yes | convention only | **Adopt (P0)** |
| Changelog + release discipline | yes | no | **Adopt (P0)** |
| Docs guide / FAQ / site | yes | README only | **Adopt (P1)** |
| Read cache (`--load-info-json`) | yes | no | **Adopt (P1)** |
| Engine channels + staged atomic update | yes | `-U` only | **Adopt (P1)** |
| Search from the app | yes | no | **Adopt (P1)** |
| Cut before download | yes | no | **Adopt (P2)** |
| Storage preflight + fallback | yes | partial | **Adopt (P1)** |
| Backup/export settings + history | yes | no | **Adopt (P2)** |
| Layout tests at many sizes | yes | tmux captures | **Extend (P1)**: matrix harness |
| In-app playback, widget, share sheet, glass | yes | n/a TUI | **Not applicable** |
| Terminal-native interaction (mouse, keys, fullscreen) | n/a | yes | **Our edge — keep** |
| Zero runtime deps beyond Ink/React | n/a | yes | **Our edge — keep** |

---

## 12. Backlog for herlink

### P0 — foundations that make everything else cheaper

1. **CI** (`.github/workflows/ci.yml`): `npm test`, `npm run typecheck`, `npm run build`
   on push/PR; quoted test glob; Node 22/24/26 matrix; concurrency cancel; no secrets.
   *Done when:* a red test blocks the branch and a fork PR runs without write permissions.
   **Done (ROADMAP 1.1).**
2. **Text gate**: a test that scans `src/**/*.{ts,tsx}` for user-facing literals outside
   `src/lib/i18n.ts`, with a small allowlist that requires a reason per entry; plus a
   placeholder-parity check between `es` and `en`.
   *Done when:* adding a hardcoded label fails the suite with the file and line.
   **Done (ROADMAP 1.2), with an AST scanner and a literal-based allowlist.**
3. **Durable queue**: `~/.config/herlink/queue.json`, `{schemaVersion, held, items[]}`,
   atomic write (`tmp` + rename), validation on read, `paused` semantics, resume on start.
   *Done when:* kill -9 mid-batch, reopen, and the remaining items continue with their
   original options.
4. **Failed history**: `~/.config/herlink/failed.json` with a sanitized log tail, URL,
   timestamp, attempts and the original choice; `herlink retry` drains it.
   *Done when:* a 403 stays retryable after a restart and a cancel does not.
5. **Changelog + release checklist**: `CHANGELOG.md` (Keep a Changelog) and a release
   script that ties `package.json` version, git tag and notes together.
   *Done when:* `npm version` cannot produce a tag without a matching changelog entry.

### P1 — capabilities that change the product

6. **Info cache**: `~/.cache/herlink/info/<hash>.json` + a meta stamp; replay with
   `--load-info-json`; TTL 1 h for engine JSON, 6 h for parsed info; invalidate on engine
   version, cookies, proxy, impersonation, extractor args or player clients.
   *Done when:* a second download of the same link skips extraction and a changed flag
   invalidates the entry.
7. **Engine lifecycle**: `herlink engine status|update --channel`, staged download, zip/size
   validation, `--version` health check, atomic swap with a lock, rejected-tag memory.
   *Done when:* updating while a download runs waits for idle; a corrupt build falls back.
8. **Search**: `herlink search <query>` using `ytsearchN:` (and `scsearchN:`), feeding the
   same selection/queue pipeline; optional `--source youtube|soundcloud`.
   *Done when:* results can be queued without a second paste and errors keep the taxonomy.
9. **Storage safety**: preflight free space, writable check, fallback directory, report the
   real path; `--windows-filenames` equivalent for FAT targets.
   *Done when:* removing the target directory mid-download still leaves a playable file.
10. **Docs**: `docs/guide.md`, `docs/faq.md`, `docs/configuration.md`, linked from the
    README; validate internal links in CI.
    *Done when:* a new user can go from install to first download without reading source.
11. **Layout matrix**: a script runs the TUI at 40×24, 60×24, 84×30 and 84×44 in tmux,
    captures panes, and asserts the footer/keys are present and not overflowing.
    *Done when:* a layout regression fails with the captured pane attached.
12. **Cookie identity**: store/read the user agent alongside the cookie file and pass both;
    document where to get a jar without shipping one.
    *Done when:* a site that checks UA/cookie consistency stops failing after sign-in.

### P2 — polish with real value

13. **Cut**: `--download-sections` with `start:end` parsing, live duration validation, and
    an optional `--force-keyframes-at-cuts` flag.
14. **Backup/export**: one JSON with config, history and queue; restore with preview and
    schema-version guard; never include cookies by default.
15. **First-run + what's new**: one panel, one demo download, a `seenVersion` marker.
16. **Settings search**: `/` filter over the options list.
17. **Release provenance**: `npm publish --provenance`, signed tag, and a release workflow
    that verifies tag == `package.json`.
18. **Metadata editing**: `--embed-metadata` + `--parse-metadata` for title/author, with
    literal escaping (colons, `%`, one-word titles).

### Acceptance rule for every item

A change is done only when: behaviour has a test that fails without it; `npm test`,
`npm run typecheck`, `npm run build` pass; layout was checked in a real terminal; and the
diff contains no unrelated edits.

---

## 13. What not to copy

- **3,630-line ViewModel** and 1,660-line screen. Split runner / engine / state early.
- **Quality derived from labels** (parsing `1920x1080` out of a string). Use structured
  format fields first, labels only as a last resort.
- **Python harnesses duplicating Kotlin logic** — the maintainers themselves warn they can
  pass while the app is wrong. Put the equivalent checks in the real test suite.
- **Changelog as a wall of micro-details**; keep the user-facing "what changed" short.
- **Android-only ceremony**: services, notifications, SAF, widgets, WebViews. A TUI needs
  a lockfile and a status file, not a platform framework.
- **A god object of settings**: typed, grouped config with defaults and one writer.
- **Token farming or bypass services.** Optional pass-through only; opt-in, documented,
  removable.
- **GPL code, resources or copy.** Ideas only.

---

## 14. Evidence index

| Topic | Where in the reference app |
| --- | --- |
| Engine gate + binary swap | `download/YtDlpEngine.kt`, `update/YtDlpUpdater.kt` |
| Durable queue | `data/DownloadQueueRepository.kt`, `download/DownloadViewModel.kt` (`runQueue`) |
| Read cache + invalidation | `download/InfoCache.kt`, `download/ReadProfile.kt` |
| Storage + fallback | `util/StoragePaths.kt`, `util/MediaStoreHelper.kt`, `util/SdCards.kt` |
| Notifications + service | `download/DownloadNotificationHelper.kt`, `download/DownloadService.kt` |
| Module map and sizes | `app/src/main/java/**` (counted per package) |
| Diagnostics | `utils/CrashLogger.kt` |
| Language choice | `util/AppLocale.kt`, `res/xml/locales_config.xml` |
| App update flow | `update/` (app updater + view model), `update/YtDlpUpdateNotifier.kt` |
| Settings and shipped defaults | `data/SettingsRepository.kt`, `download/DownloadOptions.kt` |
| Listing fast path | `download/extractor/LinkResolver.kt`, `MediaSearch.kt`, `newpipe/*` |
| Format model | `download/QualityRung.kt`, `MediaProbe.kt`, `MediaInfo.kt`, `FormatFilter.kt`, `GenericFormats.kt` |
| Advanced access knobs | `download/AdvancedSettings.kt`, `ImpersonateTargets.kt`, `PoTokenGenerator.kt`, `NetworkProxy.kt` |
| Request building | `download/DownloadViewModel.kt` (`buildRequest`, `apply*`), `FilenameTemplate.kt`, `MetadataArgs.kt` |
| Progress + stages | `download/ProgressText.kt`, `ProcessingStep.kt` |
| Failure taxonomy | `ui/screens/download/NoResultsDialog.kt` (`FailureKind`) |
| Backup | `data/BackupRepository.kt` |
| Text gate | `tools/strings/check.py`, `tools/README.md` |
| Release engineering | `app/build.gradle.kts`, `.github/workflows/release.yml` |
| CI | `.github/workflows/ci.yml`, `.github/workflows/README.md` |
| Docs pipeline | `tools/site/build_site.py`, `pages/` |
| Test practice | `app/src/test/**` (JVM tests, layout bounds, screenshot dumps) |


---

## 15. Terminal UI frameworks surveyed (2026-12-24)

I looked at what else renders terminal interfaces well, because the maintainer saw
Python TUI repos and asked what could be borrowed. Surveyed from each project's own
README and docs:

| Framework | Language | Notable | Verdict for herlink |
| --- | --- | --- | --- |
| Textual | Python | CSS-like styling, widget library, testing framework, optional browser mode | Rejected: adoption means a rewrite in Python. The widget-testing idea is worth stealing — herlink already render-tests its screens |
| Bubble Tea | Go | Elm architecture, batteries-included components | Rejected: same rewrite objection, Go ecosystem |
| OpenTUI | Zig core, TS/React/Solid bindings | Flexbox layout like Ink's, used in production by OpenCode | The only credible same-ecosystem alternative. Rejected for now: native per-platform binaries to ship and verify, and no measured pain — Ink passes the startup bench and the layout matrix today. Revisit only if a measured failure appears |

Rule I keep from this: no second UI language and no renderer migration without a
measured failure of the current one. Borrow ideas (component tests, theming tokens),
not rewrites.
