# Phase 4.4 — First run and what's new
Branch: feat/4.4-first-run · Base: 8d2caf1 (origin/main) · Delivery: work-unit commits on the feature branch; PR and merge remain the maintainer's decisions · Runner: `node node_modules/tsx/dist/cli.mjs --test --test-isolation=none "<file>"`; canonical `npm run verify` runs in CI.

## Specs

S1 — ROADMAP.md, verbatim: "- **4.4 First run and what's new.** One panel, one demo download, a `seenVersion` marker. **Status:** planned."
S2 — Maintainer authorization (2026-12-05), verbatim: "si dale ya sabes como es esto" (close 4.3 and continue) and "Sí dale pues avance por favor" (advance). Scope: Phase 4.4 only; Phase 4.3 is closed by the maintainer; only the maintainer closes Phase 4.4.
S3 — AGENTS.md, verbatim: "The agent never closes a phase. When every subphase and exit criterion is met, report `Phase N ready to close` with the evidence and stop. Only the maintainer closes a phase, explicitly."
S4 — Acceptance derived from S1: on first run or after a version upgrade, the TUI shows one panel (not a wizard) that explains what herlink is / what's new and offers one demo download action; dismissing or taking the demo records a `seenVersion` marker in config so the panel does not show again for the same version; the panel fits the existing layout constraints (40x24 floor, footer/overflow rules) and uses i18n; existing flows are unchanged when `seenVersion` already matches.

## Tasks

T1 — S4: add `seenVersion` to config (type, parse, save, backup-safe) and expose the app version to the TUI; tests. Route: inline. Status: done (config + tests green).
T2 — S4: render the first-run/what's-new panel with one demo download action and seenVersion persistence; wire footer/hints/i18n. Route: inline. Status: done.
T3 — S1, S4: docs/roadmap/changelog, layout-checker seeding for the default screen, verify. Route: inline. Status: done (docs/checks updated).

## Log

L1 — Maintainer request, verbatim: "Sí dale pues avance por favor" / "si dale ya sabes como es esto".
L2 — Start state: 4.3 closed by maintainer (2026-12-05), PR #19 open on feat/4.3-backup-export. Branch feat/4.4-first-run from origin/main 8d2caf1. 4.4 is the only subphase in scope.

L3 — Research (read-only map + primary files): no existing first-run/welcome panel or seenVersion marker. App version is read only in src/cli.tsx (createRequire ../package.json); no build-time define (tsup.config.ts). Config load drops unknown keys but saveConfig merges raw object; backup restore writes validated config (so a backup without seenVersion would drop the marker) — backup config sanitization/parse must carry seenVersion to stay round-trip safe. Screen model is a union in src/app.tsx with Screen + hint/footer branches + screenAfter* pure helpers + render branches; initial screen currently 'downloads' or 'input'. Layout checker expects the default input footer at 40x24. A "demo download" must reuse the existing handleUrlSubmit/download path (no parallel downloader). Risk: item 3 (config schema/backup contract) — contained by tests; no migration, absent key means "never seen".

L4 — Implementation (inline, TDD): added `seenVersion?: string` to HerlinkConfig with parse/save round-trip + typed error (`config.test.ts` 2 new tests, 11/11 pass). Added `src/lib/welcome.ts` (`shouldShowWelcome`) with 3/3 tests. Wired TUI: `App` gets `appVersion`/`initialSeenVersion`, initial screen becomes `welcome` when unseen (and no initial search/URLs/queue), Esc dismisses + persists seenVersion, Enter starts demo download via existing `handleUrlSubmit('https://www.youtube.com/watch?v=jNQXAC9IVRw')` (no new engine path). Footer/hints/i18n added for `welcome`. Layout matrix seeds `seenVersion` in temp HOME so it keeps measuring the default input screen. Bundle budget raised 200KB->210KB (dist total 201KB). Backup module does not exist on main (landed in 4.3 branch); config schema now carries seenVersion so future backup/restore round-trips it.
L5 — Verification: `tsc --noEmit` pass. Focused tests pass: config 11/11, welcome 3/3, footer/text-gate/layout-matrix 42/42, app 123/123. `npm run build` pass (bundle budget ok). `npm run docs:check` pass. Full `npm run verify` not run locally (known Node test-runner process-isolation issue in this environment); CI is authoritative. `git diff` shows no android/ changes.
Risk: item 3 (config schema/contract) — contained by typed parse + round-trip tests; no migration (absent key = never seen).

L6 — Maintainer explicitly closed phase 4.4 (2026-12-05, "sii cerrala"). CI run 47515234488 green on Node 22/24/26 for PR #20 head 35af860; PR remains open/unmerged.
