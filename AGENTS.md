# AGENTS.md

Herlink is a terminal video downloader for YouTube, X, Instagram, TikTok and
1,600+ sites, built on yt-dlp. Node.js, TypeScript, Ink/React, bundled with
tsup. The interface ships in Spanish (default) and English; code, comments, tests
and documentation are English.

## Commands

Run these from the repository root. They are the source of truth.

| Task | Command |
| --- | --- |
| Install | `npm ci` |
| Test | `npm test` |
| Typecheck | `npm run typecheck` |
| Build | `npm run build` |
| Run the build | `npm start` |
| Watch build | `npm run dev` |

Termux has no `/usr/bin/env`, so the scripts call local tools through `node`.
Keep the test glob quoted: an unquoted `src/**/*.test.ts` is expanded by `sh`
and silently skips the root-level test files.

## Definition of done

A change is finished only when all of this is true:

- [ ] `npm test`, `npm run typecheck`, and `npm run build` pass.
- [ ] The behaviour has a test that would fail without the change.
- [ ] Layout and vertical positioning were checked in a real terminal
      (`tmux new-session -d ...`, then `tmux capture-pane -p`), because the
      test renderer cannot see them.
- [ ] `git diff` contains only the intended change: no debug output, no
      temporary files, no unrequested refactors.
- [ ] The commit message follows the rules below.

## Research first

- Look it up before deciding: official documentation, source code, release
  notes, or upstream issues. Use Context7 for library APIs and Firecrawl for
  web research.
- Never guess when a documented answer exists. If no source is available, say
  so and propose how to verify it.
- Record non-obvious findings in Engram (`mem_save`) before writing code.

## Commits

- English, Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`,
  `docs:`, `chore:`.
- One logical change per commit. Subject in the imperative mood, no period,
  no emoji, no "we".
- Describe the change and its effect, never the session or the process.

Good:

- `fix: keep the downloaded filename visible in long paths`
- `fix: show the shortcuts on terminals shorter than 33 rows`
- `docs: add the engineering rules`

Bad:

- `fix: improve the done screen`
- `update files`
- `here we fixed the truncation`

## Code conventions

- TypeScript strict. Follow the patterns already in `src/`; do not introduce a
  second way to do the same thing.
- Identifiers, comments, tests, and documentation are English.
- User-facing copy lives in `src/lib/i18n.ts`, one key per locale. Spanish is the
  product's voice (rioplatense) and the default; English must read naturally, not
  as a literal translation. Never hardcode interface copy at a call site.
- Prefer small, named functions over clever expressions. Comments explain why,
  not what.
- Do not leave `TODO`, `FIXME`, dead code, or commented-out code.

## Tools

- Load the relevant skill from the registry before a non-trivial task.
- Search Engram before work that may already exist; save decisions, bug fixes,
  and discoveries after.
- Use the MCPs for documentation and research instead of memory.

## Safety and scope

- Change only what the request needs. No drive-by refactors, no new
  dependencies without a reason.
- Never commit secrets, cookies, tokens, or signing material.
- Do not weaken tests, skip hooks, or use `--no-verify` to make a change pass.

## When in doubt

Ask one precise question and stop. Do not invent product decisions.
