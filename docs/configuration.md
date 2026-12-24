# Configuration

Herlink keeps its settings in a JSON config file. Every key is optional, a missing
file is normal, and a command-line flag wins over the saved value. This page is the reference for
the keys Herlink actually reads.

- Linux/Termux: `~/.config/herlink/config.json`
- Windows: `%APPDATA%\herlink\config.json`

## Quick example

```json
{
  "filenameTemplate": "%(uploader)s - %(title).80s [%(height)sp]",
  "language": "en",
  "theme": "dark",
  "wifiOnly": true,
  "userAgent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 …",
  "cobalt": {
    "instance": "https://cobalt.example/",
    "token": "replace-me"
  }
}
```

## Keys

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `filenameTemplate` | string | Video: `%(title).60s [%(height)sp]`; audio: `%(title).60s` | Filename pattern without the extension. The height tag avoids collisions between resolutions. |
| `userAgent` | string | unset | User-Agent paired with a cookie jar. Mirrors the browser the jar came from. |
| `language` | `es` or `en` | `es` | Interface voice. `/idioma` writes this key. |
| `theme` | `warm`, `light` or `dark` | `warm` | Palette. `/tema` writes this key; `auto` is accepted as an alias for `warm`. |
| `wifiOnly` | boolean | `false` | Holds a run on cellular or tethered connections. |
| `player` | string | unset (system opener) | Command that opens a finished file when you press `o`; extra arguments ride along, the file goes last. |
| `cobalt` | object | unset | Facebook fallback extractor. `instance` defaults to `https://api.cobalt.tools/`; `token` enables the fallback. |

### `filenameTemplate`

The pattern is a *name*, not a path. Separators, `..`, drive letters and control characters are
rejected, as are FAT/exFAT-reserved names and characters. Format specs inside `%(…)` are allowed,
so `%(duration>%H:%M:%S)s` is valid. A pattern that is syntactically valid but unhelpful — for
example one without `%(height)` — gets a warning, not an error. `--filename-template` overrides
this key for one run, and `--show-config` prints the value in effect.

### `userAgent` and cookies

A Netscape cookie jar and the User-Agent it was exported with are one identity. Herlink carries
them together through the probe and the download. `--user-agent` wins over the saved value;
`--cookies` and `--cookies-from-browser` are per-run flags. Herlink never writes cookie headers
or tokens from a download to this file.

### `language` and `theme`

The palette writes these two keys. `--lang es|en` and `--theme warm|light|dark` override them for
a single run. The saved language is not refreshed from `LANG` or `LC_ALL`: Herlink keeps starting
in the language you chose.

### `wifiOnly`

At run start Herlink reads the default route from `/proc/net/route` and classifies the interface.
`rmnet`, `ccmni` and `wwan` are cellular; `rndis`, `usb`, `bnep` and `bt-pan` are tethered; `wl`
is Wi-Fi; `eth` and `en` are Ethernet. With `wifiOnly: true`, cellular and tethered runs are held.
Wi-Fi, Ethernet and unknown interfaces pass. Separately, one bounded TCP connect to
`youtube.com:443` decides whether the machine is online; an offline result holds every run,
whatever the transport. Unknown interfaces are intentionally allowed.

### `player`

A command line, split with simple quote awareness: `mpv`, `mpv --fs`, or a quoted path
like `"C:\Program Files\mpv\mpv.exe"`. Pressing `o` on a finished file spawns it
detached with the file appended, so the TUI keeps running. Unset means the system
opener (termux-open's Android intent on Termux, xdg-open/open/start elsewhere), which
is usually what you want there — a custom player earns its place mainly on desktop
Termux setups with mpv installed (`pkg install mpv`). A player that is not on PATH
fails loudly in the footer instead of silently doing nothing.

### `cobalt`

The fallback is off without `token`: the public Cobalt instance rejects unauthenticated calls, so
Herlink does not make one. With an instance and token, Facebook links fall back to it when the
normal extractor cannot handle them. The request sends `Authorization: Api-Key <token>`. The token
is stored in plain text, so keep `config.json` private and never commit it. `herlink backup export`
omits the token from the backup file; a restored machine keeps whatever token its own config
already had.

## Precedence

1. Command-line flag for this run.
2. Saved value in `config.json`.
3. Built-in default.

Templates apply first and `--arg` after them, so an explicit raw argument overrides a template.
Herlink's own flags are emitted before both. Unknown JSON keys are ignored; they are not an
error, but they are not read.

## Other files

| Path | Holds |
| --- | --- |
| `~/.config/herlink/config.json` | The keys above |
| `~/.config/herlink/templates.json` | Named arrays of raw yt-dlp arguments |
| `~/.config/herlink/history.json` | Last 50 URLs for <kbd>↑</kbd> recall |
| `~/.config/herlink/failed.json` | Up to 100 failures, with secrets stripped |
| `~/.config/herlink/queue.json` | Persisted download backlog |
| `~/.local/state/herlink/herlink.log` | Capped/rotated local diagnostic log (1 MiB x 3), redacted |
| `~/.herlink/bin/yt-dlp` (`%USERPROFILE%\.herlink\bin\yt-dlp.exe` on Windows) | Verified self-managed engine |
| `~/.herlink/engine.json` (`%USERPROFILE%\.herlink\engine.json` on Windows) | Rejected engine tags and saved channel |
| `~/.herlink/archive.txt` (Linux/Termux) / `%LOCALAPPDATA%\herlink\archive.txt` (Windows) | yt-dlp download archive unless `--download-archive` says otherwise |
| `~/.cache/herlink/read` (Linux/Termux) / `%LOCALAPPDATA%\herlink\cache\read` (Windows) | One-hour probe cache; safe to delete |

All of these are optional. A missing file is a normal state; malformed content is reported with
the file named.

### Templates

`templates.json` holds JSON arrays, so values with spaces or quotes survive exactly:

```json
{
  "solo-audio": ["-f", "bestaudio", "--extract-audio"],
  "web-safari": ["--extractor-args=youtube:player_client=web_safari"]
}
```

Use `--template <name>` to apply one, `--list-templates` to see the available names, and
`--arg <option>` for a one-off raw argument. Options that would silently break resume, retry,
playlist or progress behaviour are blocklisted — including `-o`, `--paths`, `-i` and
`--downloader`. See [Passing extra yt-dlp arguments](../README.md#passing-extra-yt-dlp-arguments).

## Validation and repair

`loadConfig` checks the types it knows. A wrong type produces an error naming the file and the
expected type, not a silent fallback. Invalid JSON is reported with the parser message. A corrupt
queue is moved aside so a restart does not loop on it.

To reset one value without losing the others, edit the file or let the palette write it:
`saveConfig` merges the patch with the existing keys and writes through a temporary file plus
rename, so a crash mid-write cannot leave a truncated config. To start over, move `config.json`
aside; Herlink will behave as if no settings were saved.

Run `npm run docs:check` to validate the links between these documents and the README. It is also
part of `npm run verify`.
