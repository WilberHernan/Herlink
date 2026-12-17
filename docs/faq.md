# Frequently asked questions

Short answers first. Each answer points to the behaviour in the source or the README when the
detail matters.

## Why is there no loose thumbnail, subtitle or audio file?

That is the product rule: one download, one file. Herlink passes yt-dlp the embedding switches
and the matching "do not keep the sidecar" switches, so a cover becomes an APIC/MP4 cover atom,
subtitles become embedded tracks, and merged intermediates are deleted. The one intentional
exception is audio: yt-dlp does not support embedded subtitles in MP3, so a subtitle written for
an audio download lands beside it and Herlink says why.

See [Embedding](../README.md#embedding) for the exact switches.

## Why did the size disappear from the picker?

Because an estimate was often wrong by an order of magnitude. For HLS, yt-dlp derives size from
the manifest's peak `BANDWIDTH`, while a quiet lecture or screencast transfers far below that
peak. Herlink measured a 61.6 MB estimate deliver 7.9 MB, so it now shows a size only when a real
`Content-Length` exists. A missing size means "no information", not zero. The column still shows
resolution, codec and container.

## Why do I need ffmpeg?

Most sites serve video and audio as two separate streams. `ffmpeg` is the tool that joins them into one file; it also extracts MP3, writes cover art/subtitles, and performs exact section cuts. Herlink does not bundle it.

Install it first:

```sh
# Linux (Debian/Ubuntu)
sudo apt update && sudo apt install -y ffmpeg

# Linux (Arch)
sudo pacman -S --needed ffmpeg

# Termux
pkg install ffmpeg
```

If `ffmpeg` is missing, Herlink can still probe and list formats, but a download that needs a merge will leave **separate video/audio files** (or fail at the merge step). Run `herlink doctor` to confirm ffmpeg is detected. On Termux, a linking error from `ffmpeg -version` usually means a half-upgraded package: `pkg upgrade` fixes it. See the [Termux verification checklist](termux-checklist.md) for the full on-device check.

## Why did a bot check still fail after I passed cookies?

Cookies answer *who you are*; the bot check asks *where the request came from*. Herlink recognises
YouTube's "Sign in to confirm you're not a bot" message and suggests Firefox first: since Chrome
127 on Windows, cookie encryption is bound to Chrome's app identity, so another application
cannot decrypt a copied jar. It also offers
`--arg --extractor-args=youtube:player_client=web_safari`. A cookie jar and its User-Agent are one
identity, so `--cookies` must match `--user-agent` or the saved `userAgent`. See
[Authentication](../README.md#authentication).

## How do I download a playlist?

Paste the playlist URL. Herlink picks one yt-dlp run per entry when the count is known and at most
500; otherwise it runs the whole playlist once. Unavailable entries are skipped and reported.
There is no flag to change the strategy, because the threshold is chosen from measured failure
cost. See [Playlists](../README.md#playlists).

## Why is the progress bar frozen with `--aria2c`?

yt-dlp's external downloader reports progress once, when the file finishes. The speed is real;
the feedback is not. Herlink says so every time you enable it. This is the largest known
trade-off in the project and is listed in [Limitations](../README.md#limitations).

## Can I retry failures from cron?

No. `herlink --best` works headlessly, but `herlink retry` needs a terminal because a failure
recorded before a format was chosen has no format to replay. The done screen offers <kbd>r</kbd>
for the same retry inside the TUI.

## Where do files and settings live?

| Path | Holds |
| --- | --- |
| `~/Downloads` (Linux/Windows) or `~/storage/shared/Download/Downlink` (Termux) | Finished downloads |
| `~/.config/herlink/config.json` | Saved settings |
| `~/.config/herlink/templates.json` | Named yt-dlp argument lists |
| `~/.config/herlink/history.json` | Last 50 URLs |
| `~/.config/herlink/failed.json` | Last 100 failures, redacted |
| `~/.config/herlink/queue.json` | Persisted backlog |
| `~/.herlink/bin/yt-dlp` | Self-managed engine |
| `~/.herlink/archive.txt` | Download archive, unless overridden |

Every file is optional. See [Configuration](configuration.md) for the keys and their defaults.

## What happens if `config.json` is broken?

Herlink names the file and reports the parse or type error instead of silently ignoring it. A
missing file is normal. Unknown keys are ignored; they do not make the file invalid. The theme
value `auto` is accepted as an alias for `warm` so older configs keep working.

## Does `wifiOnly` block a phone connection?

Yes, when the default route looks cellular (`rmnet`, `ccmni`, `wwan`) or tethered (`rndis`, `usb`,
`bnep`, `bt-pan`) and Wi-Fi-only is enabled. Wi-Fi, Ethernet and interfaces Herlink cannot name
are allowed: an unknown transport must not hold a run hostage to a check it cannot answer. An
offline check blocks a run whatever the transport. The online check is one bounded TCP connect to
`youtube.com:443` at run start, not a poll.

## What is the Cobalt fallback?

A fallback extractor for Facebook links, off until you supply a token in `config.json`. The
public Cobalt instance rejects unauthenticated requests, so Herlink does not call it
speculatively; without a token it keeps the honest login message. With a token from a self-hosted
or authorised instance, Herlink sends `Authorization: Api-Key <token>`. The token is stored in
plain text in your config, so keep that file private.

## Why did my downloads stop with no error?

A run can be held, not failed. If the online check is false, the queue holds before touching the
next item; when connectivity returns, the held items are still there. A site answer such as HTTP
403 is a real failure, not a network hold. Proxy errors fail closed so a broken proxy cannot hide
behind "offline". See [Network state](../README.md#resilience).

## How do I change language or theme?

Open `/idioma` or `/tema` in the command palette. The choice is saved to `config.json`;
`--lang` and `--theme` override it for one run. Spanish is the default voice; English is a full
locale, not a literal translation. The three themes are Cálido (warm charcoal), Claro and Oscuro.

## How do I update yt-dlp?

On Linux, Herlink prefers the yt-dlp on `PATH` and otherwise verifies and maintains its own copy
under `~/.herlink/bin/yt-dlp` from the official releases. On Termux, install `python-yt-dlp` with
`pkg` and upgrade it with the package manager. `herlink engine status` shows the active binary;
`herlink engine update --channel nightly` selects another release channel. See
[Engine](../README.md#engine).

## Is Windows supported?

Not as a first-class target. The clipboard has a PowerShell backend, but nothing beyond that is
in the tested matrix. Linux and Termux are the supported platforms.

## How do I report a problem?

Include the Herlink version, platform, yt-dlp version and the exact command that reproduced it.
`herlink --version` and `herlink engine status` provide the first two pieces. Open an issue or a
pull request; run `npm test` first if you are sending code.
