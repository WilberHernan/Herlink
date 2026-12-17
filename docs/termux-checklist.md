# Termux verification checklist

Termux cannot run in CI: it is Android with its own package manager, shared-storage rules and
bionic libc. This checklist is the repeatable manual check to run on a device after a release
that touches Termux paths or before announcing support. Run it top to bottom; each item names
what to do and what a pass looks like.

## 0. Prerequisites

```sh
pkg update && pkg upgrade
pkg install nodejs git python-yt-dlp ffmpeg
# optional, only for clipboard integration
pkg install termux-api
```

- [ ] `node --version` prints 22 or newer.
- [ ] `yt-dlp --version` works (the Termux `python-yt-dlp` package).
- [ ] `ffmpeg -version` works (a linking error here means a half-upgraded package; `pkg upgrade` fixes it).

## 1. Build and install

```sh
git clone https://github.com/WilberHernan/Herlink.git
cd Herlink
npm install
npm run build
npm link
herlink --version
```

- [ ] `herlink --version` prints the version being checked.
- [ ] `npm run typecheck` is clean.

## 2. Shared storage

```sh
termux-setup-storage   # grant the Android permission prompt once
ls ~/storage/shared
```

- [ ] Launch `herlink` and check the hint/notice: with storage granted, the default output is
  `~/storage/shared/Download/Downlink` (visible in the Android file manager as
  `Downloads/Downlink`).
- [ ] Download one small video; the done screen prints the path and the file is visible from
  the Android file manager.
- [ ] Without `termux-setup-storage`, Herlink falls back to `~/Downloads` and prints the hint
  naming `termux-setup-storage`; it does not crash.

## 3. Doctor

```sh
herlink doctor
```

- [ ] `Plataforma` includes `(termux)`.
- [ ] `yt-dlp` reports the PATH binary (`python-yt-dlp`); Herlink does not download its own
  glibc build on Termux.
- [ ] `ffmpeg` is found.
- [ ] `Config escribible` and `Estado escribible` both say `sí`.
- [ ] If `yt-dlp` or `ffmpeg` is missing, the message names the exact `pkg install ...` command.

## 4. Update detection and `--apply`

- [ ] `herlink update` detects the install method as a git checkout and prints the update
  command (or "up to date" when the checkout is current).
- [ ] With a real release available, `herlink update --apply` runs the printed steps and the
  following `herlink --version` reports the new version. Do not run `--apply` just to test on
  an arbitrary working tree.

## 5. Wake lock

- [ ] During a multi-item or long download, Android shows the Termux wake-lock notification.
- [ ] When the run finishes or is cancelled, the wake lock is released.
- [ ] With `termux-wake-lock` unavailable, downloads still run (no crash; at most a hint).

## 6. Clipboard

- [ ] With `termux-api` and the Termux:API app installed: copy a video URL, launch `herlink`,
  and <kbd>Tab</kbd> offers the clipboard link.
- [ ] Without `termux-api`: Herlink prints the `pkg install termux-api` hint and never hangs
  waiting for the clipboard.

## 7. Queue and interruption

- [ ] Start a multi-item download and press <kbd>Ctrl</kbd>+<kbd>c</kbd>: it asks once before
  quitting.
- [ ] Confirm the queue survives a restart (`~/.config/herlink/queue.json`) and resumes.
- [ ] Start a multi-item run and background it (<kbd>Enter</kbd> on the run screen); it keeps
  going while browsing.

## 8. Formats and merge

- [ ] Pick a format that needs video+audio merging; the result is one finished file with no
  loose sidecar.
- [ ] `herlink --mp3 <url>` produces an audio file (requires `ffmpeg`).

## Report

If an item fails, attach `herlink doctor`, the Termux version (`termux-info` or the terminal
banner), the yt-dlp version and the reproducing command.
