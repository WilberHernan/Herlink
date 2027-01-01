# Herlink

A terminal downloader for yt-dlp — paste a link, pick a format, get the file.

[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-blue?style=flat-square)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)
[![Status: beta](https://img.shields.io/badge/status-beta-orange?style=flat-square)](#project-status)
[![CI](https://github.com/WilberHernan/Herlink/actions/workflows/ci.yml/badge.svg)](https://github.com/WilberHernan/Herlink/actions/workflows/ci.yml)
[![Tests: passing](https://img.shields.io/badge/tests-passing-brightgreen?style=flat-square)](#development)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Termux%20%7C%20Windows-lightgrey?style=flat-square)](#installation)

<img src="img/Screenshot_20260816_164457_Termux.jpg" alt="Herlink download screen" style="border-radius: 4px; border: 1px solid #e0e0e0; padding: 4px; max-width: 100%; height: auto; display: block; margin: 0 auto;">

Herlink is a TUI front-end for [yt-dlp](https://github.com/yt-dlp/yt-dlp), built for people who
already live in a terminal — and especially for Termux on Android, where there is no desktop
downloader worth installing and no Python in sight.

It adds the four things yt-dlp does not do for you: it manages the yt-dlp binary, it runs a
parallel queue that survives a restart, it rides out flaky networks, and it tells you what
actually went wrong.

---

## Contents

- [Project status](#project-status)
- [Project guide](docs/PROJECT.md)
- [Guide](docs/guide.md)
- [FAQ](docs/faq.md)
- [Configuration reference](docs/configuration.md)
- [Release guide](docs/releasing.md)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Flags](#flags)
- [What it does well](#what-it-does-well)
- [Limitations](#limitations)
- [Configuration](#configuration)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

---

## Project status

**Herlink is in beta.** The core is stable and covered by a behaviour suite; the newer surfaces
are labelled below so you know what you are testing.

| Area | State | Notes |
| --- | --- | --- |
| Parallel queue, resume, retries | **Solid** | The oldest code in the repo, most tested |
| Self-managed yt-dlp binary | **Solid** | Downloaded, updated and verified on startup |
| Playlist handling (both strategies) | **Solid** | See [playlists](#playlists) |
| Cookies / bot-check handling | **Solid** | Messages verified against yt-dlp's real output |
| Termux on Android | **Solid** | A first-class target, not an afterthought |
| Windows | **Supported (best-effort)** | Core paths/commands are covered; verified by CI, but still newer than Linux/Termux |
| SponsorBlock | **Beta** | Validated at parse time against yt-dlp's own category list |
| Embed switches | **Beta** | Recently split into independent flags |
| Filename templates | **Beta** | Ships with the default that worked before |
| `--arg` / templates | **Beta** | Power tool, with a deliberate blocklist |
| `aria2c` external downloader | **Experimental** | Works; progress comes from aria2c's own readout (~1 update/s) |

CI runs on every pull request and on every push to `main`: the full suite, the typechecker,
the build and the Markdown link check, on Node 22, 24 and 26. `npm run verify` runs the same gates
locally. The project is developed on `main` in small, tested commits (build + tests green before push).

New to the codebase? [docs/PROJECT.md](docs/PROJECT.md) is the map: architecture, state
ownership, current phase and the next subphase.

---

## Quick start

### 1. Install dependencies

Install these first. Herlink can manage `yt-dlp` on Linux, but it does **not** install `ffmpeg`.

| Dependency | Needed | Why |
| --- | --- | --- |
| Node.js 22+ | Yes | Runs Herlink (CI checks 22, 24, 26) |
| git | Yes | Clones the source |
| yt-dlp | Yes | Extracts and downloads media |
| ffmpeg | Recommended (required for most video) | Merges separate video+audio, writes MP3, embeds cover/subtitles, enables section cuts |
| aria2 | Optional | Only for `--aria2c` |

**Linux (Debian/Ubuntu):**

```sh
sudo apt update
sudo apt install -y ffmpeg nodejs npm git
```

**Linux (Arch):**

```sh
sudo pacman -S --needed nodejs npm ffmpeg git
# optional: yt-dlp is in the official repos (Herlink can also manage it)
# sudo pacman -S --needed yt-dlp
```

**Windows (PowerShell, winget):**

```powershell
winget install OpenJS.NodeJS.LTS Gyan.FFmpeg Git.Git
# yt-dlp: install manually (recommended by yt-dlp) or via winget/scoop/choco
winget install yt-dlp.yt-dlp
```

> On Windows, install `yt-dlp` and `ffmpeg` so they are available on `PATH` (or place `yt-dlp.exe`/`ffmpeg.exe` in a PATH folder). Herlink can also manage its own yt-dlp binary.

**Termux (Android):**

```sh
pkg install nodejs git python-yt-dlp ffmpeg
```

> Important: many sites serve video and audio as separate streams. Without `ffmpeg`, a download can end up as **separate audio/video files** (or fail at the merge step). Install `ffmpeg` before the first download.
>
> After installing, follow the [Termux verification checklist](docs/termux-checklist.md) to check storage, doctor, update, wake lock and clipboard on device.

### 2. Install Herlink

```sh
git clone https://github.com/WilberHernan/Herlink.git
cd Herlink
npm install
npm run build
npm link
```

`npm link` makes the `herlink` command available globally and must run after `npm run build` (it points to `dist/cli.js`).

**Windows (Scoop):**

```powershell
scoop bucket add herlink https://github.com/WilberHernan/Herlink
scoop install herlink/herlink
```

Scoop installs the same portable zip the releases carry; Node >= 22 still has to be on
`PATH` (step 1 above installs it).

### 3. Check and run

```sh
herlink --version
herlink doctor      # confirms yt-dlp/ffmpeg/paths
herlink             # opens the TUI
```

Paste a link, press Enter, pick a format. Files land in `~/Downloads` (Linux/Windows) or `~/storage/shared/Download/Downlink` (Termux). Press Ctrl+C to quit.

### How Herlink handles yt-dlp and ffmpeg

- **Linux/Windows:** if no `yt-dlp` is on PATH, Herlink downloads the official standalone binary, verifies its checksum, and keeps it under `~/.herlink/bin/yt-dlp` (or `%USERPROFILE%\.herlink\bin\yt-dlp.exe` on Windows). On Arch you can also install it with `sudo pacman -S --needed yt-dlp`.
- **Termux:** the Linux standalone build does not run on Android (glibc vs bionic), so Herlink uses the Termux package (`python-yt-dlp`). This is the only place Python is involved.
- **ffmpeg:** separate on both platforms. Required for merging A/V streams, MP3 extraction, embedded art/subtitles, and precise cuts. Herlink warns when it is missing, but it cannot merge without it. On Termux, if `ffmpeg -version` shows a linking error, run `pkg upgrade`.

---

## Usage

Run it and paste a link:

```sh
herlink
```

<p align="center"><sub>paste a URL → <kbd>↵</kbd> → pick a format → done</sub></p>

The main loop:

1. Herlink checks for a single URL in your clipboard and offers to paste it with <kbd>Tab</kbd>.
2. Press <kbd>↵</kbd>. It probes the link and opens a format picker.
3. <kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>j</kbd>/<kbd>k</kbd> to move, <kbd>1</kbd>–<kbd>9</kbd> to
   jump within the visible list, <kbd>↵</kbd> to confirm, <kbd>Esc</kbd> to cancel that one item.
4. Downloads run in parallel. <kbd>Esc</kbd> cancels the whole run,
   <kbd>↵</kbd> sends it to the background and goes back home — the jobs keep
   running, and they live in <kbd>/fondo</kbd> (or <kbd>^f</kbd> from home) and
   nowhere else: a run you sent away never paints a row over the next one you
   watch. With jobs in flight, <kbd>^c</kbd> asks once before quitting.
5. Type <kbd>/</kbd> to open the command palette: <kbd>/historial</kbd>,
   <kbd>/descargas</kbd>, <kbd>/fondo</kbd>, <kbd>/tema</kbd>, <kbd>/idioma</kbd>
   and <kbd>/acerca</kbd>. <kbd>/fondo</kbd> is the background module: what is
   still moving, the ✓ or ✗ when it ends, and the reason when it failed.
   <kbd>/tema</kbd> and <kbd>/idioma</kbd> open a list of their options in the same
   spot — arrows to move, <kbd>↵</kbd> to pick, <kbd>Esc</kbd> to go back to the
   commands.
6. In `/descargas`, <kbd>d</kbd> arms the highlighted file and <kbd>↵</kbd> deletes it
   (one file at a time — there is no delete-all); <kbd>Esc</kbd> backs out of the confirm.
   <kbd>o</kbd> opens the highlighted file with your system player — on that screen, and
   on the done screen, where a multi-file run opens its folder and a single download
   opens the file itself.
7. `/acerca` is the about screen: why herlink exists, what it is built with, which
   sites it names and where the repo lives. It scrolls with <kbd>↑</kbd>/<kbd>↓</kbd>,
   <kbd>j</kbd>/<kbd>k</kbd> or <kbd>PgUp</kbd>/<kbd>PgDn</kbd>, and <kbd>o</kbd> opens the
   repository in your browser.

#### Searching

You do not need to know a URL. On the normal input screen press <kbd>Ctrl</kbd>+<kbd>g</kbd>:
the same field turns into a search bar — nothing else about the interface changes. Type at
least two characters and results appear live underneath it (title, channel, duration), at
most five at a time. Move with <kbd>↑</kbd>/<kbd>↓</kbd>, press <kbd>↵</kbd> on the one you want
and it follows the exact same probe → format picker → queue path as a pasted link — a search
never downloads anything by itself. <kbd>Esc</kbd> leaves search mode and restores the URL
input. Each keystroke cancels the previous query, so only the newest answer can show up.

The command line opens the same inline search with the query already filled in:

```sh
herlink search "cats playing piano"
herlink search "cats playing piano" --limit 5
```

`--limit` accepts 1..50 and defaults to 10. Search needs network access and does not install
any dependency on its own.

In scriptable mode (`--best` / `--mp3`), `search` sends every result straight to the downloader
with no picker.

#### Reading the size column

**A size appears in the picker only when it is exact.** A format with no size
still shows its resolution, codec and container, which is everything needed to
choose — pick on those, not on weight, and treat a missing size as no
information rather than as a zero.

The rule exists because yt-dlp's estimates are not merely rough. For HLS
renditions it derives them from the manifest's `BANDWIDTH` value, which the HLS
spec (RFC 8216 §4.3.4.2) defines as the *peak* segment bit rate rather than the
average, and on a quiet video — a lecture, a screencast, anything that holds one
static frame — the average runs far below that peak. Measured on a 12-minute
lecture (`youtu.be/nUiWXGA8pAI`), a 144p format advertised 61.6 MB and delivered
7.9 MB, a 7.8x overstatement. Herlink used to print that number behind an `≈`;
it stopped, because a column of mostly-wrong numbers gets ranked by the eye
longer than it is read.

So a plain number next to a row always means a real `Content-Length` behind it.
This is an upstream reporting limitation rather than a herlink calculation — see
the `UPSTREAM LIMITATION` note in `src/lib/ytdlp.ts` for the measurements and the
exact line in yt-dlp responsible. Herlink does not paper over it with a fudge
factor, and it does not hide the rows it cannot size.

### Scriptable mode

No UI, no picker, machine-readable output on stdout — for scripts and cron:

```sh
herlink --best "https://youtu.be/dQw4w9WgXcQ"    # best available
herlink --mp3  "https://youtu.be/dQw4w9WgXcQ"    # audio only
herlink --best --file urls.txt                   # one URL per line
```

Filepaths go to stdout, errors to stderr, exit code is `1` if anything failed or was cancelled.

### Retrying a failure

A download that ends in an error is recorded, not lost. The record keeps the URL, the title,
the reason and the format you picked, and it survives a restart:

```sh
herlink retry
```

`retry` opens the queue with every failed link loaded; a link that is already waiting in the
queue is not queued twice. A success removes the record. A cancellation is not a failure and
is never recorded — `Esc` on a run is not a retry candidate.

After a run that left failures, the done screen offers `r` to retry the same history without
leaving the TUI.

The history lives in the Herlink config directory (`~/.config/herlink/failed.json` on Linux/Termux, `%APPDATA%\herlink\failed.json` on Windows), one row per link, capped at 100 rows.
Credentials are stripped before the record touches the disk: cookie headers, bearer tokens and
query parameters that look like secrets keep their name and lose their value. A corrupt file is
moved aside and reported, like a corrupt queue.

`retry` needs an interactive terminal: a failure recorded before a format was chosen has no
format to replay, so the queue's picker asks. It refuses extra URLs and `--scriptable`.

For cron and scripts there is `herlink retry --all`: it replays every saved failure through
the same queue with no terminal at all. A failure saved with a format replays that format; one
saved before a choice gets a fresh probe and the best format. It prints one line per item
(`✓ url → path` on stdout, `✗ url — reason` on stderr), clears the successes from the history,
re-records the failures with their attempt count grown by one, and exits non-zero when any
item fails. An empty history prints "No failed downloads to retry" and exits 0.

### Shell completions

```sh
herlink completions bash >> ~/.bashrc   # or: source <(herlink completions bash)
herlink completions zsh  >> ~/.zshrc
herlink completions fish >  ~/.config/fish/completions/herlink.fish
```

Every flag and subcommand completes. The script is generated from the same flag
inventory the parser accepts, so it never goes stale between releases.

### Subscriptions

`herlink watch` keeps a channel or playlist under watch:

```sh
herlink watch add https://www.youtube.com/@channel
herlink watch check             # what is new since last time
herlink watch check --download  # and download it (best quality)
herlink watch list
herlink watch remove <url>
```

Adding seeds the current list as already seen, so the first check only reports what
arrives later. A check that only reports marks nothing seen; downloads mark each video
seen only when it finishes, so a failure is news again on the next check. For a schedule,
point cron at `herlink watch check --download`. There is no built-in scheduler and no
per-channel format choice yet.

### Playlists

Herlink picks one of two strategies automatically:

| Playlist size | Strategy | Why |
| --- | --- | --- |
| Known count ≤ 500 | One yt-dlp run **per entry** | A single removed video cannot stop the rest |
| Count unknown, or > 500 | **One whole-playlist run** | Opening 500+ subprocesses is worse than losing a picker |

Unavailable entries are skipped and reported individually. Herlink deliberately passes
`--no-abort-on-error` and **not** `-i/--ignore-errors`: the latter makes yt-dlp swallow
post-processing failures, so a failed ffmpeg merge would be announced as a successful download.

---

## Flags

Only flags that exist. Nothing here is aspirational.

### Core

| Flag | Description |
| --- | --- |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show version |
| `--best` | Best available, no picker (scriptable) |
| `--mp3` | Audio only, no picker (scriptable) |
| `-o <dir>` | Destination directory. Default: `~/Downloads` (Linux/Windows) or `~/storage/shared/Download/Downlink` (Termux) |
| `--file <path>` | Read URLs from a file, one per line |
| `--theme <warm\|light\|dark>` | Start with a given theme for one run. `warm` is the muted black default |
| `--lang <es\|en>` | Interface language. Overrides the saved setting (default: `es`) |

Before a run, herlink writes a small probe file to the destination to confirm it is really
writable — a permission bit alone can lie — and checks available space with `statfs`. If the
default folder is unusable, it tries `~/Downloads` and then a local Herlink cache folder (`~/.cache/herlink/downloads` on Linux/Termux, `%LOCALAPPDATA%\herlink\downloads` on Windows) and
says where the files went on the warning line. An explicit `-o` never falls back: herlink
reports the problem instead. Finished downloads report their canonical path, with symlinks
resolved.

### Authentication

| Flag | Description |
| --- | --- |
| `--cookies <path>` | Netscape-format `cookies.txt`. Must exist, checked at parse |
| `--cookies-from-browser <browser[:profile]>` | e.g. `firefox`, `chrome`, `firefox:Work` |
| `--user-agent <ua>` | Send this User-Agent with the cookies; overrides the saved one |

A cookie jar and the User-Agent it was exported with are one identity: a jar from Chrome only
authenticates when Chrome's User-Agent goes with it. Herlink carries the jar and the agent in a
single access object through both the probe and the download, so the two calls cannot diverge.
Set a default in the config file (`~/.config/herlink/config.json` on Linux/Termux, `%APPDATA%\herlink\config.json` on Windows):

```json
{ "userAgent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 …" }
```

The flag wins over the file, and the file is only read when the flag is absent. Cookies and the
User-Agent are never written to disk by herlink; only the value above is saved.

When YouTube answers with *"Sign in to confirm you're not a bot"*, herlink replaces the raw
yt-dlp wall of text with a specific instruction. It suggests Firefox first: since Chrome 127 on
Windows, cookie encryption is bound to Chrome's app identity, so another application cannot
decrypt a copied jar. If you already passed cookies, the message changes and tells you
to switch browser or re-export instead — "pass cookies" would be useless advice. It also offers
`--arg --extractor-args=youtube:player_client=web_safari`, since cookies alone frequently do not
clear the check.

### SponsorBlock

| Flag | Description |
| --- | --- |
| `--sponsorblock-remove [cats]` | Cut segments. Default: `all,-filler` |
| `--sponsorblock-mark [cats]` | Write them as chapters. Default: `all` |

Categories: `sponsor`, `intro`, `outro`, `selfpromo`, `preview`, `filler`, `interaction`,
`music_offtopic`, `hook`, plus `poi_highlight` and `chapter`, which are **mark-only** —
they are not cuttable segments.

Comma-separated, with `-` to exclude, `all` and `default` accepted. Unknown categories are a
parse error listing the valid ones, rather than a yt-dlp failure ten seconds into a download.
YouTube only, and needs ffmpeg; without it the flags are dropped with a message saying so.

### Embedding

| Flag | Default | Description |
| --- | --- | --- |
| `--embed-metadata` / `--no-embed-metadata` | on | Title, artist, chapters — inside the file, for video and audio |
| `--title <text>` | — | Override the title: used for the filename and the embedded title |
| `--author <text>` | — | Override the embedded author tag (not the filename; needs ffmpeg and `--embed-metadata`) |
| `--embed-thumbnail` / `--no-embed-thumbnail` | follows metadata | Cover art **inside** the file, never a loose `.jpg` |
| `--embed-subs` / `--no-embed-subs` | follows `--subs` | Subtitles inside the file |
| `--subs [langs]` | off | Download subtitles. Empty value = all languages |

The three switches are independent. The defaults resolve to what herlink always did, so
adding no flags changes nothing.

**The cover never lands beside your file.** yt-dlp's own `EmbedThumbnailPP` has a dedicated mp3
branch that writes an ID3v2 APIC frame, and mp4 gets a cover atom. herlink passes
`--embed-thumbnail` and the explicit `--no-write-thumbnail`: yt-dlp downloads a temporary copy,
embeds it, and deletes it. The explicit switch matters because a user yt-dlp config could
otherwise re-enable the loose `.jpg`.

**Subtitles land inside the video, not beside it.** When video subtitles are embedded, herlink
passes `--compat-options no-keep-subs`. yt-dlp writes the sidecar, embeds it, and deletes the
`.vtt`, so the finished download is still one file. Without that switch, `--write-subs` plus
`--embed-subs` leaves the subtitle beside the video.

**No intermediate audio or video.** `--no-keep-video` is explicit too: when yt-dlp has to merge
streams or extract MP3, it deletes the intermediate instead of leaving an `.m4a`, `.webm` or
`.f137.mp4` next to the result.

**Subtitles have no home in an MP3.** yt-dlp documents `--embed-subs` as "only for mp4, webm and
mkv videos", so an audio download writes them as separate files and tells you so. They are
written, not silently dropped. That is the one intentional sidecar, and the message says why.

### Output naming

| Flag | Description |
| --- | --- |
| `--filename-template <pattern>` | Filename pattern, no extension |
| `--show-config` | Print the filename template in effect, then exit |

The default is `%(title).60s [%(height)sp]`. The height tag is not decoration: without it,
fetching the same video at two resolutions collides and yt-dlp refuses the second one.

You own the pattern; herlink keeps the directory and the extension. That is why `-o` is on the
`--arg` blocklist, and a pattern cannot re-point your downloads either. A template is a *name*,
not a path — separators, `..`, drive letters and control characters are rejected. A pattern that
is valid but will not do what you meant (no `%(height)`, an `%ext` you must not write, no field
at all) gets a warning, not an error.

Templates are checked against FAT/exFAT rules too: `< > : " | ? *`, reserved device names
(`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) and trailing dots are refused so a download
also works on a memory card. Format specs inside `%(…)` are allowed — `%(duration>%H:%M:%S)s`
is a valid pattern.

Set a default in the config file (`~/.config/herlink/config.json` on Linux/Termux, `%APPDATA%\herlink\config.json` on Windows):

```json
{ "filenameTemplate": "%(uploader)s - %(title).80s [%(height)sp]" }
```

The flag always wins over the file, and the file is only read when the flag is absent.

### Interface language

The interface ships in Spanish (the default) and English. `/idioma` (`/language` in English)
opens both options in the palette, each written in its own language — `Español` and
`English` — so the choice stays readable whichever one you are lost in. The choice is saved
to `config.json`:

```json
{ "language": "en" }
```

`--lang <es|en>` overrides it for a single run. The saved value is not refreshed from `LANG`
or `LC_ALL`: herlink keeps starting in the language you chose, even when the terminal locale
says otherwise.

Switching in the palette permanently changes the interface, so a typo in `--lang` never
saves anything — it fails at parse time and names the two accepted values.

### Passing extra yt-dlp arguments

| Flag | Description |
| --- | --- |
| `--arg <option>` | One raw yt-dlp argument, repeatable |
| `--template <name>` | Apply a named argument list from `templates.json` |
| `--list-templates` | Print the available templates and exit |

`--arg` takes exactly one argument element, and it must start with a dash — a bare token after
the URL would be read by yt-dlp as a *second URL*. For an option that needs its own value, use
the `=` form, which yt-dlp's parser supports natively:

```sh
herlink "https://youtu.be/ID" --arg --user-agent="Mozilla/5.0"
```

Templates are JSON arrays in `~/.config/herlink/templates.json` (Linux/Termux) or `%APPDATA%\herlink\templates.json` (Windows), so values with spaces or
quotes survive exactly as written:

```json
{
  "solo-audio": ["-f", "bestaudio", "--extract-audio"],
  "web-safari": ["--extractor-args=youtube:player_client=web_safari"]
}
```

Templates apply first, `--arg` after, so an explicit `--arg` overrides the template. Herlink's
own flags are always emitted before both, and a blocklist rejects the options that would
silently undo the resume, retry, playlist or progress behaviour this tool depends on — including
`-o`, `--paths`, `--output-template`, `--config-location`, `-i` and `--downloader`. Your intent
(`--retries`, `--cookies`, `--download-archive`, …) stays allowed.

### Engine

At startup Herlink prefers the yt-dlp on `PATH` and only downloads its own copy when there is none. On Termux it never downloads the
standalone build — that build is glibc and cannot run against Android's bionic libc, so install
it with `pkg install python-yt-dlp`.

| Command | Description |
| --- | --- |
| `herlink doctor` | Local diagnostics (versions, paths, writable checks, recent redacted errors) |
| `herlink engine status` | Active binary, own copy, channel and rejected tags |
| `herlink engine update` | Fetch, verify and install the latest release for the saved channel |
| `herlink engine update --channel nightly` | Use the nightly channel |
| `herlink engine update --channel master` | Use the master channel |

Channels map to the upstream repositories: `stable` → `yt-dlp/yt-dlp`, `nightly` →
`yt-dlp/yt-dlp-nightly-builds`, `master` → `yt-dlp/yt-dlp-master-builds`.

Every release is staged beside the target and checked before it is published: the download
size, the SHA-256 from the release's `SHA2-256SUMS`, the entry CRC when the asset is a zip
(armv7l), and finally `yt-dlp --version` must equal the release tag. Only then is the staged
file renamed over the old copy under `~/.herlink/engine.lock` (`%USERPROFILE%\.herlink\engine.lock` on Windows). A tag that fails the health
check is written to `~/.herlink/engine.json` (`%USERPROFILE%\.herlink\engine.json` on Windows) and skipped on later runs. A failed download
never touches the binary already in use.

Startup uses the same path: it resolves `PATH` first, then the verified own copy, then a
release. `--no-update` disables that check for the current run.

### App updates

Herlink checks GitHub Releases for its own newer version without blocking startup. The result
is cached for a day in `~/.local/state/herlink/update-check.json`
(`%LOCALAPPDATA%\herlink\state\update-check.json` on Windows), and the check is skipped when
`--no-update` is set, when the connection is offline, or when `wifiOnly` is active and the
link is cellular. A newer normal release (`vX.Y.Z`, never a prerelease) adds a yellow dot
next to the product name and one short notice on the home screen. Nothing is installed
automatically.

The check is unauthenticated, so the repository must be publicly visible for GitHub to answer
`releases/latest`. A private repository (or a fork that was made private) gets a 404, which
herlink treats as "no public release" rather than an error: the notice stays silent and
`herlink update` reports the running copy as current. Herlink's own repository is public, so the
notice works out of the box.

`/update` in the palette opens a screen that checks GitHub again (bypassing the day-old
cache), then shows the running version, the detected install method, and the next step.
`r` re-checks, `o` opens the notes when a release exists, and `esc` goes back. When this copy
can update itself, the screen offers to apply the update in place (`s`/`y`): herlink exits,
runs the update, and comes back on its own. It refuses while downloads are running.
`herlink update` from the shell shows the same plan for how this copy was installed:

| Install method | Command |
| --- | --- |
| git checkout | `git pull --ff-only && npm install && npm run build` |
| global npm | `npm i -g herlink@<version>` |
| portable (Windows zip) | downloads the release zip, verifies its SHA-256 digest, then swaps the install (Windows) |
| Scoop | `scoop update herlink` |
| winget | `winget upgrade --id WilberHernan.Herlink` |
| unrecognised | no command is guessed: herlink says to update by hand from the repository |

Herlink follows the running script's real path, so the documented `git clone` + `npm link`
install is recognised even when you run it from your home directory. A portable install is
recognised by its own manifest, built CLI and launcher; Scoop and winget installs keep the
same layout but update through their own manager. On Windows the git checkout steps are
listed one per line, because PowerShell 5.1 does not accept `&&`. `herlink update --apply`
runs the same steps in the foreground for a recognised install. On Linux, Termux and macOS it
spawns the commands directly with no shell; on Windows npm is a `.cmd` shim, so the fixed,
validated step tokens run through `cmd.exe`. A portable apply only runs when the release
published a verified zip asset. It never runs an unrecognised install. Restart herlink
afterwards.

### Downloader

| Flag | Description |
| --- | --- |
| `--aria2c` / `--no-aria2c` | Use aria2c for the transfer |
| `--rate-limit <speed>` | Cap the download speed (bytes/s, or `50K`, `2M`) |
| `--concurrent-fragments <n>` | Fragments downloaded in parallel (HLS/DASH) |
| `--impersonate <client>` | Impersonate a browser (`chrome`, `safari`, …; alone = any) |

Passing `--downloader aria2c` is all herlink does. yt-dlp's own `Aria2cFD` already builds a
tuned aria2c command line — 16 connections per server, 16 splits, 1M minimum split, no file
preallocation, clean logging — so duplicating those flags here would only let them drift from
the yt-dlp you actually run. Override anything through `--arg`.

On Linux and Termux I run aria2c under `stdbuf -oL` through a two-line shim, because
aria2c fully buffers its readout into a pipe and the ticks would otherwise arrive in one
burst at the end; with the shim the bar updates about once a second. On Windows there is
no stdbuf and the readout arrives buffered, all at the end.

**Read [the limitation](#limitations) before enabling it.**

### Cutting sections

| Flag | Description |
| --- | --- |
| `--download-sections <spec>` | Download only a section. Repeat it for several. |
| `--precise-cut` | Cut exactly at the requested time. Needs at least one `--download-sections`. |

A spec is either a chapter-name regex (`intro`, `.*`) or a time range prefixed with `*`
(`*1:10-2:20`, `*-30`, `*10-inf`, `*1:10-2:20,3:00-4:00`). Times accept plain seconds,
`MM:SS`, `HH:MM:SS`, unit suffixes (`1h30m`) and ISO-8601. Herlink checks the shape before the
download and lets yt-dlp parse the values, so a typo fails here instead of halfway through a
picker. A regex is left for yt-dlp to compile, since Python's syntax is not JavaScript's.

By default yt-dlp cuts on the nearest keyframe: fast, but the start may land a moment early or
late. `--precise-cut` re-encodes the video so the cut lands where you asked; it is slower and it
only makes sense with a section, so herlink refuses it on its own. Cutting needs ffmpeg, and a
section download keeps yt-dlp's own ffmpeg downloader — `--aria2c` is ignored for that run,
because yt-dlp aborts a partial download driven by an external downloader.

### Resilience

| Flag | Default | Description |
| --- | --- | --- |
| `--continue` / `--no-continue` | continue | Resume a partial download |
| `--no-update` | off | Skip the bundled-engine update, yt-dlp's stale-binary warning, and the herlink update check |
| `--download-archive <path>` | — | Skip entries already fetched. Default `~/.herlink/archive.txt` (Linux/Termux) or `%LOCALAPPDATA%\herlink\archive.txt` (Windows) |
| `--break-on-existing` | off | With `--download-archive`, stop when a file already exists |

Retries are already hardened and are not flags: 10 fragment retries, 10 download retries, a
1s backoff, a 30s socket timeout, and up to 3 fresh-extraction attempts with exponential backoff
before herlink gives up on an item.

The probe result is cached for one hour in `~/.cache/herlink/read` (Linux/Termux) or `%LOCALAPPDATA%\herlink\cache\read` (Windows). A download replays that JSON
with `--load-info-json` instead of extracting the same page again. The key includes the engine
binary, cookies, the User-Agent, and the extra arguments passed through `--arg`, so a proxy or
impersonation change never reuses the wrong metadata. If a signed URL has expired, yt-dlp falls back to the
page URL and re-extracts; deleting the cache directory is always safe.

### Themes

The <kbd>/tema</kbd> command opens the three themes as a list — `Cálido` (warm charcoal),
`Claro` and `Oscuro` (pure black) — with the one in use marked, and the palette row shows it
too. There is no "auto" option: the theme is your call, not the app's. The choice is written
to `config.json`, so the next run opens with it; `--theme` still overrides it for a single run.

`--theme auto` and `"theme": "auto"` keep working as aliases for `warm`, so an older config
is not an error.

---

## What it does well

- **A real parallel queue.** Up to 3 items download at once, each with its own progress, its
  own abort controller and its own state machine. `Esc` drops the run; on the picker it
  drops only the item you were choosing, so one bad link never costs you the queue.
  The backlog is written to disk after every change, so closing the app or losing the process
  does not lose the run: reopening continues the remaining items with the choice you already
  made. <kbd>p</kbd> pauses the queue without killing what is on screen; a restored paused item
  keeps its place across a restart, is never started behind your back, and <kbd>p</kbd> resumes
  it when you are ready.
- **A progress line that says what it is doing.** While a download is being finished, the row
  names the phase — merging audio and video, embedding metadata, embedding subtitles, moving the
  file — instead of one generic "converting" label. The percentage keeps the finished stream's
  bytes when the second one starts, so it never falls back to zero at the merge.
- **A playlist strategy that matches the situation**, instead of one approach that breaks on
  large or unknown-count playlists.
- **It manages yt-dlp for you.** Resolves `PATH` first, then its own copy, then downloads and
  verifies the standalone binary. Updates the bundled copy silently once per run, and never
  when you said `--no-update`. `herlink engine status` and `herlink engine update --channel`
  expose the same lifecycle without opening the TUI.
- **Termux-first.** Shared-storage output, a CPU wakelock held for the duration of a run, no
  Python, no desktop assumptions, and a clipboard that degrades instead of hanging.
- **Network reality.** `--continue` is on by default, so an interrupted download resumes instead
  of restarting. Transient failures back off and re-extract rather than failing on the first
  error.
- **Errors you can act on.** yt-dlp output is sanitized, deduplicated, and translated into
  specific instructions: a full disk, a bot check and a private video each get their own message
  naming the fix.
- **Cancel is quiet.** A cancelled download is not an error, its `.part` is kept so the next
  `--continue` resumes it, and nothing red flashes on screen.
- **A test suite that tests behaviour**, not implementation: the suite covers the argv builders,
  the queue, the store, the state machine and the failure paths.

---

## Limitations

Stated plainly, because a tool you trust is one that tells you where it breaks.

- **`--aria2c` progress is coarser.** yt-dlp's external downloader reports progress to its
  template exactly once, when the file finishes, so herlink parses aria2c's own console
  readout instead: the bar updates about once a second, with aria2c's rounded sizes (on
  Windows the ticks arrive buffered, together at the end). Honest,
  just less precise than the native downloader's template. Herlink says so every time you
  enable it.
- **`--precise-cut` re-encodes the video.** An exact cut is slower than a keyframe cut and the
  output is recompressed. Without it, section cuts land on the nearest keyframe.
- **Cookies often do not fix a bot check.** Cookies answer *who are you*; the check asks *where
  did this request come from*. Herlink can hand you the right flags, but it cannot mint a
  proof-of-origin token. `--impersonate chrome` (or any target `herlink doctor` lists) also
  impersonates the browser's TLS fingerprint, which is what those checks read; official
  yt-dlp builds bundle curl_cffi, package builds may not.
- **Windows is supported, but still best-effort.** CI now covers Windows (typecheck/build/docs), but Termux and Linux remain the most battle-tested environments. Clipboard/open/doctor flows have Windows branches; report gaps with `herlink doctor` output.
- **`--arg` can still surprise you.** The blocklist covers the options that would silently break
  herlink's own behaviour, but it is a list, not a sandbox. `--exec` is deliberately allowed.
- **SponsorBlock needs ffmpeg and only works on YouTube.** Without ffmpeg the flags are dropped
  with a message.
- **A very large filename list is a window.** On the done screen, a long run shows
  `max(5, rows - 34)` paths at a time with a `1–5 of 40` range line; ↑↓, page keys, Home/End
  and the mouse wheel move the window until every file is on screen.
- **`herlink retry --all` doesn't ask.** Failures saved without a format are retried with a
  fresh probe's best format instead of the picker, so a choiceless row may come back at a
  different quality than the one you would have picked.

---

## Configuration

| Path | Holds |
| --- | --- |
| `~/.config/herlink/config.json` (Linux/Termux) / `%APPDATA%\herlink\config.json` (Windows) | Saved settings: `filenameTemplate`, `language`, `theme`, `userAgent`, `wifiOnly`, Cobalt token |
| `~/.config/herlink/templates.json` / `%APPDATA%\herlink\templates.json` | Named yt-dlp argument lists |
| `~/.config/herlink/history.json` / `%APPDATA%\herlink\history.json` | Last 50 URLs, for <kbd>↑</kbd> recall |
| `~/.config/herlink/failed.json` / `%APPDATA%\herlink\failed.json` | Last 100 failures, with secrets stripped |
| `~/.config/herlink/queue.json` / `%APPDATA%\herlink\queue.json` | The download backlog, so a run survives a restart |
| `~/.local/state/herlink/herlink.log` / `%LOCALAPPDATA%\herlink\state\herlink.log` | Capped/rotated local diagnostic log, redacted |
| `~/.herlink/bin/yt-dlp` (`%USERPROFILE%\.herlink\bin\yt-dlp.exe` on Windows) | The self-managed binary |
| `~/.herlink/archive.txt` / `%LOCALAPPDATA%\herlink\archive.txt` | yt-dlp download archive, unless you point `--download-archive` elsewhere |
| `~/.cache/herlink/read` / `%LOCALAPPDATA%\herlink\cache\read` | One-hour probe cache; safe to delete |

All of these are optional: a missing file is a normal state, not an error. Malformed content *is*
reported, with the file named, because silently ignoring a broken config is how a tool ends up
looking like it "does nothing". Every key and its precedence are listed in the
[configuration reference](docs/configuration.md).

---

## Development

```sh
npm install
npm test          # node:test through tsx
npm run typecheck # tsc --noEmit
npm run build     # tsup → dist/, then the bundle budget
npm run verify    # the gates above plus docs:check, in order
npm run docs:check # local Markdown links and heading anchors
npm run bench:startup -- --assert  # startup, first-frame memory, and hot-path budgets
npm run dev       # watch mode
```

No test framework and no runtime dependency beyond `ink` and `react` — the suite is
`node:test` plus `node:assert`. Typecheck runs the native TypeScript 7 compiler; the text
gate keeps the 5.x parser through the `typescript-legacy` alias until TypeScript 7 exposes a
stable `parseSourceFile`.

**On Termux**, `node_modules/.bin` shebangs do not resolve; invoke the entry points directly:

```sh
node ./node_modules/tsx/dist/cli.mjs --test $(find src -name '*.test.ts*' | sort | tr '\n' ' ')
node ./node_modules/typescript/bin/tsc --noEmit
node ./node_modules/tsup/dist/cli-default.js
```

Two conventions worth knowing before you touch anything:

- **Changes cite a requirement ID.** Comments and test names carry tags like `REQ-031`, `C11`,
  `D13`, `B2`, `MED-1`, `P2`, and `s2` for a second scenario of the same ID. Behaviour changes
  either cite one or introduce one. This is the project's spec trace; keep it intact.
- **Pure logic is extracted to be testable.** `buildDownloadArgs`, `buildChoices`,
  `parseSponsorBlockCategories`, `historyStep` and friends are exported and unit-tested directly,
  because Ink's `useInput` cannot be driven without a real terminal.

---

## Releasing

A release is cut when merged, verified, user-visible work is worth announcing — not on
every merge. Documentation, tests, CI and refactors ride along with the next real release.
The full policy, the note style and the checklists live in
[the release guide](docs/releasing.md).

The sequence reads one version from end to end:

1. Bump `version` in `package.json` and `package-lock.json`, and add the versioned
   `CHANGELOG.md` entry at the top.
2. Run `npm run verify` and `npm run release:check`.
3. Commit, open a pull request, and squash-merge to `main` with CI green.
4. Tag the merged commit `vX.Y.Z` and push the tag.
5. The `Release` workflow verifies the tag, runs the gates, and creates the GitHub
   Release from that changelog entry.

`npm run release:check` fails when `package.json`, the top changelog entry and a tag at
`HEAD` disagree, or when the entry has no user-facing line. It is a release gate, not part
of `npm test`. The `v` in the tag is the git convention, not part of the semantic version.
npm publishing is optional and separate (`prepublishOnly` runs the same gates when used).

---

## Contributing

Issues and pull requests are welcome. Please include the herlink version, your platform
(Termux version or distro), the yt-dlp version, and the exact command that reproduced the
behaviour.

Two things that make review easier: run `npm test` before opening a PR, and explain *why* in the
commit body rather than restating the diff. Conventional Commits, English, no AI attribution.

---

## License

MIT — see [LICENSE](LICENSE).

Herlink is not affiliated with yt-dlp or the sites it downloads from. It is a front-end; the
extraction work belongs to yt-dlp, and what you download is your responsibility.
