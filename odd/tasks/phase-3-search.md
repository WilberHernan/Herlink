# Phase 3.1 — Search

Branch: `feat/2.6-network-state` · Work unit: `0e5e846` · Delivery: one commit on the feature branch · Runner: `node node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 "src/**/*.test.ts"` (plain `npm test` has a known `spawn /usr/bin/node ENOENT` in this environment; see L5 for the in-process fallback actually used).

## Specs

- **S1** — ROADMAP.md:714-715 verbatim: "- **3.1 Search.** `herlink search <query>` through `ytsearchN:`, feeding the same selection\n  and queue pipeline."
- **S2** — User request verbatim (2026-11-23): "Bueno si básicamente tiene sub fases las cuales pues o sea esa fase pues va por su fase primero completas una después la otra después la otra hasta terminarla y ya pasamos al cuatro y eso más que todo enfocado en una sola fase primero la 3.1 terminamos esa completamente y luego 3.2 pero no hacemos todo de una Sí me entiendes Y eso más que todo entonces y por otra parte quiero que indexes este proyecto con codegraph para que pues tengas más agilidad en mover archivos y encontrar archivos vale"
- **S2a** — Accepted interpretation: finish 3.1 completely, report, stop; do not start 3.2. One subphase at a time.
- **S3** — Research evidence (recorded in Engram `herlink/roadmap` before code): yt-dlp official README documents `ytsearch:` and the `N:` count via `--default-search` (`gvsearch2:python downloads two videos`). Installation wiki: ffmpeg is *highly recommended*, not required; herlink already self-manages yt-dlp in `src/lib/engine.ts`. No dependency auto-install in this subphase.
- **S4** — Project rules (AGENTS.md): English code/comments/tests/docs; user-facing copy in `src/lib/i18n.ts` with es as default and natural en; each subphase ships a test that fails without it; `npm test`, `npm run typecheck`, `npm run build` before commit; update ROADMAP status and Engram in the same unit; agent never closes a phase.

## Tasks

- **T1** — S1,S3: `searchVideos()` in `src/lib/ytdlp.ts` (flat `ytsearchN:` extraction, result parsing, injectable spawn) + RED tests. Route: inline. **Done** — 6 tests green (4 `searchVideos` + `searchArgs` + `parseSearchEntries`).
- **T2** — S1: `search` mode in `src/lib/args.ts`/`src/cli.tsx`/`src/run.tsx` (query positionals, `--limit`, no URL rejection, lazy TUI). Route: inline. **Done** — 3 new args tests green; 54/54 in `args.test.js`; `--limit` stays unknown outside search.
- **T3** — S1,S2a: candidate list screen in `src/app.tsx` reusing `ScrollableList`/`Panel`; Enter feeds `startItems([url])`; Esc returns home; copy in `src/lib/i18n.ts`. Route: inline. **Done** — `app.test.js` 94/94, `i18n.test.js` 9/9, `text-gate.test.js` 3/3.
- **T4** — S4: usage in `src/lib/help.ts`, README, ROADMAP status/evidence, verification, one commit + push, Engram update. Route: inline. **Done** — evidence in ROADMAP §3.1; one work-unit commit on the feature branch.

Route evidence for all tasks: the units share `args.ts` and `app.tsx`, so they are not independent parallel units; no writer trigger. Reading stays inline because it prepares an inline write. No high-risk item: no persisted-format, security, public-contract, concurrency or delivery change — adding a subcommand is additive (`Risk: none` unless the diff touches shared positional parsing, which T2 does; see close report).

## Log

**L1** (verbatim): "Bueno si básicamente tiene sub fases las cuales pues o sea esa fase pues va por su fase primero completas una después la otra después la otra hasta terminarla y ya pasamos al cuatro y eso más que todo enfocado en una sola fase primero la 3.1 terminamos esa completamente y luego 3.2 pero no hacemos todo de una Sí me entiendes Y eso más que todo entonces y por otra parte quiero que indexes este proyecto con codegraph para que pues tengas más agilidad en mover archivos y encontrar archivos vale"

**L2** — Codegraph index created at `/root/MisProyectos/herlink/.codegraph`; MCP queries work (42 symbols returned). Full rebuild to engine v1.6.4 blocked by the shared MCP daemon's writer lock (PID 6504); no shared infrastructure was killed. Index is usable for navigation with the version caveat.

**L3** — Explorer handoff: `cli.tsx:9-14` strips subcommand tokens before `parseArgs`; `args.ts:323-330` rejects non-URL positionals; `app.tsx:2344-2393` picker is a *format* picker over one `VideoInfo` (no candidate model); `ytdlp.ts:397` probe forces `--no-playlist`; `queue.ts` `startItems` at `app.tsx:1196` is the single enqueue seam; `ScrollableList` owns j/k/arrows/Enter internally. Cleanest seam: flat-playlist search → candidate list → `startItems([url])`, leaving probe/format picker/queue untouched.

**L4** — RDD is off (global decision, read via `gentle-ai review mode status`): no native review cycle for this unit; ordinary verification only.

**L5** — This container's process spawner degrades intermittently: `npm` cannot spawn `sh`, `tsx` cannot start esbuild or libuv threads, and `node --test` cannot spawn its workers (`spawn /usr/bin/node ENOENT`). Verification used the exact underlying commands instead: `node node_modules/typescript/bin/tsc --noEmit`, `tsc`-compiled `node:test` files run in-process via `node <file>.js`, and `node node_modules/tsup/dist/cli-default.js` + the compiled `bundle-budget`. Clean observed run: 43 files, 653 tests, 652 pass, 1 known root-only B1 baseline failure; all nine new 3.1 tests pass. Later reruns showed transient failures in unrelated spawn/fs tests with the identical source — environment, not regressions.

**L6** — Build: entry 11 KB, largest chunk 59 KB, total 188 KB (budgets 20/160/190 KB). `.codegraph/` added to `.gitignore` (local index, machine-specific). No real-terminal layout capture: `tmux` is not installed here; the new screen reuses the already-verified `ListScreen` layout, and ROADMAP records the maintainer follow-up before closing the phase.

**L7** — Phase 3 stays open. 3.1 is reported ready; 3.2 does not start until the maintainer closes 3.1 explicitly.
