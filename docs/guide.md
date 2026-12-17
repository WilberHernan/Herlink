# Herlink guide

Paste a URL, pick a format, and Herlink writes one finished file into your download folder. This
guide walks through that loop first, then the cases that change it: search, playlists, failures,
and background jobs. For every setting, see [Configuration](configuration.md); for the sharp
edges, see the [FAQ](faq.md).

## 1. Install and check

Herlink is built from source. The full commands and prerequisites are in the
[quick start](../README.md#quick-start). The short version:

```sh
git clone https://github.com/WilberHernan/Herlink.git
cd Herlink
npm install
npm run build
npm link
herlink --version
```

On Termux, install `nodejs`, `git`, `python-yt-dlp` and `ffmpeg` with `pkg` first. Herlink never
downloads the glibc yt-dlp build there; it cannot run on Android's bionic libc. After installing, follow the [Termux verification checklist](termux-checklist.md) on device. On Arch Linux, install
dependencies with pacman (`sudo pacman -S --needed nodejs npm ffmpeg git`, and optionally `yt-dlp`).

## 2. The first download

1. Run `herlink`.
2. Paste a URL and press <kbd>Enter</kbd>. If a single URL is already in your clipboard,
   <kbd>Tab</kbd> offers it.
3. Move with <kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>j</kbd>/<kbd>k</kbd>, jump within the visible
   list with <kbd>1</kbd>–<kbd>9</kbd>, and confirm with <kbd>Enter</kbd>. <kbd>Esc</kbd> cancels
   that one item.
4. Downloads run three at a time. <kbd>Enter</kbd> sends the run to the background and returns
   home; <kbd>Esc</kbd> cancels it. With jobs in flight, <kbd>Ctrl</kbd>+<kbd>c</kbd> asks once
   before quitting.

The file lands in `~/Downloads` (Linux/Windows), or `~/storage/shared/Download/Downlink` on Termux. The done
screen prints the canonical path. Finished downloads are single files: thumbnails, subtitles
and metadata are embedded, not left beside the video. See
[Why is there no loose thumbnail?](faq.md#why-is-there-no-loose-thumbnail-subtitle-or-audio-file)
for the exceptions.

## 3. Find a video without a URL

Press <kbd>Ctrl</kbd>+<kbd>g</kbd> on the input screen. The same field becomes a search bar:
type at least two characters, move through the live results, and press <kbd>Enter</kbd>. A search
never downloads on its own — it follows the same probe → picker → queue path as a pasted link.
<kbd>Esc</kbd> returns to URL input.

From a shell:

```sh
herlink search "cats playing piano"
herlink search "cats playing piano" --limit 5
```

`--limit` accepts 1–50 and defaults to 10. In scriptable mode (`--best` or `--mp3`), `search`
sends every result straight to the downloader. For the full flag list, see
[Flags](../README.md#flags).

## 4. Choose a format without guessing sizes

A size is shown only when yt-dlp reported an exact `Content-Length`. A format without one still
shows resolution, codec and container; choose on those. HLS estimates are derived from peak
bandwidth and can be many times higher than the bytes delivered, so Herlink stopped printing
them. See
[Why did the size disappear?](faq.md#why-did-the-size-disappear-from-the-picker).

Most sites serve video and audio separately. `ffmpeg` joins them and writes MP3, cover art and
subtitles. Install it before the first download (`sudo apt install -y ffmpeg` on Debian/Ubuntu, `sudo pacman -S --needed ffmpeg` on Arch, `pkg install ffmpeg` on Termux).
If `ffmpeg` is missing, Herlink still lists formats, but a merge can leave **separate video and audio files** or fail until ffmpeg is installed. Run `herlink doctor` to confirm detection.

## 5. Work with playlists and batches

| Playlist | Strategy | Reason |
| --- | --- | --- |
| Known count ≤ 500 | One yt-dlp run per entry | One removed video cannot stop the rest |
| Unknown count or > 500 | One whole-playlist run | Hundreds of subprocesses are worse than losing a picker |

Unavailable entries are skipped and reported one by one. For a list of URLs in a file:

```sh
herlink --best --file urls.txt
```

Scriptable mode prints file paths on stdout, errors on stderr, and exits `1` if anything failed
or was cancelled.

## 6. Leave it running and come back

The command palette opens with <kbd>/</kbd>. The modules you will use most:

| Command | What it shows |
| --- | --- |
| `/descargas` | Finished files; <kbd>d</kbd> then <kbd>Enter</kbd> deletes one |
| `/fondo` | Background jobs, their ✓ or ✗ and the reason when one failed |
| `/historial` | The last 50 URLs, recalled with <kbd>↑</kbd> on the input screen |
| `/tema`, `/idioma` | Theme and language pickers; the choice is saved |
| `/acerca` | About screen, with <kbd>o</kbd> opening the repository |

A run you sent to the background never paints a row over the next download you watch. Queued
work is persisted in the queue state file (`~/.config/herlink/queue.json` on Linux/Termux, `%APPDATA%\herlink\queue.json` on Windows), so a restart does not lose the backlog.

## 7. Recover from a failed run

A failed download is recorded with its URL, title, reason and chosen format:

```sh
herlink retry
```

`retry` opens the queue with those failures loaded. A link already waiting is not queued twice;
a success removes its record; a cancellation is never recorded. The history lives in
`~/.config/herlink/failed.json` on Linux/Termux (`%APPDATA%\herlink\failed.json` on Windows), capped at 100 rows, with credentials stripped before it is
written. `retry` needs a terminal — a failure recorded before a format was chosen has no format
to replay. After a run that left failures, press <kbd>r</kbd> on the done screen to retry without
leaving the TUI.

If the whole run stopped, check [the FAQ](faq.md#why-did-my-downloads-stop-with-no-error) before
retrying: an offline or cellular hold is not a site failure, and retrying it will just hold
again.

## 8. Common recipes

```sh
# Best available, no picker
herlink --best "https://youtu.be/ID"

# Audio only, embedded cover
herlink --mp3 --embed-thumbnail "https://youtu.be/ID"

# Override the title (filename + embedded tag) and the embedded author
herlink --title "My cut: 100% clean" --author "Studio A" "https://youtu.be/ID"

# One exact minute, re-encoded for a precise cut
herlink --download-sections '*1:10-2:10' --precise-cut "https://youtu.be/ID"

# Sponsor segments as chapters, with a saved filename pattern
herlink --sponsorblock-mark --filename-template '%(uploader)s - %(title)s' "https://youtu.be/ID"

# Check the yt-dlp binary Herlink is using
herlink engine status
```

Every flag in these examples is described in the [README](../README.md#flags). Settings that
survive a restart are described in [Configuration](configuration.md).

## 9. Back up and restore

```sh
herlink backup export ~/herlink-backup.json
herlink backup restore ~/herlink-backup.json
herlink backup restore ~/herlink-backup.json --apply
```

One JSON carries the saved config, the recent-URL history, the failed history and the persisted
queue. `restore` without `--apply` is a preview: it validates the schema version, lists the
counts and the files it would write, and touches nothing. `--apply` performs the restore.

Cookies and credentials never leave the machine. Cookie flags, cookie and authorization headers,
username/password flags, credentialed proxies and the Cobalt token are removed before the file is
written, so a backup is safe to copy between machines — but a restored run may need `--cookies` or
`--cookies-from-browser` again.
