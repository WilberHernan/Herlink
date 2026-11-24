# Phase 3.4 — Cut
Branch: feat/3.4-cut (merged through PR #10 at 20391e7; based on the merged 3.3 at bfa63f2) · Base: 58fa532 · Delivery: work-unit commits on the feature branch, then one PR to main · Runner: `node --import tsx --test "<file>"` file by file in this container; canonical `npm run verify` runs in CI on Node 22, 24 and 26.

## Specs

S1 — ROADMAP.md, verbatim: "- **3.4 Cut.** `--download-sections` with validation and an optional precise-cut flag."

S2 — Maintainer's authorization, verbatim: "Bueno listo entonces sigue con lo planeado y pues nada pues sigue con buenas prácticas averiguando todo en internet ya sabes muy autodidacta en todo y buenas decisiones maduramente"

S3 — Maintainer's rule for written work, verbatim: "no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale"

S4 — AGENTS.md, verbatim: "search the internet before deciding. Memory is a hint, never a source." and "Record the sources and what changed your decision in Engram (`mem_save`) before writing code."

S5 — Acceptance: a section request is validated before it reaches yt-dlp; the precise-cut flag is opt-in and its re-encode cost is stated; a section download never selects aria2c as yt-dlp's downloader; ffmpeg absence is reported before the download; existing flags, cache identity, redaction and help copy keep working.

## Tasks

T1 — S1, S4, S5: primary-source research and RED tests for validation, argv emission and downloader choice. Route: inline. Status: done (research in Engram; `sections.test.ts`, `args.test.ts` and `ytdlp.test.ts` written first).
T2 — S1, S5: implement the flags, validation, argv threading and aria2c suppression. Route: inline. Status: done (sections.ts validator plus parsing, blocklist, i18n, help, argv emission and queue/failure/store threading).
T3 — S2, S3: update help, i18n, README, ROADMAP; run checks, commit and push. Route: inline. Status: done (docs updated; typecheck, all focused suites with 3.4 tests green, build and `git diff --check` observed; PR #10 rebased on the merged 3.3 base, green on Node 22, 24 and 26, merged at 20391e7).

## Log
L1 — Maintainer's authorization, verbatim: "Bueno listo entonces sigue con lo planeado y pues nada pues sigue con buenas prácticas averiguando todo en internet ya sabes muy autodidacta en todo y buenas decisiones maduramente"

L2 — I read it as the explicit close of 3.3 and the go-ahead for 3.4. I carved `feat/3.4-cut` from `feat/3.3-cookie-identity` at `58fa532`. PR #9 is open, CI green on Node 22, 24 and 26, and NOT merged: that remains the maintainer's decision. No 3.3 commit was rewritten.

L3 — Research first, from primary sources, recorded in Engram (`herlink/section-cut-research`) before any code: yt-dlp README (`--download-sections REGEX` is repeatable, `*` means time range, negative timestamps count from the end, `*from-url` uses the URL's times, needs ffmpeg); `yt_dlp/__init__.py` `parse_chapters` (the exact `*` grammar, comma-separated ranges, `inf`/`infinite`, `-inf` invalid, chapter regex compiled with Python `re`); yt-dlp FAQ and issues #8011/#4216 (cuts are keyframe-limited without re-encoding, `--force-keyframes-at-cuts` re-encodes and is slow); `yt_dlp/YoutubeDL.py` `process_info` (a section download aborts unless FFmpegFD is the downloader, so herlink must not pass `--downloader aria2c`).

L4 — Design settled from that evidence: `--download-sections <spec>` repeatable and `--precise-cut` boolean mapping to `--force-keyframes-at-cuts`; validate the `*` range grammar locally and leave Python chapter regex to yt-dlp; fail early when ffmpeg is missing; suppress aria2c for section downloads; block raw passthrough of both flags so validation cannot be bypassed. No config key: a cut is a per-download choice, like subs.

L5 — The container's `tsx` CLI spawns a child through a path that disappears, so I run single files with `node --import tsx --test` instead. I observed `sections.test.ts` fail without `sections.ts` and pass with it (7/7), and `npm run typecheck` passed. The multi-file runner still hangs, so I keep verification file by file and rely on CI for the Node 22, 24 and 26 matrix.

L6 — Local checks: typecheck green; sections 7/7; args 58/58 including the three new cut tests; ytdlp 118 pass with the three new cut tests green and one pre-existing `/tmp`-sensitive cache test failing on this container and on base `58fa532`; queue-store 15/15 including the persisted cut options; failed 13/13 with a fresh `TMPDIR` including the retry test; tsup build and bundle budget green; `git diff --check` clean. CI remains authoritative for the full command and the Node matrix.

L7 — I pushed `feat/3.4-cut` and opened PR #10 (https://github.com/WilberHernan/Herlink/pull/10) with base `main`, stacked on #9 at `58fa532`. CI runs https://github.com/WilberHernan/Herlink/actions/runs/45308039589 and https://github.com/WilberHernan/Herlink/actions/runs/45308309079 came back green on Node 22, 24 and 26.

L8 — I closed 3.3 and authorized the merge of both pull requests. I merged PR #9 at `bfa63f2` and rebased `feat/3.4-cut` onto that new `main` so PR #10 carries only the 3.4 change. I closed 3.4 the same day and merged PR #10 at `20391e7`; CI passed on `main` in run 45312278070. 3.5 stays untouched until I authorize it explicitly.
