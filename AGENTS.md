# Engineering Rules

These rules apply to every change in this repository.

## Research first

- Before changing behaviour, look it up: official documentation, source code, release notes, or upstream issues. Never decide from intuition, memory, or trial and error when a documented answer exists.
- Use the available MCP tools (Context7, Firecrawl) for library documentation and web research.
- Record non-obvious findings in Engram before writing code.

## Verify before you commit

- Never commit unverified work. A change is complete only when all of these pass:
  - `npm test`
  - `npm run typecheck`
  - `npm run build`
- Every behaviour change needs a test that fails without it. Add the test together with the fix.
- The test renderer cannot see vertical layout. Verify layout and positioning in a real terminal (a tmux session with `capture-pane` works) before claiming they are fixed.
- Keep temporary files, downloads, and debug output out of the repository.

## Commits

- English, Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`.
- One logical change per commit.
- Describe the change and its effect. Do not narrate the process or the session:
  - Good: `fix: keep the downloaded filename visible in long paths`
  - Bad: `fix: improve the done screen`, `here we fixed the truncation`, `update files`
- No AI attribution, no co-authors, no filler.

## Use the tooling

- Load the relevant skills from the registry before starting.
- Search Engram before work that may have been done before; save decisions, bug fixes, and discoveries after.
- Prefer documented library APIs through the MCPs over memory.

## Scope

- Change only what the request needs. No drive-by refactors, no unrequested features, no leftover dead code.
- Act like a senior: read the surrounding code, keep the diff small, and leave the repository cleaner than you found it.

## Language

- Code, identifiers, comments, tests, commit messages, and documentation are English.
- User-facing interface copy keeps the product's existing Spanish (rioplatense) voice.

## Tooling note (Termux)

- npm scripts invoke local tools through `node` because Termux has no `/usr/bin/env`.
- Keep the test glob quoted so the runner sees every test file, including the root-level ones.
