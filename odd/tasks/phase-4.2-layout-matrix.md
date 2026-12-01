# Phase 4.2 — Layout matrix
Branch: feat/4.2-layout-matrix · Base: eceac0d · Delivery: work-unit commits on the feature branch; merging and PR remain the maintainer's decisions · Runner: `node --import tsx --test "<file>"` file by file in this container; canonical `npm run verify` runs in CI on Node 22, 24 and 26.

## Specs

S1 — ROADMAP.md, verbatim: "- **4.2 Layout matrix.** tmux at 40×24, 60×24, 84×30 and 84×44; assert the footer and keys are present and not overflowing."

S2 — AGENTS.md, verbatim: "Layout and vertical positioning were checked in a real terminal (`tmux new-session -d ...`, then `tmux capture-pane -p`), because the test renderer cannot see them."

S3 — Maintainer's answer to the Phase 4 decision question, verbatim: "Merge + cerrar 4.1 + arrancar 4.2 (recomendado)". Phase 4.1 is closed by the maintainer; PR #16 was merged to `main` as `eceac0d` on 2026-11-25 with CI green on Node 22, 24 and 26.

S4 — AGENTS.md, verbatim: "search the internet before deciding. Memory is a hint, never a source." and "Record the sources and what changed your decision in Engram (`mem_save`) before writing code."

S5 — Acceptance: a repeatable check covers 40×24, 60×24, 84×30 and 84×44 in real tmux panes; for each size it asserts that the footer is on one line, that its keys and labels are present, that no pane line exceeds the width, and that no expected key is silently dropped; the check ships with a RED test observed before implementation; `docs/PROJECT.md` and `ROADMAP.md` record the command and the observed result; the existing gates keep working; nothing under `android/` is touched.

## Tasks

T1 — S1, S3, S4, S5: primary-source research on tmux sizing/capture and Ink terminal dimensions; write a RED test for the pure pane-assertion helpers. Route: inline. Status: done; RED observed as `ERR_MODULE_NOT_FOUND`, GREEN observed with 10/10 tests.

T2 — S1, S5: implement the layout-matrix checker and its documented command; keep the pure assertions exported and tested. Route: inline. Status: done; explicit visible-range capture and isolated home added after real-pane evidence, each with a regression test.

T3 — S1, S2, S5: run real tmux captures at all four sizes, fix any defect found, update ROADMAP and the project docs, run the applicable gates, commit and push. Route: inline. Status: done; CI run 46553243565 passed on Node 22.x, 24.x and 26.x at head `2d7d38f`.

## Log

L1 — Maintainer's request, verbatim: "bueno Entonces dime qué sigueentonces no sé Dime qué sigue por favor o si falta algo si ya terminamos todo".

L2 — Maintainer's authorization, verbatim: "Merge + cerrar 4.1 + arrancar 4.2 (recomendado)". I read this as: merge PR #16, mark Phase 4.1 closed by the maintainer, and start only subphase 4.2 Layout matrix. Later subphases and the Android line remain out of scope.

L3 — State at the start of 4.2: PR #16 was merged as `eceac0d` (2026-11-25 16:32 UTC) with Node 22.x, 24.x and 26.x all passing on run 45423277198; local `main` was still at `e426ffb` and `origin/main` at `eceac0d`; branch `feat/4.2-layout-matrix` was created from `origin/main` with a clean worktree.

L4 — Research recorded before code: the tmux 3.7c `new-session` manual documents `-d`, `-x width`, `-y height` and `-e VARIABLE=value` for a detached session of an exact size (https://libtmux.org/en/tmux/latest/manual/new-session/); the `capture-pane` manual documents `-p` for stdout, `-t` for the target pane, `-S`/`-E` for the line range and `-N` for trailing spaces (https://libtmux.org/en/tmux/latest/manual/capture-pane/); `resize-window` documents absolute `-x`/`-y` sizing (https://libtmux.org/en/tmux/latest/manual/resize-window/). Ink's `useWindowSize()` initializes from `stdout.columns`/`stdout.rows`, subscribes to `resize`, and falls back to 80×24 (https://github.com/vadimdemedes/ink/blob/master/_autodocs/api-reference/hooks-measurement.md). These are why the checker creates one detached tmux session per size instead of resizing an attached client, and why it captures the visible pane with `-p`.

L5 — Delivery plan: one work unit for the pure assertions with their RED/GREEN evidence, then one work unit for the tmux runner, docs and roadmap. Phase 4 stays active after 4.2; only the maintainer can close it.

L6 — The checker uses one detached tmux session per size (`new-session -d -x W -y H`) and captures the visible pane with `capture-pane -p`, instead of resizing an attached client. `expectedFooter(width)` derives the expected rows through the app's own `footerHints` and `fitShortcuts`, so the check follows the same narrowing rule the UI uses instead of hardcoding a footer that rots. The pure assertions accept synthetic panes and are the part that can be tested in CI; the tmux runner stays a local command because CI cannot promise tmux.

L7 — After the docs were written the container's exec layer degraded further: `node`, `git`, `tmux`, `ls` and even `sleep` began returning ENOENT or `CANNOT LINK EXECUTABLE ... libz2accept.so` intermittently, then consistently. No local RED/GREEN, typecheck, build, tmux capture, commit or push has been observed since that point, so none is claimed. The next step is to retry those checks in a healthy shell; CI on the pushed branch remains the authoritative verdict.

L8 — Partial recovery was observed: `node --version` printed `v26.13.1`, and compiling the same sources with `node node_modules/typescript/bin/tsc -p <tmp config>` exited 0. The eight `layout-matrix.test.ts` cases then passed (`pass 8`, `fail 0`) when run from that compiled output with `node --test --test-isolation=none`. That is the GREEN for T1/T2, not a substitute for `npm test`, `npm run typecheck` or `npm run build`: `tsx` cannot start because its esbuild binary is ENOENT under the emulator, and tsup could not be started after repeated retries. No real tmux capture, commit or push was observed. T1 and T2 are implemented but not closed; T3 is blocked on a healthy shell.

L9 — On a later retry the shell worked long enough to observe a proper RED: with the compiled `layout-matrix.js` hidden, the compiled test failed with `ERR_MODULE_NOT_FOUND`; restoring it produced 8/8 green. A full file-by-file run of the 44 source test files gave 43 clean files and two failures in `src/lib/ytdlp.test.ts`, both caused by emulator paths (`spawn /tmp/.../fake-ytdlp ENOENT` and an unwritable cache fallback); the same file fails 40 tests on base `eceac0d`, so those are pre-existing environment failures, not a regression from this change. `npm run typecheck` exited 0; `npm test` and `npm run build` still fail only through tsx/esbuild IPC under the emulator.

L10 — A real tmux pane exposed two checker defects before any result could be trusted. First, `capture-pane -p` with no range returns an empty string in this tmux build; `-S 0 -E <rows-1>` returns the visible pane. Second, the maintainer's saved history adds `↑ historial` to the input footer, so the expected footer must be derived in an isolated `HOME` rather than read from the user's history. The checker now asks for the explicit visible range and gives each session a fresh temporary `HOME`; both behaviours have regression tests. The shell degraded again while recompiling, so the final GREEN and the four real captures were still pending at this point.

L11 — Recovery completed: `tsc -p <tmp config>` exited 0 and the compiled `layout-matrix.test.ts` passed 10/10 (`pass 10`, `fail 0`, exit 0). The real checker captured all four required sizes in tmux 3.8 and reported `40x24 (24 lines): ok`, `60x24 (24 lines): ok`, `84x30 (30 lines): ok`, `84x44 (44 lines): ok` with exit 0. `ROADMAP.md` now records 4.2 as implemented and verified, ready to close. `npm run typecheck` exited 0 again. Canonical `npm run docs:check`, `npm run layout:test`, `npm test` and `npm run build` remain blocked locally by the emulator's tsx/esbuild IPC failures (`mkdir /tmp`, `mkdir /root` ENOENT); CI is the authoritative verdict for those gates.

L12 — Committed the coherent unit as `feat: check the layout matrix in real terminals` and pushed it to `feat/4.2-layout-matrix`. The remote branch head was read back as the same commit that held this unit. Phase 4 stays open: `Phase 4.2 ready to close` is reported to the maintainer, and 4.3 does not start without the maintainer's explicit closure.

L13 — Opened PR #17 and its CI verdict was observed green: run 46553243565 completed `success` on the `pull_request` event, with Node 22.x, 24.x and 26.x all passing at head `2d7d38f`. Locally `npm run typecheck` exits 0; `npm test` and `npm run build` stay unobservable on this device because tsx and esbuild cannot start under the Z2Term emulator, whose syscall shim now also separates the shell's `/tmp` from the host tools'. Phase 4 remains open: `Phase 4.2 ready to close` is reported with the CI evidence, and 4.3 does not start until the maintainer closes 4.2. Merging PR #17 is the maintainer's decision.

L14 — The real matrix was wired into CI on Node 26, after `npm run verify` produces `dist/cli.js`; `ubuntu-latest` ships no tmux (verified in the runner image's published software list), so the job installs it. CI then failed every size with `footer is missing: the pane has no text`. The runner reports tmux 3.6, not the 3.4 assumed earlier. A temporary diagnostic step proved the pane process was alive but that plain, alternate and full captures were all blank. The first hypothesis — that the app's `?1049h` alternate screen needed `-a` — was wrong: locally a plain capture showed the full TUI while `-a` was blank. The actual cause is `CI=true`, inherited from GitHub Actions into the tmux session: Ink 7.1.1 resolves interactive mode as `!isInCi && stdout.isTTY`, and `is-in-ci` treats `CI=0`/`CI=false` as false but `CI=true` as true, so Ink defers the frame until unmount while the TUI waits for input. Local isolation reproduced it: `CI=true` blank, `GITHUB_ACTIONS=true` alone rendered, `CI=0` and `CI=false` rendered. The checker now sets `CI=0` and `CONTINUOUS_INTEGRATION=0` inside each pane and captures the normal visible range; the wrong `-a -q` fallback and the temporary CI diagnostic were removed. RED was observed on the updated assertions (8 pass, 2 fail with the exact flag diffs); GREEN and the fresh CI verdict are still pending.
