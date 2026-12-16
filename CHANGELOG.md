# Changelog

All notable changes to herlink are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
