# AGENTS.md

Herlink is a terminal video downloader for YouTube, X, Instagram, TikTok and
1,600+ sites, built on yt-dlp. Node.js, TypeScript, Ink/React, bundled with
tsup. The interface ships in Spanish (default) and English; code, comments, tests
and documentation are English.

This is the only rules file for the project. It also carries the workspace
discipline, because a second contract in a parent directory is how two rules
files end up disagreeing.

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

## Verification in this workspace

This checkout runs Arch Linux ARM inside Z2Term's z2root engine on an Android
kernel, not on a native Arch host. The ptrace-based emulation intermittently
returns ENOENT for paths that exist (`mkdir /tmp`, `fs.readFile`, `spawn sh`,
`spawn /tmp/...`), so `npm test`, `npm run docs:check` and git pushes can fail
here for reasons unrelated to the code. There is no missing dependency to
install; the faithful chroot engine needs a rooted device.

Do not call a red gate here a product regression. Re-run it in CI or a native
shell before changing code. For a local approximation, run one test file at a
time with `node --import tsx --test --test-isolation=none <file>`; tests that
spawn a helper binary from `/tmp` still fail under the emulator.

## Definition of done

A change is finished only when all of this is true:

- [ ] The relevant gates pass on the exact state being shipped: `npm test`,
      `npm run typecheck`, `npm run build`, and `npm run docs:check` when docs
      changed (or `npm run verify` for the full gate).
- [ ] The behaviour has a test that would fail without the change, unless the
      change is docs-only or has no meaningful runnable test (explain the
      exception).
- [ ] Layout and vertical positioning were checked in a real terminal
      (`tmux new-session -d ...`, then `tmux capture-pane -p`) when the TUI
      layout changed, because the test renderer cannot see it. `npm run layout:check`
      covers the four supported sizes.
- [ ] `git diff` contains only the intended change: no debug output, no
      temporary files, no secrets, no unrequested refactors.
- [ ] The commit is one coherent unit with a Conventional Commit message, written
      only after the checks above were observed. A red state is never pushed.

## Phased improvement plan (mandatory)

The plan lives in `ROADMAP.md`. Work proceeds one phase at a time.

- `ROADMAP.md` is the source of truth for phase scope, subphases, status and
  acceptance criteria. Read it before starting any improvement work.
- Only one phase is active. Do not start a later phase while the current one is
  open, except for a blocking fix the current phase needs.
- Implement subphases in order unless a dependency or a blocker forces another
  order. Each subphase ships with a test that fails without it.
- **The agent never closes a phase.** When every subphase and exit criterion is
  met, report `Phase N ready to close` with the evidence and stop. Only the
  maintainer closes a phase, explicitly. Until then the phase stays open and may
  absorb more improvements, reorder work or change scope.
- A later phase never starts because the current one "looks done"; it starts
  because the maintainer closed it.
- Update the subphase status and evidence in `ROADMAP.md` in the same unit of
  work that completes it, and save the state to Engram (`herlink/roadmap`).
- The maintainer decides when work ships. Default flow (by team criterion,
  without re-enabling main protection): short branch -> local build/test green
  -> one coherent commit -> push branch -> PR -> CI green (Node 22/24/26) ->
  squash merge to `main`. This keeps PR number + GitHub-verified merge on main.
  No pileup of PRs: one coherent change = one small PR.

## Research first

Research is part of every non-trivial task, not a preamble to it. The rule is
literal: **search the internet before deciding.** Memory is a hint, never a
source. Do not rely on guesswork when a primary source, docs, or a real check can
confirm it.

- Look it up before diagnosing, designing, or changing behaviour: official
  documentation, source code, release notes, upstream issues, and how mature
  projects solve it. Use Context7 for library APIs and Firecrawl for web
  research.
- Read more than one source and compare them. Copying the first answer is how a
  project inherits someone else's mistake.
- Prefer primary sources: the project's own docs, its repository, its release
  notes, its issue tracker. A blog post is a lead; the source is the evidence.
- Check the date and the version. An answer that was right for Node 18 is not
  automatically right for Node 26. State the version the claim applies to.
- Research performance before guessing: measure, benchmark, read how the runtime
  and the library actually work, then optimise the measured hot path.
- Produce evidence, not vibes: a link, a code path, a released version, a
  reproduced command. "I think" is not an answer.
- Never guess when a documented answer exists. If no source is available, say so,
  mark the assumption, and propose how to verify it before writing code.
- Record the sources and what changed your decision in Engram (`mem_save`) before
  writing code.

### Stay at the frontier

Herlink aims to be the best terminal downloader it can be: not the first one,
the one whose decisions hold up years later. That is a discipline, not a slogan.

- Be self-taught. When the answer is in the docs, source, or a reproduced
  command, find it instead of asking. Treat "I think" as a prompt to go read.
- Re-check the latest stable release and changelog of every dependency the
  change touches (Node, yt-dlp, ffmpeg, Ink, tsup, TypeScript) before relying
  on remembered behaviour. Prefer what is current and supported; record the
  version a claim applies to.
- Study mature projects in the same space — downloaders, terminal UIs, media
  tools — for product and engineering decisions: CLI shape, failure handling,
  concurrency, packaging, tests. Take the decision and reimplement it cleanly;
  never copy code across licenses (see `docs/ideas.md`).
- Evaluate alternatives before committing to one. When a capability suggests a
  second language, a native helper, or another runtime/tool, weigh what it buys
  (startup, throughput, binary size, platform reach) against what it costs
  (install, cross-platform CI, Termux, Windows, maintenance). Adopt it only
  when the measured benefit beats the added moving parts; a new language is a
  deliberate architectural decision, never novelty.
- Prototype and measure the risky option when the tradeoff is close, then keep
  the simpler design that meets the goal. Record what was rejected and why in
  Engram and, for durable decisions, in `ROADMAP.md`.
- Prefer the strongest solution with the fewest moving parts. Everything in
  `main` should be defensible line by line; "it works" is the floor, not the
  bar.

## Product direction (non-negotiable)

- **One download, one file.** A finished download is a single merged container
  with cover art, metadata, chapters and subtitles *inside* it. No loose
  `.jpg`, `.vtt`, `.m4a` or `.part` beside it unless the user explicitly asks
  for sidecars. If ffmpeg is missing, say so before starting, not after.
- **Fast is a feature.** Startup, first render, paste-to-picker and
  picker-to-download are measured. No synchronous work at module load, no
  blocking scan of the filesystem, no re-probing what is already cached.
- **The terminal is the product.** Keyboard-first, mouse optional, honest about
  width and height, and usable on a phone keyboard in Termux.
- **Everything is documented.** Decisions go to `ROADMAP.md` and Engram; the
  user-facing behaviour goes to the README; the reasoning goes in the code
  comment only where the code cannot explain itself.

## Commits

The maintainer authorized the agent to write commits and push advances
(2026-11-23). Work until a unit is coherent, verify it, then commit it and push
it to the feature branch. Always ship progress, never fragments.

- English, Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`,
  `docs:`, `chore:`.
- One reason to exist per commit, not one file and not one edit. The test is a
  sentence without "and"; when a change is one unit (a file rewritten whole), one
  commit is the honest shape.
- Batch while a unit is still moving. Do not commit each fix, test, and copy
  tweak as they happen: one coherent advance is one commit, and the report says
  what shipped.
- Every commit must compile and pass `npm test` on its own. A split that leaves
  intermediate commits broken is not a split, it is a bisect trap.
- Do not split a change into fragments that cannot stand alone, and do not bundle
  unrelated concerns to reach a round number.
- Subject in the imperative mood, no period, no emoji, no "we", no AI
  attribution of any kind. The body explains why and what breaks without it; it
  never narrates the session.
- A diff above ~400 lines is a signal to ask whether to split, not to split
  automatically.
- Verify before every push: the relevant gates (`npm test`, `npm run typecheck`,
  `npm run build`, and docs/layout checks when affected) must pass on the exact
  state being pushed. Never push a red or unverified state.
- Default shipping flow: short branch, one small PR per coherent change, CI
  green, then squash merge to `main`. No direct push of unverified work; no PR
  pileups.

Good:

- `fix: keep the downloaded filename visible in long paths`
- `fix: show the shortcuts on terminals shorter than 33 rows`
- `docs: add the engineering rules`

Bad:

- `fix: improve the done screen`
- `update files`
- `here we fixed the truncation`

### Human voice in written work

Commit messages, pull request descriptions, roadmap notes, documentation and code
comments must read as if the maintainer wrote them about their own project. A comment
says what I fixed or why I keep a line, in first person; it never narrates the session,
the phase, a documentation update, or anything that exposes an assistant. Never get
ahead of the maintainer ("no te adelantes"): finish the agreed unit, then stop. Use first person
in prose and in commit bodies: "I checked free space before the download", not
"the agent verified..." or a passive "se actualizó". Commit subjects stay in the
repository's short imperative Conventional Commit form. Describe the change and
why it matters. Never mention the assistant, the agent, the model, the session,
prompts, tokens, "work units", "evidence records", "receipts", "reflection" or
review machinery. Do not narrate the process of getting the work done.

Bad:

- `docs: record agent reflection on dependency choices`
- `docs: document work unit and verification evidence`
- `feat: add safety preflight with documented rationale`

Good:

- `docs: explain why ffmpeg stays a separate install`
- `docs: update the storage notes`
- `feat: check free space before a download starts`

### Writing philosophy — mature, warm, Colombian (maintainer, 2026-12-25)

The interface voice is a mature poetic register, modelled on Julio Cortázar at his
most precise: everyday words, each one chosen; short honest sentences; poetry as
depth, never as ornament. Warm and close — the copy speaks to one person, made with
love for the craft — without romantic excess, sweetness, or melancholy theatrics.
Colombian identity lives in the dignity and warmth of the phrasing, never in slang
and never in peninsular office diction: "archivos guardados en disco" is the smell
to avoid; "lo que ya bajaste y quedó guardado" is the register. Philanthropy is the
stance: assume a tired person on a small screen in Termux; explain plainly, invite,
never scold or show off. The welcome tagline (`ui.tagline1`/`ui.tagline2`) is the
maintainer's own written text and is never rewritten without his explicit word. No
shipped demo, sample or favourite link: users paste their own addresses; the
interface never recommends a video.

### Cinematography — composition before decoration (maintainer, 2026-12-25)

Every screen composes like a frame: elements that belong together stay visually
attached at every terminal width and every text length. A short title must never
strand the gauge or the pulse across an empty void (the downloading row's
space-between is the known offender; an attached title → gauge composition is the
fix). Before inventing, look at how mature TUIs compose the same row. Verify layout
in a real terminal (tmux captures) with short AND long titles at the supported
sizes; the test renderer cannot see a void.

## Releases

The full policy and the note style live in `docs/releasing.md`. These are the rules that
bind this checkout.

- A release is a dated, versioned, user-facing statement, not a merge event. Do not bump
  the version or tag because a pull request merged, because the update notice is quiet,
  or because a phase closed. The maintainer decides when a release ships.
- Cut a release only when merged, verified, user-visible work accumulated: a new
  capability, a fix users feel, a security or data-safety fix, or a compatibility break.
  Documentation, tests, CI, refactors, dependency bumps and formatting ride along with
  the next real release; on their own they are not a release.
- Batch. One coherent release explains several related changes; do not tag each pull
  request, and do not hoard a user-facing fix behind an unfinished feature.
- The version follows Semantic Versioning: breaking (MAJOR, or MINOR while `0.x`), new
  capability (MINOR), user-visible fix (PATCH). The tag is `vX.Y.Z`; the version is
  `X.Y.Z`.
- The `CHANGELOG.md` entry is the GitHub Release body. Write it in the first person, for
  the user, under Keep a Changelog headings. It names the visible command, flag or
  message, never a commit, file or test count. No `[Unreleased]` section at the top.
- Never bump `version`, tag or publish on your own. The maintainer decides the version,
  the moment and the tag.
- Never move, delete or re-point a published tag; fix forward with the next patch.

## Memory (Engram)

- Search before work that may already exist: `mem_search`, `mem_context`.
- Save decisions, bug fixes with their root cause, discoveries, and conventions —
  immediately, without being asked. One stable `topic_key` per evolving topic.
- Save the narrative that will not survive in the code: why an approach was
  rejected, what the terminal actually showed, which version broke it.
- Never store secrets, tokens, cookies, or private paths.

## Learn from failure — one artifact per class

A failure that cost time is not finished until it cannot happen again.

| What it taught | Where it goes |
| --- | --- |
| A fact about this repo, device, or environment | Engram memory |
| A rule every future task must respect | Rule in this file |
| A repeatable procedure that prevents a class of failure | Skill (`skill-creator`) |

- One artifact per class of failure, never one per incident. A skill library that
  grows per bug becomes noise the model stops reading.
- No artifact without a prevention link: which check would have caught it
  earlier. Without that link it is a note, not a lesson.
- Search the skills registry first; if a skill covers the class, update it
  instead of adding a sibling.
- After fixing something non-obvious, run `learn-from-failure` and follow it.

## Documentation and README

- The README is the front door. Keep it editorial, clear, and step by step:
  dependencies first, then install, then first run/check, then usage details.
- Document real prerequisites plainly (Node, git, yt-dlp, ffmpeg). If a missing
  dependency changes behaviour (for example ffmpeg missing = separate A/V streams
  or merge failure), say it explicitly and show how to install and verify it.
- Keep badges honest, few, and consistent (same style). Link each badge to proof
  (CI run, license, source). No decorative or fake badges.
- When behaviour, commands, flags, or paths change, update README/docs/ROADMAP in
  the same coherent change.

## Hygiene

- Fakes, probes, and captures live in the temp directory; `tmux kill-server`
  after a verification.
- Nothing untracked at commit time. `dist/` and `node_modules/` are build output,
  not source.
- A file or directory nothing references is waste: say so before removing it, and
  check `git grep`, the README, and the package scripts first.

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
- `termux-tui-verification` before claiming anything about layout, centring, or
  keybindings: the Ink test renderer has no real terminal height.
- `learn-from-failure` after a bug that cost time.
- Search Engram before work that may already exist; save decisions, bug fixes,
  and discoveries after.
- Use the MCPs for documentation and research instead of memory.
- Gentle AI orchestrator: SDD when a change has real ambiguity worth durable
  specs; the native status command before routing an SDD change; the receipt
  review when the user has it enabled; delegation for broad reading (4+ files)
  and for writes across 2+ files.

## Reference study

- `docs/ideas.md` records a study of a mature Android downloader for product and
  engineering ideas only. Its code is GPL-3.0-or-later and is never copied; the
  study records what to reimplement, what to skip, and why.

## Scope of this work

This repository carries two independent product lines. I own the terminal UI
for Linux and Termux: the Ink interface, its packaging, the documentation and
the tooling in this checkout. The maintainer owns the Android Studio project,
the APK and everything under `android/`; they are developing it on a separate
branch and will merge it to `main` themselves once it is concrete and
well-structured.

Do not infer Android work from a change here, do not edit `android/`, and do
not treat files appearing there as part of a TUI change. When the two lines
need to meet, wait for the maintainer's explicit instruction.

## Safety and scope

- Change only what the request needs. No drive-by refactors, no new
  dependencies without a reason and a source.
- Preserve behaviour when simplifying: same input, same output, same errors.
  Understand why code exists (Chesterton's fence) before removing it.
- Never weaken a test, skip a hook, or use `--no-verify` to make a change pass.
- Never commit secrets, cookies, tokens, or signing material.
- Refactors above ~500 lines use automation, not hand edits.

## When in doubt

Ask one precise question and stop. Do not invent product decisions.
