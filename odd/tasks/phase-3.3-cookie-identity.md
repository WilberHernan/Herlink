# Phase 3.3 — Cookie identity

Branch: `feat/3.3-cookie-identity` · Base: `5fd367a` · Delivery: work-unit commits on the feature branch, then one PR to `main` · Runner: `node node_modules/tsx/dist/cli.mjs --test "<file>"` file by file in this container.

## Specs

S1 — ROADMAP.md, verbatim: "- **3.3 Cookie identity.** Store and send the user agent alongside the jar; one access object for probe and download."

S2 — Maintainer's authorization, verbatim: "Sí bueno Una sugerencia pues ya o sea el hecho es que no se sienta como que tú me ayudes sino como que el proyecto sea real y Maduro que pues sea independiente y buenos cómics me entiendes simplemente eso que sea muy mío valeY no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale simplemente da sugerencia si quieres agregar agregas la regla en agents.md y yay luego pues ya continuaba y arranca con el 3.3 y ya el cierre ya cerramos este y comenzamos con el otro vale"

S3 — Maintainer's rule for written work, verbatim: "no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale"

S4 — Acceptance: the user agent travels with the cookie jar through one access object used by both probe and download; existing cookie behaviour, cache identity, redaction and help copy keep working.

## Tasks

T1 — S1, S4: map the access flow and write the RED tests for the shared object and the user-agent threading. Route: inline.
T2 — S1: implement the access object, wire probe and download, update the cache identity. Route: inline.
T3 — S2, S3, S4: update help, i18n, README, ROADMAP and AGENTS.md; run all checks and open the PR. Route: inline.

## Log

L1 — Maintainer closes Phase 3.2 and authorizes Phase 3.3, verbatim: "Sí bueno Una sugerencia pues ya o sea el hecho es que no se sienta como que tú me ayudes sino como que el proyecto sea real y Maduro que pues sea independiente y buenos cómics me entiendes simplemente eso que sea muy mío valeY no como siempre hablando en tercera persona o algo así que tenga que ver con Inteligencia artificial sino algo como Haz comes como si yo los hubiera hecho yo los hubiera desarrollado entonces en primera persona vale simplemente da sugerencia si quieres agregar agregas la regla en agents.md y yay luego pues ya continuaba y arranca con el 3.3 y ya el cierre ya cerramos este y comenzamos con el otro vale"

L2 — Phase 3.2 is closed by the maintainer. Its work was published to `main` through PR #7 and PR #8, with Node 22, 24 and 26 green on both pull requests and on the pushes to `main`.

L3 — I added the first-person ownership rule to `AGENTS.md`. It applies to commit bodies, pull request descriptions and documentation; commit subjects stay in the repository's imperative Conventional Commit form.
