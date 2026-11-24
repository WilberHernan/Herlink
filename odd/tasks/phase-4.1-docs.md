# Phase 4.1 — Docs
Branch: feat/4.1-docs · Base: e426ffb · Delivery: work-unit commits on the feature branch; merging and PR remain the maintainer's decisions · Runner: `node --import tsx --test "<file>"` file by file in this container; canonical `npm run verify` runs in CI on Node 22, 24 and 26.

## Specs

S1 — ROADMAP.md, verbatim: "- **4.1 Docs.** `docs/guide.md`, `docs/faq.md`, `docs/configuration.md`, linked from README, with link validation."

S2 — Maintainer's answer to the Phase 4 authorization question, verbatim: "si uno continúa porque es que la verdad yo creo que faltan cosas Además de que ya sabes del proyecto que es como del que estamos cogiendo información Se llama h a zlh a Z e l ya sabes entoncespues ese es el proyecto que estamos con tu referencia no y pues debe quedar mejor que ese entoncesbueno y también pues corrige cualquier cosa que vaya apareciendo Ya sabes todo autodidacta y vas guardando todos tus errores para que no los vuelvas a cometer ya sabes yo averiguar todo el internet y utilizar todos mis mcpY sí Más que todo eso"

S3 — AGENTS.md, verbatim: "search the internet before deciding. Memory is a hint, never a source." and "Record the sources and what changed your decision in Engram (`mem_save`) before writing code."

S4 — AGENTS.md, verbatim: "The agent never closes a phase. When every subphase and exit criterion is met, report `Phase N ready to close` with the evidence and stop. Only the maintainer closes a phase, explicitly."

S5 — Acceptance: `docs/guide.md`, `docs/faq.md` and `docs/configuration.md` exist and describe only behavior that the current source implements; README links to all three; a link validator fails on a missing file or a missing heading anchor, ships with a RED test, and is run from a documented command; README, ROADMAP and Engram reflect the new subphase state; the existing gates and flags keep working.

## Tasks

T1 — S1, S3, S5: primary-source research and a RED test for relative-file and heading-anchor validation. Route: inline. Status: done — RED observed as `ERR_MODULE_NOT_FOUND` for the missing validator, then 7/7 GREEN with `node --import tsx --test src/lib/markdown-links.test.ts`.
T2 — S1, S5: implement the validator and its documented `docs:check` test command. Route: inline. Status: done — pure validator in `src/lib/markdown-links.ts`, repository link test in `scripts/check-links.test.ts` with a non-vacuous link-count assertion; repository-wide CLI probe was killed at 60s with no output in this container and is not shipped.
T3 — S1, S2, S5: write the three docs, link them from README, fix any stale statements found on the way, update ROADMAP and CHANGELOG, run all gates, commit and push. Route: inline. Status: committed on `feat/4.1-docs` as the current HEAD (`docs: add guide, FAQ and configuration reference with link validation`); push blocked by the container (broken `git-remote-https` linkage and intermittent DNS), not by the work.

## Log

L1 — Maintainer's request, verbatim: "Bueno pero según el roadmap Qué es lo siguiente que sigue porque no sé O sea ya terminamos con todos los todos los pasos con todos los secciones".

L2 — Maintainer's authorization, verbatim: "si uno continúa porque es que la verdad yo creo que faltan cosas Además de que ya sabes del proyecto que es como del que estamos cogiendo información Se llama h a zlh a Z e l ya sabes entoncespues ese es el proyecto que estamos con tu referencia no y pues debe quedar mejor que ese entoncesbueno y también pues corrige cualquier cosa que vaya apareciendo Ya sabes todo autodidacta y vas guardando todos tus errores para que no los vuelvas a cometer ya sabes yo averiguar todo el internet y utilizar todos mis mcpY sí Más que todo eso"

L3 — I read this as authorization to start Phase 4 with 4.1 Docs only, using primary-source research and the available MCPs, correcting real defects found on the way, and recording mistakes so they do not repeat. The reference project is Hazel, named in Engram and studied in `docs/ideas.md`; its code and copy are never used.

L4 — Research recorded before code: GitHub Docs on READMEs and basic writing syntax confirm relative links, heading anchors and `docs/` for long-form documentation; Node.js `fs`/`path` docs confirm `readdir`, `stat` and `resolve` semantics for a dependency-free checker. More primary-source checks will be recorded here as the docs are written.

L5 — Delivery plan: one work unit for the validator with its RED test, then one work unit for the docs and status updates. Phase 4 stays active after 4.1; only the maintainer can close it.

L6 — Primary source checked for the bot-check wording: Chromium's 2024-07-30 security post says Chrome 127 introduced Windows app-bound encryption for cookies, so the docs now say another application cannot decrypt a copied jar instead of claiming the key is bound to the running browser process. Source: https://raw.githubusercontent.com/chromium/chrome.security/main/_posts/2024-07-30-improving-security-of-chrome-cookies-on.md

L7 — The container's shell is intermittently unable to spawn `/usr/bin/bash` or open its output file, and a direct `node --import tsx scripts/check-links.ts` produced no output before being killed at 60s. The shipped command is a `node:test` file run through `node node_modules/tsx/dist/cli.mjs --test`, matching the repository's Termux-safe convention and avoiding an unused CLI script. The environment class already had an Engram artifact under `environment/verification-runtime`; it was updated with these symptoms and the prevention link.

L8 — Open items carried forward, none started: (1) re-run `npm test`, `npm run typecheck`, `npm run build` and `npm run docs:check` in a healthy shell before merging — this container's npm fails with ENOENT on the existing package.json and the shell daemon stopped mid-run, so no full-gate PASS is claimed; (2) native review status and assessment could not be read because the `gentle-ai` binary disappeared between calls, so no review outcome is claimed; (3) `docs:check` deliberately covers relative file targets and heading anchors only; external URLs, image assets and raw HTML `src` values remain outside its scope; (4) 4.2 Layout matrix, 4.3 Backup/export, 4.4 First run and what's new, and 4.5 Settings search stay planned until the maintainer closes 4.1 and authorizes the next subphase.

L9 — Real defect found and fixed during verification: the repository collector in `scripts/check-links.test.ts` had been narrowed to a fixed root-file list plus three directories, so a valid link from README to the root-level `LICENSE` was reported as a missing file. Restored a recursive walk that skips only `.git`, `.codegraph`, `.opencode`, `dist` and `node_modules`, reading content only for `.md` files and recording the other files as present with null content. This keeps non-Markdown link targets such as `LICENSE` resolvable while staying fast.

L10 — Verification observed while the filesystem cooperated, using `tsc` to compile the pure validator and `node --test --test-isolation=none` to run it, bypassing the broken tsx/esbuild and subprocess spawn in this container: validator unit tests 7/7 PASS; the repository collector found 135 files and 51 local links with 0 issues, so all links and heading anchors resolve and the non-vacuous assertion holds; `npm run typecheck` exit 0; direct `tsup` build exit 0 and bundle budget exit 0 (entry 14 KB, largest chunk 60 KB, total 199 KB); `git diff --check` exit 0 with no output. The full `npm test` suite and `npm run docs:check` through tsx could not complete here because the runner spawns `/usr/bin/node` and the container returns ENOENT for that spawn and for esbuild, so no full-suite PASS is claimed from this container.

L11 — Container quirk recorded so it is not mistaken for a code defect: `fs.readFile` with an absolute path returns ENOENT even when `fs.statSync`/`existsSync` on the same path report success, while a cwd-relative path reads fine; binaries such as `node`, `git` and `esbuild` appear and disappear between shell invocations. The shipped `docs:check` uses absolute paths from `import.meta.url` and the repository's existing tsx runner, which are correct in a healthy CI environment; the local verification mirrored the same logic with cwd-relative paths to work around the overlay.

L12 — The full suite cannot be observed in this container even after compiling every `src` file with `tsc --strict` and running the 46 compiled test files with `node --test --test-isolation=none`: all 490 discovered tests fail in setup because `mkdtemp` returns ENOENT, and the canonical `npm test` cannot read the existing `package.json`. This affects untouched pre-existing tests identically, so it is environmental; no full-suite PASS is claimed here.

L13 — Work unit committed on `feat/4.1-docs` as the current HEAD (`docs: add guide, FAQ and configuration reference with link validation`, 13 files, 733 insertions, 25 deletions). Push to `origin` failed after repeated attempts with `fatal: unable to find remote helper for 'https'`, `fatal: 'remote-https' appears to be a git command, but we were not able to execute it`, and `Could not resolve host: github.com`, while plain `curl` to github.com returned 200 and `gh auth status` succeeded. The push is blocked by the container's broken git transport, not by the work; the commit is local and intact. A temporary `/etc/hosts` entry used while probing was removed.
