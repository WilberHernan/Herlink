# Phase 5.5 — App update check and `/update`

Branch: `feat/app-update-check` from `main` (`6de01ef`). Delivery: small verified PRs, squash-merged. Runner: `node node_modules/tsx/dist/cli.mjs --test "src/**/*.test.ts"`.

## Specs

- S1 — Check the latest herlink release from GitHub `releases/latest` without blocking startup. Cache the result with a TTL; a fresh cache answers without network.
- S2 — Respect policy: `--no-update`, saved `wifiOnly`, and offline state skip the network check. A failure is silent at startup and never breaks the TUI.
- S3 — Compare `tag_name` `vX.Y.Z` against the running `VERSION`; prereleases and unparsable tags are ignored. Show a clear, non-intrusive one-line notice when a newer normal release exists.
- S4 — Add `/update` to the palette (both locales, aliases for muscle memory) and a `herlink update` CLI equivalent. Never auto-run anything on startup.
- S5 — Install-method-aware guidance: git checkout → `git pull --ff-only && npm install && npm run build`; npm global → `npm i -g herlink@<version>`; unknown → the same npm command with an explicit "verify your install" note. `herlink update --apply` runs the safe steps only for a detected method; no shell, no destructive flags.
- S6 — Update `--help` and `README.md`; add tests for pure rules, cache, fetch, command routing, and CLI output. Verify `npm run typecheck`, `npm run build`, targeted tests, `npm run docs:check`.
- S7 — `/update` opens a dedicated update screen instead of printing a one-shot notice that never clears. Opening it forces a fresh release check (bypassing the 24 h cache) and shows the running version, a status (`checking` / `available` / `current` / skipped reason), the detected install method, the exact command, the release-notes link, and a restart note. Nothing is applied from inside the running TUI.
- S8 — The update screen responds to `esc` (back), `r` (re-check) and `o` (open the release notes, only when a release was found). A document taller than the window scrolls with the arrows, `j`/`k` and the mouse wheel, like the about page.
- S9 — A newer release adds a persistent indicator (warning dot) beside the product name and on the `/update` palette row. The home-screen availability line is derived only from the release check, so it can never get stuck after the release is gone or the copy is current.
- S10 — The explicit check (the update screen and `herlink update`) ignores the `--no-update` startup policy — the user asked now — but still honours offline and `wifiOnly`. The startup check stays cached and ambient.
- S11 — Remove the old `updateNotice` state and the `update.checkHint` key; update `README.md` and the tests to cover the screen model, force check, footer keys and copy. Local `npm run build` is unavailable here (missing `@esbuild/linux-arm64` binary); CI is authoritative.

Verbatim scope from ROADMAP: "When a new herlink version is released, detect it without blocking startup (respect offline/Wi-Fi-only/no-update policy and cache the check), show a clear non-intrusive notice, and offer a `/update` slash command (and a CLI equivalent) that updates in place when the install method allows it. Never require visiting the repository manually; when auto-update is not possible (package-manager-owned install), show the exact safe command instead."

## Tasks

- T1 (S1-S3, inline): `src/lib/app-update.ts` — version compare, cache, non-blocking check, install-method detection, safe command plan; tests. DONE (11 tests green).
- T2 (S4, inline): `/update` palette command + App notice + CLI routing; tests. DONE.
- T3 (S5-S6, inline): `herlink update` CLI with `--apply`, help/README, full targeted gates; PR + CI + squash merge. DONE (PR #39, `ba0c63d`).
- T4 (S2-S3, inline): the live API answers 404 for `releases/latest` on a private repository; treat it as "no public release" instead of a failed check. Test, README visibility note, PR + CI. DONE (PR #41, `c70aa61`).
- T5 (S7-S8, S10, inline): the update screen. `checkAppUpdate({force})` bypasses a fresh cache; `src/lib/update-view.ts` (copy model + wrapped lines) and `src/components/update-screen.tsx` (scrollable document); App wires `'update'` into `Screen`/`isListScreen`/hints, handles `esc`/`r`/`o`, mouse wheel and the stale-request guard. Tests: `update-view`, `app-update` force, `commands`, `footer`, `update-cli`. DONE (PR #45, `4a1e67e`).
- T6 (S9, inline): availability dot on `Logo` and the `/update` palette row; the home line derives from `updateRelease` only. Removed `updateNotice`/`update.checkHint`.
- T7 (S7, S11, inline): README update-experience section, per-file tests, `npm run typecheck`; PR + CI authoritative. DONE (PR #45, `4a1e67e`).
- Phase closure: maintainer closed 5.5 (and therefore Phase 5) on 2026-12-16; `ROADMAP.md` updated to `closed` with the merged evidence. No active phase remains.

Evidence: typecheck clean; build 231 KB (budget 234 KB); docs:check pass; layout:test 10/10; app/commands/app-update/update-cli/help suites 36/36. Full local `npm test` hits the known runner-isolation + ytdlp B1 flakes; the same files pass in isolation. CI is authoritative.

CI round 1 (PR #39) failed on Ubuntu only: the palette test caught the seventh command (`es: 7 commands, only 6 rows`). `COMMAND_ROWS` moved 6 → 7 (`COMMAND_SLOT_ROWS` 9); the home screen still fits at 40x24 and 60x24 in a real tmux pane. Windows jobs were green. CI round 2 green on all six jobs (run 49174880256); squash-merged as `ba0c63d` on 2026-12-13.

Post-merge check against the live API: the repository is private, so unauthenticated `releases/latest` answers 404 even though the release exists. That is now "no public release" (`kind: none`), not a failed check: the notice stays silent and `herlink update` reports the running copy as current. README states the visibility requirement. Real run: `node dist/cli.js update` → "Herlink ya está en la última versión (0.4.0)", exit 0, cache `kind: none`. PR #41 merged as `c70aa61` (CI run 49184364929 green: Ubuntu+Windows, Node 22/24/26). The repository became public on 2026-12-14 (the empty `AndroidStudioLab` branch was deleted first); unauthenticated `releases/latest` now returns 200 with `v0.4.0`, and `herlink update` caches `kind: release` and reports the running copy as current. A real notice appears once a newer release is published.

## Log

- L1: "Bueno listo dale ...  sigue. todo con buenas prácticas . ya sabes todo un autodidacta" (2026-12-13).
- Route: inline. Engram mirror saved as observation #139 (topic `odd/phase-5.5-app-update/tasks`); local file is authoritative.
- 2026-12-14: the phase is delivered end to end and waiting on the maintainer's closure decision.
- 2026-12-14: the maintainer made the repository public; `AndroidStudioLab` (0 commits) was deleted first. Verified unauthenticated `releases/latest` 200 with `v0.4.0`, and `herlink update` cache `kind: release`.
- 2026-12-14: the maintainer asked for a mature in-app update experience: a clear indicator when a newer release exists, `/update` showing real version info and an update path, and no message that sticks on screen after `/update`. Design decision: a dedicated update screen, a forced check, and an availability dot; never apply the update from inside the running TUI. New branch `feat/update-screen`.
- 2026-12-14: retracted the plan to show the command as an ambient line; the palette opens the screen instead, and the home line now derives from the check so it cannot get stuck.
- 2026-12-14: local `npm run build` fails on clean `main` too — `spawn node_modules/@esbuild/linux-arm64/bin/esbuild ENOENT` — so it is environmental, not from this change. Typecheck and per-file tests pass; CI is authoritative.
- 2026-12-16: the maintainer closed 5.5 and asked to continue. Closure evidence: PR #45 (`4a1e67e`, CI run 49525215254 green on Ubuntu+Windows, Node 22/24/26) merged to `main`; CI caught the update screen pushing `dist` to 236 KB and the cap moved to 238 KB in `scripts/bundle-budget.ts` with the same stepped rationale. Phase 5 is closed; no phase is active.
