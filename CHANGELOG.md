# Changelog

All notable changes to herlink are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.5] - 2027-01-01

I made Windows portable installs update themselves, and made it easier to
see what herlink can do and what it just finished.

### Added

- On a portable Windows install, `/update` can now download the release zip,
  verify its SHA-256 digest, and swap the install in place, then relaunch.
  Scoop and winget installs keep updating through their own command instead.
- `?` opens a shortcuts screen from anywhere, grouped by place, so the keys
  are there when you need them without crowding the footer.
- When a download finishes while you are somewhere else, herlink rings once
  and leaves a notice in the footer. If you close the app before seeing it,
  the notice is there the next time you open it.
- Each release zip now carries a signed provenance attestation you can verify
  with `gh attestation verify`.

## [0.6.4] - 2026-12-26

I made updating something herlink does for you, and made playlists
download only the videos you actually came for.

### Added

- `/update` now asks `¿La actualizamos ahora?` and applies the update itself
  when the install method is known (git checkouts today), with the terminal
  output live, then relaunches on its own. It refuses while downloads are
  running, and when a step fails it stops there and leaves you the manual
  command instead of a half-applied tree.
- Playlists can be picked apart: «Elegir videos» in the format picker lists
  the entries so you mark only the ones to download, at the quality you then
  choose. Headless, `--playlist-items 1,3,5-7` speaks the same grammar.
- `herlink watch add <url> --mp3` remembers the format on the watch, so a
  music channel's `watch check --download` fetches mp3s on its own.

### Changed

- The welcome panel no longer offers a demo video: Enter starts, and you
  paste your own links as always.
- The about screen speaks in my real terms now — MI FILOSOFÍA, CÓMO FUNCIONA,
  TECNOLOGÍAS, AUTOR — with the same Braille signature.
- Download rows keep each title attached to its progress bar, short names
  included, instead of stranding the bar at the far edge.

### Fixed

- `herlink update --apply` runs its steps in the install's own directory
  now, not wherever you happened to stand.

## [0.6.3] - 2026-12-24

I made fragment downloads parallel and made doctor tell the truth about
impersonation.

### Added

- `--concurrent-fragments <n>` downloads HLS/DASH fragments in parallel
  instead of strictly one at a time.

### Fixed

- `herlink doctor` no longer counts impersonation targets the binary itself
  marks unavailable as available.
- The Scoop manifest now walks in step with releases, so installs verify
  against the published zip instead of failing on a stale hash.

## [0.6.2] - 2026-12-24

I fixed the updater where it actually runs — Termux first — and made finished
downloads openable without leaving the terminal.

### Added

- `o` opens the highlighted file with your system player on the downloads screen;
  on the done screen it opens the newest download, or the folder when a run
  produced several files in one place. Set `player` in the config (for example
  `mpv --fs`) to open with your own command instead.

### Fixed

- Installer detection now recognizes a Termux `git clone` + `npm link` install
  through both of its symlinks, so `herlink update` offers the git steps instead
  of reporting the method as not recognized.
- The update screen no longer suggests `npm i -g herlink@...` while herlink is
  not published on npm; unrecognized installs get manual instructions.
- The update check now runs at most once an hour instead of once a day, and a
  failed check retries on the next open instead of being cached for a day, so a
  release that drops this morning shows up today.
- `herlink doctor` now also reports whether aria2c, the optional external
  downloader, is reachable.
- Scoop installs verify against the published zip again; the manifest carried
  the previous release's hash after the version bump.

## [0.6.1] - 2026-12-23

I fixed the updater on Termux and made finished downloads openable without leaving
the app.

### Added

- `o` opens the highlighted file with your system player on the downloads screen;
  on the done screen it opens the newest download, or the folder when a run
  produced several files in one place.

### Fixed

- Installer detection now recognizes a Termux `git clone` + `npm link` install
  through both of its symlinks, so `herlink update` offers the git steps instead
  of reporting the method as not recognized.
- The update screen no longer suggests `npm i -g herlink@...` while herlink is
  not published on npm — that command only returned 404. Unrecognized installs
  get manual instructions until an npm release exists.
- The update check now runs at most once an hour instead of once a day, and a
  failed check retries on the next open instead of being cached for a day, so a
  release that drops this morning shows up today.

## [0.6.0] - 2026-12-21

I spent this cycle on the long tail: runs that finish unattended, screens that stay
readable on a phone, and being installable on Windows without a git checkout.

### Added

- `herlink watch add <channel-or-playlist-url>` watches a source for new uploads:
  `watch check` reports what is new, `watch check --download` fetches it, and a video
  counts as seen only once its download finished — failures stay pending for the next
  check.
- `herlink retry --all` replays every saved failure with no terminal attached, one
  result line per item and a non-zero exit when anything failed, so cron can finish
  the job a broken night started.
- `--impersonate <client>` impersonates a browser's TLS fingerprint (the bare flag
  impersonates any available target); `herlink doctor` lists whether this yt-dlp
  build can.
- `--rate-limit <speed>` caps the download speed (`50K`, `2M`, or bytes/s) for both
  the native downloader and aria2c.
- `--title` and `--author` set the embedded metadata title and artist.
- `herlink completions bash|zsh|fish` prints shell completions generated from the
  parser's own flag inventory, so they never go stale.
- On Windows, Scoop: `scoop bucket add herlink https://github.com/WilberHernan/Herlink`
  then `scoop install herlink/herlink`. Every release also carries a portable zip
  (`herlink-<version>-windows-x64.zip`) for manual installs.
- The done screen's file list scrolls (arrow keys, page keys, Home/End, mouse wheel)
  with a `1–5 of 12` range line instead of hiding the tail behind `+N more`.

### Changed

- With `--aria2c`, the progress bar is live on Linux and Termux (aria2c's own readout,
  about once a second); on Windows the ticks arrive at the end. Several switches now
  reach single downloads as they already did playlists: `--aria2c`, `--embed-thumbnail`,
  `--embed-subs`, `--sponsorblock-mark` and `--template`.
- On narrow terminals the footer keeps its exit and back hints instead of dropping
  them first, the format picker stacks instead of crushing its title column, and every
  screen shares one left alignment. `/update` wraps instead of truncating mid-word.

### Fixed

- `herlink doctor` no longer crashes when run from the installed build.
- A 403 on the very first attempt no longer takes the app down with it when the
  audio-only fallback kicks in.
- When no deno is around, herlink lends yt-dlp its own Node runtime, so YouTube
  extraction stops silently degrading.

## [0.5.1] - 2026-12-16

I fixed how herlink recognises how it was installed, so the update command it gives you is
one that works.

### Fixed

- `herlink update` and the `/update` screen now recognise the documented `git clone` +
  `npm link` install from any directory, instead of reporting the install method as unknown.
  An install herlink cannot recognise is told to update by hand from the repository, never
  handed an npm command it cannot run.
- On Windows, the git checkout update steps are listed one per line (PowerShell 5.1 has no
  `&&`), and `herlink update --apply` runs the steps through `cmd.exe` so npm's `.cmd` shim
  actually starts.

## [0.5.0] - 2026-12-16

I added an in-app update check so herlink tells you when a newer release exists and how to
move to it without leaving the terminal.

### Added

- A background check of GitHub Releases adds a yellow dot next to the product name and one
  short notice on the home screen when a newer normal release (`vX.Y.Z`) exists. It reads a
  day-long cache, skips when `--no-update`, `wifiOnly` or offline applies, and never installs
  anything on its own.
- `/update` opens a screen that checks GitHub again, bypassing the day-old cache, and shows
  the running version, the detected install method, the exact command for it, and a link to
  the release notes. `r` re-checks, `o` opens the notes, and `esc` goes back.
- `herlink update` prints the same install-aware command from the shell, and `--apply` runs
  those steps for a recognised git checkout or global npm install without using a shell.
  Restart herlink afterwards.

## [0.4.0] - 2026-12-12

### Added

- First run / what's new: a one-time welcome panel (per app version) with a demo download action; dismissal is stored as `seenVersion` in config.
- Search inside the app (`^g`) and from the command line (`herlink search <query> [--limit <n>]`),
  with live results that go through the same format picker as a pasted link.
- `--download-sections <spec>` keeps one or more time ranges or chapters, repeatable per download.
- `--precise-cut` makes those cuts land on exact frames instead of the nearest keyframe, at the
  cost of re-encoding the selected parts.
- `--user-agent <ua>` pins the User-Agent sent with a cookie jar, so cookies keep the identity they
  were exported with.
- A task-oriented guide, a FAQ and a configuration reference, linked from the README.
- `npm run docs:check` validates local Markdown links and heading anchors, and runs as part of
  `npm run verify`.
- `npm run layout:check` checks the footer and horizontal overflow in real tmux panes at
  40×24, 60×24, 84×30 and 84×44. Its pure assertions run in `npm run verify`.
- `herlink backup export <file>` and `herlink backup restore <file> [--apply]` move the config,
  recent history, failed history and queue in one schema-versioned JSON. Restore previews without
  writing by default, and cookies, credential-shaped arguments and the Cobalt token are never
  exported.
- `herlink doctor` reports local diagnostics (versions, paths, writable checks, recent redacted errors).
- A capped/rotated local diagnostic log (`~/.local/state/herlink/herlink.log`, 1 MiB × 3) with redacted entries.
- Measurable performance budgets (`npm run bench:startup -- --assert`) for startup, first-frame memory, and a hot-path regression check, enforced in CI.
- Arch Linux (pacman) install guidance in the README, guide, and FAQ.

### Changed

- Windows is supported (best-effort) alongside Linux/Termux: Windows-aware paths/command resolution (`.exe`/`PATHEXT`), default download/archive locations, and CI coverage on Ubuntu and Windows (Node 22/24/26).
- Downloads check free space and a writable destination before starting, refuse FAT-unsafe filename
  templates, and report resolved absolute paths without touching relative ones.
- A cookie jar and its User-Agent now travel together through probing, caching and downloading, so
  the two calls can no longer disagree about the identity in use.
- The README now lists the `wifiOnly` setting and the durable failure history alongside the other
  configuration paths, and points to the full configuration reference.

### Fixed

- Dangerous yt-dlp passthrough hooks/files are blocked, credential-bearing persisted args are redacted, and local state/config files are written with owner-only permissions where supported.
- Remaining Windows path/command/help gaps (default download wording, `yt-dlp.exe`/`PATHEXT` resolution, platform-aware fallback paths).

## [0.3.1] - 2026-11-12

### Added

- A durable download queue: a run survives a restart, with paused, held and pending items intact.
- Failed-download history with `herlink retry` and an `r` shortcut on the done screen, replaying the
  original format and options.
- An about screen (`/acerca`) and a single source for every interface string in Spanish and English.
- Deleting one download at a time from the files screen, and an explicit message when ffmpeg is
  missing instead of a silent fallback.

### Changed

- Queue and history files are written atomically and quarantined when corrupt, so a bad write cannot
  take the backlog with it.
- The footer only advertises shortcuts that do something, and a screen's position in the frame is
  decided in one place.

### Fixed

- A cancelled run can no longer poison the next one, and a second retry no longer crashes the app.
- Symlink rows are refused instead of unlinking the file they point at.
- Resolutions stay visible when ffmpeg is missing instead of being hidden.
