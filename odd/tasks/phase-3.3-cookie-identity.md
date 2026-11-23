# Phase 3.3 — Cookie identity

Branch: `feat/3.3-cookie-identity` · Base: `5fd367a` · Delivery: work-unit commits on the feature branch, then one PR to `main` · Runner: `TMPDIR=/root/MisProyectos/.herlink-scratch node --import tsx --test --test-isolation=none "<file>"` in this container; the default tsx IPC path under `/tmp` is wiped between commands here.

## Specs

S1 — ROADMAP.md, verbatim: "- **3.3 Cookie identity.** Store and send the user agent alongside the jar; one access object for probe and download."

S2 — Maintainer's authorization, verbatim: "Sí bueno Una sugerencia pues ya o sea el hecho es que no se sienta como que tú me ayudes sino como que el proyecto sea real y Maduro que pues sea independiente y buenos cómics me entiendes simplemente eso que sea muy mío valeY no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale simplemente da sugerencia si quieres agregar agregas la regla en agents.md y yay luego pues ya continuaba y arranca con el 3.3 y ya el cierre ya cerramos este y comenzamos con el otro vale"

S3 — Maintainer's rule for written work, verbatim: "no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale"

S4 — Acceptance: the user agent travels with the cookie jar through one access object used by both probe and download; existing cookie behaviour, cache identity, redaction and help copy keep working.

## Tasks

T1 — S1, S4: map the access flow and write the RED tests for the shared object and the user-agent threading. Route: inline. Status: done.
T2 — S1: implement the access object, wire probe and download, update the cache identity. Route: inline. Status: done.
T3 — S2, S3, S4: update help, i18n, README, ROADMAP; run all checks and open the PR. Route: inline. Status: in progress.

## Log

L1 — Maintainer closes Phase 3.2 and authorizes Phase 3.3, verbatim: "Sí bueno Una sugerencia pues ya o sea el hecho es que no se sienta como que tú me ayudes sino como que el proyecto sea real y Maduro que pues sea independiente y buenos cómics me entiendes simplemente eso que sea muy mío valeY no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale simplemente da sugerencia si quieres agregar agregas la regla en agents.md y yay luego pues ya continuaba y arranca con el 3.3 y ya el cierre ya cerramos este y comenzamos con el otro vale"

L2 — Phase 3.2 is closed by the maintainer. Its work was published to `main` through PR #7 and PR #8, with Node 22, 24 and 26 green on both pull requests and on the pushes to `main`.

L3 — I added the first-person ownership rule to `AGENTS.md`. It applies to commit bodies, pull request descriptions and documentation; commit subjects stay in the repository's imperative Conventional Commit form.

L4 — Research on yt-dlp primary sources settled four decisions before any code: a jar and its User-Agent are one identity and need one access object; `--user-agent UA` is a deprecated alias of `--add-headers "User-Agent:UA"`, so I emit the current form; the flag wins over config and an explicit `--arg` lands last; only `userAgent` is saved in config, with cookies left unpersisted and redacted. Source: yt-dlp README (`--cookies`, `--cookies-from-browser`), FAQ (matching User-Agent for exported cookies) and option list (the alias).

L5 — RED observed in `read-cache.test.ts`, `config.test.ts`, `args.test.ts` and `ytdlp.test.ts` before implementation. The access object then threaded through `probe()` and `download()`; `userAgent` entered the read-cache key, config validation, flag parsing and both TUI/scriptable entry points. T1 and T2 are done.

L6 — GREEN evidence on the final working tree: `node node_modules/typescript/bin/tsc --noEmit` clean; `args.test.ts` + `config.test.ts` 64/64; the shared-access and bot-check tests in `ytdlp.test.ts` pass; the access-threading tests in `queue.test.ts` pass; `read-cache.test.ts` 6/6. The container deleted `/tmp` and later `/usr/bin/sh` plus the esbuild binary mid-session, so the canonical `npm run build` and the full multi-file suite cannot complete locally; those run in CI on Node 22, 24 and 26 before merge. Risk: none (additive flag; the access object replaces two parallel parameters with one; no persisted format, security, public API, concurrency, CI or deploy change).

L7 — Documentation updated in `README.md` and `ROADMAP.md`: `--user-agent <ua>`, the saved `userAgent` key, the override order, the User-Agent in the cache key, 3.2 marked closed and 3.3 recorded with its design and verification. Help copy added in both locales.

L8 — Committed `75755c1 feat: send the user agent with the cookie jar` (access object, threading, cache identity, tests) and `4d20ec1 docs: record the 3.3 cookie identity work` (README, roadmap, phase document), then pushed `feat/3.3-cookie-identity`. Opened PR #9 to `main` with the maintainer's authorization. CI ran `npm run verify` green on all three supported lines: Node 22.x (43s), 24.x (39s) and 26.x (53s). Updated the roadmap verification line with the CI result. Next: report Phase 3.3 ready to close and stop; 3.4 starts only when the maintainer closes 3.3 explicitly.
