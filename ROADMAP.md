# Herlink roadmap

This is the working plan that turns `docs/ideas.md` into shipped improvements. It exists so
the work has a shape that survives sessions, context loss and changes of mind.

**The maintainer owns closure.** The agent implements, verifies and reports evidence. It does
**not** decide that a phase is finished. A phase stays open until the maintainer says, in so
many words, that it is closed.

---

## How this plan works

1. **One active phase at a time.** A later phase does not start while the current one is
   open, except for a blocking fix that the current phase needs.
2. **A phase is a set of subphases.** Each subphase is a shippable unit: a behaviour, its
   test, and the evidence that it works.
3. **A subphase is done when its acceptance criteria pass**, not when the code compiles.
4. **A phase is ready to close when every subphase is done and the phase exit criteria
   pass.** The agent then reports `Phase N ready to close` with evidence and stops.
5. **Only the maintainer closes a phase.** Until that happens, the phase remains open and can
   absorb more improvements, reorder work, or change scope.
6. **Status lives here and in Engram** (`herlink/roadmap`). A change that completes a
   subphase updates this file in the same unit of work.
7. **Commits are proposed, never written.** The maintainer decides when history is written.
8. **Ideas only.** Nothing in this plan copies code, resources or copy from the reference
   app. See the licence boundary in `docs/ideas.md`.

Status values: `planned`, `active`, `blocked`, `ready-to-close`, `closed`.

---

## Phase map

| Phase | Name | Goal | Status |
| --- | --- | --- | --- |
| **1** | **Foundations** | Make delivery trustworthy: CI, a text gate, durable state, release discipline | **closed** |
| **2** | **Speed and engine** | Cut latency and make the yt-dlp binary a managed dependency | **closed** |
| **3** | **Capabilities** | Search, storage safety, cookie identity, cut, metadata | **closed** |
| **4** | **Product** | Docs, layout matrix, backup, first run | **closed** (4.1–4.5 closed by maintainer decisions) |
| 5 | Hardening | Diagnostics, security review, cross-platform, performance | **closed** (5.1–5.5 closed by maintainer decisions) |
| **6** | **Confidence** | Verify the suite on Windows, document Termux, finish metadata editing | **closed** (2026-12-17) |
| **7** | **Frontier** | Modern toolchain, scrollable lists, headless retry, aria2c progress answer | **closed** (2026-12-24) |
| **8** | **Reach** | Shell completions, JS runtime awareness, rate limit, subscriptions, packaging | **closed** (2026-12-25) |
| **9** | **Maturity** | In-app update, entry selection and the remaining researched candidates, in usage order | **ready-to-close** (9.1–9.3, 9.5–9.9 merged; 9.4 parked by maintainer) |

**Current status (2027-01-01):** Phases 1–8 are closed with merged evidence on `main`
(Phase 8 closed by maintainer decision on 2026-12-25; 8.1–8.11 all done with merged
evidence). The one external remainder is 8.5 step 3: winget PR #516219 carries the
0.6.4 manifests with the CLA signed on 2026-12-24 and the pipeline green except
stage 08 (NEUTRAL on the 0.6.3 run; the 0.6.2 run passed installation validation),
awaiting Microsoft's merge. Releases: v0.6.5 (2027-01-01) is the latest, carrying
the portable Windows in-place update, `?` shortcuts, the background-finish notice,
and release provenance; the 0.6.5 Scoop hash follow-up is on `main`. Phase 9 is
ready to close: 9.1–9.3 and 9.5–9.9 are merged with evidence; 9.4 (npm publish)
remains parked by maintainer decision (no auth this month/next). Closure stays with
the maintainer. **5.5 App update check + `/update`** is closed: the background check
(PR #39, #41) and the update screen with its release indicator (PR #45) are merged; the
repository is public, so the check reads `releases/latest` without a token (see 5.5).

The order is deliberate. Phase 1 makes every later phase cheaper: a red test blocks the
branch, a hardcoded string cannot ship, and a killed process no longer loses the queue. It
also removes the "no CI" and "in-memory only" asterisks the README currently carries.

---

## Phase 1 — Foundations

**Status:** closed (2026-11-12).

**Objective:** herlink can be trusted to hold its own state and to stop a regression before it
reaches `main`.

**Why this phase exists:** the reference study found that the mature app is not better because
it has more features. It is better because persistence, tests and release discipline are
load-bearing. Herlink already has 400+ behaviour tests and real recovery logic; what it lacks
is enforcement and durability. This phase supplies exactly that and adds no new product
surface.

**Phase exit criteria** (all must be true, and the maintainer must close the phase):

- A red test blocks a pull request and a push to `main`.
- A user-facing literal outside `src/lib/i18n.ts` fails the suite with file and line.
- Killing the process mid-batch and reopening continues the remaining items with their
  original choices.
- A failure that is worth retrying survives a restart; a cancellation does not.
- A version tag cannot disagree with `package.json` and `CHANGELOG.md`.
- `npm run verify` is the one command that proves the three gates.

---

### 1.1 CI that actually blocks

**Status:** done (2026-11-03).

**Objective:** a regression cannot merge unnoticed.

**Tasks**

- Add `.github/workflows/ci.yml`:
  - trigger on `push` to `main` and on every `pull_request`;
  - matrix Node 22, 24 and 26;
  - `npm ci`, then `npm test`, `npm run typecheck`, `npm run build`;
  - quote the test glob (`"src/**/*.test.ts"`) so `sh` does not expand it and silently skip
    root-level tests;
  - `concurrency` cancels superseded runs on the same ref;
  - least privilege (`contents: read`), no secrets;
  - a per-job timeout so a hung child process cannot burn the runner.
- Add `npm run verify` that runs test, typecheck and build in that order.
- Update the README: remove the "there is no CI pipeline yet" paragraph, link the badge to
  the workflow, and state the tested Node matrix.
- Keep the workflow fast enough to be useful: the current suite is local and should finish
  in a few minutes; if it does not, split `test` and `build` into parallel jobs.

**Acceptance**

- A deliberately failing test makes the PR check red.
- A fork PR runs with read-only permissions and no secret.
- The badge reflects the workflow, not a manually edited number.
- `npm run verify` passes locally and is what CI calls, so the two cannot drift.

**Files:** `.github/workflows/ci.yml` (new), `package.json`, `README.md`.

**Evidence (2026-11-03)**

- `.github/workflows/ci.yml`: `checkout@v7`, `setup-node@v7`, `cache: npm`, matrix
  `22.x / 24.x / 26.x`, `permissions: contents: read`, concurrency with `main` excluded from
  cancellation, `timeout-minutes: 15`.
- Node 18 and 20 were dropped because both are end-of-life (18: 2025-04-30, 20: 2026-04-30;
  verified against the Node release schedule). `engines` is now `>=22`, the tsup target is
  `node22`, and the lockfile root entry was synced.
- `npm run verify` on Node 26.12.1: 497 tests pass, typecheck clean, build succeeds. CI is the
  first real run of the workflow; the local gate is proven, the remote check follows on push.

---

### 1.2 The text gate

**Status:** done (2026-11-03). **Depends on:** 1.1.

**Objective:** interface copy cannot be hardcoded at a call site, and a translation cannot
drift from its source.

**Tasks**

- Add a gate that scans `src/**/*.{ts,tsx}` for user-facing literals outside
  `src/lib/i18n.ts`. It lives in `src/lib/text-gate.ts` and runs as a test, so `npm test`
  (and therefore `npm run verify`) fails on a violation.
- Parse with the TypeScript AST instead of a regex: JSX text, `placeholder`/`aria-label`/
  `alt` attributes and `label:` properties are the surfaces that carry copy. A regex over
  source would trip on comments and miss JSX.
- Add `scripts/text-allowlist.txt`: `file<TAB>literal<TAB>reason` per entry, `*` for a whole
  file. The reason is mandatory and a stale entry fails. Literal-based entries survive line
  shifts, which `file:line` entries do not.
- Check placeholder parity between `es` and `en`: every `{name}` in one locale exists in the
  other, and no key has a placeholder in only one.
- Fix every violation the gate finds. The gate found five: the compact-header brand name,
  the mp3 choice label and the three playlist labels. The first became a shared
  `PRODUCT_NAME`; the rest went to the catalogue, and the unknown-count fallback travelled
  with them.
- Unused-key detection is deferred. Several keys are reached through typed maps (`STATUS_KEY`,
  `hints()`), so a literal scan reports false positives; TypeScript already fails on a key
  missing from `en`, and the parity test covers drift. Revisit if a key survives two phases
  without a caller.

**Acceptance**

- Adding `Text("Download")` outside the catalogue fails with the file and line.
- Removing a key from `en` while `es` still has it fails.
- A placeholder that exists in `es` but not `en` fails.
- An allowlist entry without a reason fails, and so does one that no longer matches.

**Files:** `src/lib/text-gate.ts` (new), `src/lib/text-gate.test.ts` (new),
`scripts/text-allowlist.txt` (new), `src/lib/i18n.test.ts`, `src/lib/i18n.ts`,
`src/lib/ytdlp.ts`, `src/components/logo.tsx`, `src/app.tsx`, plus the tests that pinned
the old English-only labels.

**Evidence (2026-11-03)**

- `src/lib/text-gate.ts`: AST scan for JSX text, `placeholder`/`aria-label`/`alt` and
  `label:`; `scripts/text-allowlist.txt` holds two reasoned entries (the example URL and the
  proper-noun platform names). Stale or malformed entries fail.
- `src/lib/i18n.test.ts`: placeholder sets must match per key; the existing key-parity and
  non-empty tests still cover a missing translation.
- Violations corrected: `Audio · mp3`, `Playlist · MAX/360p/AUDIO` (with `(todos)`/`(all)`
  localized), the compact header's `Herlink` (now `PRODUCT_NAME`), and the about screen's
  stale `Node 18 or newer` (now 22).
- `npm test`: 502 pass. `npm run typecheck` clean. `npm run build`: 135.85 KB.

---

### 1.3 Durable queue

**Status:** done (2026-11-05). **Depends on:** 1.1.

**Objective:** the queue is a promise, not a session artifact.

**Design**

`~/.config/herlink/queue.json`:

```json
{
  "schemaVersion": 1,
  "held": false,
  "items": [
    {
      "id": "q-…",
      "url": "...",
      "playlistIndex": 1,
      "choice": {"label": "...", "kind": "video", "args": ["-f", "..."]},
      "options": {"outDir": "...", "filenameTemplate": "...", "extraArgs": []},
      "paused": false
    }
  ]
}
```

The item stores the **chosen** format and the options that were in force, not the full format
list. That is what makes a resume reproduce the same download instead of re-deciding it.
`id` is durable (`q-<uuid>`) because the queue's in-memory `item-N` restarts at zero and a
patch after a restart must reach the same row.

**Tasks**

- Add `src/lib/queue-store.ts`: schema, validation, atomic write (`tmp` + `fsync` + `rename`),
  load, read-modify-write under a lock, clear.
- Treat a missing file as the normal empty state. Treat a corrupt or unknown-schema file as a
  quarantine: move it aside, start empty, and tell the user once where it went.
- Persist after every mutation (add, remove, pause, start, finish, fail). Read the file at
  write time and merge, so a concurrently added item is not overwritten by a stale copy.
- Load at startup and offer to resume; paused items are skipped, not removed; `held` survives
  a restart.
- Keep the in-memory queue as the UI model, but make the store the source of truth for what
  must survive.
- Add tests: round-trip, atomic write, corrupt file, schema mismatch, paused item survives,
  an item added while another save is in flight is not lost.

**Acceptance**

- `kill -9` mid-batch, reopen, and the remaining items continue with their original choice.
- A paused item is still paused after a restart and is never auto-started.
- A corrupt `queue.json` does not crash startup; it is moved aside and reported.
- Two writers cannot silently drop each other's items.

**Files:** `src/lib/queue-store.ts` (new), `src/lib/queue-notice.ts` (new),
`src/lib/queue.ts`, `src/app.tsx`, `src/cli.tsx`, `src/lib/queue-store.test.ts` (new),
`src/lib/queue-notice.test.ts` (new), `src/lib/queue.test.ts`, `src/lib/footer.ts`,
`src/lib/footer.test.ts`, `src/lib/i18n.ts`, `src/app.test.ts`, `README.md`.

**Evidence (2026-11-05)**

- `src/lib/queue-store.ts`: schema v1 validated on every read and write; atomic temp-file +
  `fsync` + `rename`; in-process serialization plus a `queue.json.lock` for other processes
  (stale after 2 s, 4 s timeout); each write re-reads and merges inside the lock; a corrupt or
  unknown-schema file is renamed to `queue.json.corrupt-<ts>` and reported once.
- `src/lib/queue.ts`: durable item ids, stored-choice replay (the picker never reopens),
  per-item outDir/template/args, `pause`/`resume`/`remove`, and `hold`/`release`/`isHeld`.
  A held queue stops starting work but still reports a drain once the last running item
  settles; `onAllDone` now requires an empty queue, not merely zero active items, so a paused
  item keeps the run alive without hanging it.
- `src/app.tsx`: the CLI hands the loaded queue in; a non-held queue auto-resumes, a held one
  paints its rows and waits. `p` toggles hold and is persisted; the choice is written back when
  the picker resolves; terminal rows are removed from the store; `Esc` clears it; save
  failures surface on the input and downloads screens instead of vanishing.
- `src/cli.tsx`: loads before Ink owns the terminal and passes the state, the persistence
  adapter and the corrupt-queue notice (shortened to one line with `~`).
- `src/lib/i18n.ts`: `hint.pause`/`hint.resume`, `ui.queueSaveFailed`, `queue.corruptNotice`
  in both locales; the footer offers `p pausar` or `p reanudar` from the live state.
- Tests: `queue-store.test.ts` 13 (round-trip, quarantine ×2, unreadable file is not
  overwritten, duplicate id, paused, choice patch, 24 concurrent writers, no temp files,
  held/remove/clear, unknown fields, path); `queue-notice.test.ts` 2 (quarantined vs
  unreadable); `queue.test.ts` +6 (stored choice/options, paused head, pause/resume of the
  head, held, remove, duplicate id, held drain); `footer.test.ts` +1; `app.test.ts` +7.
- Real terminal (tmux, 84×30): a held queue painted `https://example.com/v  en cola` with
  `p reanudar`; `p` released it and the stored `1080p` choice replayed with no picker (the
  probe then failed 404, as expected), and `queue.json` dropped the terminal item.
  Two items, one `paused`: the live one ran and left, the paused one stayed `en cola`, still in
  `queue.json`; a relaunch showed it queued and never started it. A corrupt file was moved to
  `.corrupt-…` and the input screen showed the notice. At 40×24 the footer kept
  `↵ volver · p reanudar · esc cancelar` with no overflow.
- `npm run verify`: 525 tests pass, typecheck clean, build 144.09 KB.

**Fix pass (2026-11-06).** A review of the shipped 1.3 behaviour found five gaps that the
original evidence did not exercise:

- A restored `paused` item had no way to start: `p` only toggled `held`, while `onAllDone`
  waits for an empty queue, so the run stayed parked forever. `p` now has one honest state
  machine (`pauseAction`): hold when running, release when held, resume the paused items when
  any exist, and release-then-resume when both. The footer says `p reanudar` in both paused
  states; no fifth footer row was added, so 40 columns still fit.
- The startup quarantine notice was wiped by the automatic resume (`startItems` opened with
  `setWarning(undefined)`). The mount path now passes `preserveWarning`, so the notice survives
  the first automatic start; a deliberate submit still clears it.
- An unreadable `queue.json` was reported with the quarantine copy ("moved to …") even though
  it was never moved. `queue-notice.ts` chooses the sentence from `QueueNotice.kind`, and
  `updateQueue` now refuses to merge a file it could not read — writing an empty draft would
  delete a queue the process never saw.
- `requiresSignIn` was persisted, validated and patchable but never used. Removed from the
  schema; older files still load because unknown fields are ignored.
- The save-failure warning interpolated the raw internal error (English text, often an
  absolute path) into the Spanish UI. It now says "No se pudo guardar la cola; la descarga
  continúa." in the active locale. `queueItemToStored` is the single inverse mapping used by
  `rememberQueued`, tested round-trip.
- Real terminal (tmux, 84×30 and 40×24): resuming a restored paused item crashed the app with
  `invalid itemStateTransition: probing → downloading`. A stored choice skips the picker, but
  the transition table only allowed `probing → picking`; the edge is now valid and tested.
  After the fix both sizes showed `p reanudar`, the row moved from `en cola` to a running
  download with `p pausar`, and the done screen reported `…/out/fake-output.mp4`.

`npm run verify`: 533 tests pass, typecheck clean, build 145.03 KB.

**Open detail.** `p` pauses the whole queue (`held`) and resumes the items a previous session
left paused; there is no per-row pause gesture yet. Add one when the downloads screen grows a
selected row. At 40 columns the footer fitter keeps `↵ continuar · esc cancelar` and drops
`p pausar` while a download is running; the key still works. Reordering pause ahead of `↵`
would trade "leave it running" for a convenience key — revisit only if the phone layout needs
it.

### 1.4 Failed history and retry

**Status:** closed (2026-11-12). **Depends on:** 1.3.

**Objective:** a failure you can act on tomorrow, not a message that scrolls away.

**Implementation (2026-11-07)**

- Done: shared `src/lib/json-store.ts` (atomic write, cross-process lock, corrupt-file
  quarantine); `src/lib/failed.ts` (schema, 100-row cap, 40-line/500-char log tail, URL and
  credential redaction); `src/lib/failed-notice.ts`; 12 store tests. The app records a terminal
  `error` and clears the record on `done`; `cancelled` is never recorded. `herlink retry` loads
  the history into the durable queue through `appendMissingUrls`, refusing extra URLs and
  non-TTY runs. A corrupt history is quarantined and reported even when there is nothing to
  retry. The done screen offers `r` to drain the history through the same runner; a link that
  is still moving in the background is not started twice. Help, i18n and README are updated.
- Deviation: records are deduped by **URL**, not URL + choice. One link is one row; a later
  failure updates its choice and reason. Two rows for one link make "retry all" download it
  twice.
- Deviation: `herlink retry` is TUI-only for now. A failure recorded before a format was
  chosen has no format to replay, so the picker has to ask; headless retry is not exposed.
- Acceptance pass: 403 survives a restart and retries with the same choice, a cancellation
  leaves no record (`failureRecordAction` has a unit test and the flow was checked in a real
  tmux pane), credentials are absent, and the file is capped.
- **Closed by the maintainer on 2026-11-12.** Evidence: 548 tests pass, typecheck clean,
  build 152.77 KB; the final unit is commit `133f1d1`.

**Design**

`~/.config/herlink/failed.json` with one record per failed attempt:

```json
{
  "schemaVersion": 1,
  "items": [
    {
      "url": "...",
      "title": "...",
      "at": "2026-11-03T12:00:00Z",
      "attempts": 2,
      "reason": "sign-in required",
      "logTail": ["..."],
      "choice": {"label": "1080p · mp4", "kind": "video", "args": ["-f", "..."]},
      "options": {"outDir": "...", "filenameTemplate": "..."}
    }
  ]
}
```

**Tasks**

- Add `src/lib/failed.ts`: schema, bounded log tail (for example the last 40 lines), atomic
  write, dedupe by URL, cap the file size.
- Record on a terminal failure only. A cancellation is not a failure and is not recorded.
  A retryable failure and a permanent one are both recorded, but the reason keeps the
  taxonomy so the UI can offer the right action.
- Remove the record when the same item later succeeds.
- Sanitize what is stored: strip cookie headers, tokens and query strings that look like
  credentials; keep the URL needed to retry.
- Add `herlink retry` and a queue-screen entry that drains the failed list through the same
  runner, with the original options.
- Add tests: survives restart, cancel is not recorded, success clears, dedupe, sanitized log,
  corrupt file is quarantined.

**Acceptance**

- A 403 survives a restart and `herlink retry` tries it again with the same choice.
- A user cancellation leaves no failed record.
- Credentials never appear in `failed.json`.
- The file is bounded even after many failures.

**Files:** `src/lib/failed.ts` (new), `src/lib/queue.ts`, `src/app.tsx`, `src/cli.tsx`,
`src/lib/failed.test.ts` (new), `README.md`.

---

### 1.5 Release discipline

**Status:** done (2026-11-12). **Depends on:** 1.1.

**Objective:** a release is a fact, not an intention.

**Tasks**

- Add `CHANGELOG.md` following Keep a Changelog, backfilled with the current `0.3.1` entry and
  the user-facing changes of the recent work.
- Add `scripts/release-check.ts` that fails unless:
  - `package.json` `version` equals the top `CHANGELOG.md` version;
  - a release tag, when present, equals the same version;
  - the changelog entry has at least one user-facing line.
- Add `npm run release:check` and call it from the release path, not from every test run.
- Update the README status table and test count from a single source, or make the count
  generated so it cannot drift.
- Write the release steps in one short section: bump, changelog, verify, tag, publish.

**Acceptance**

- `npm run release:check` fails when the tag, `package.json` and changelog disagree.
- The top changelog entry is never "unreleased" at tag time.
- The README does not claim a test count the suite does not have.

**Implementation (2026-11-12)**

- `CHANGELOG.md` follows Keep a Changelog 1.1.0 and is backfilled with the `0.3.1` entry,
  grouped as Added / Changed / Fixed.
- `src/lib/release.ts` parses the top changelog entry and checks it against `package.json` and an
  optional tag; a tag's `v` prefix is normalized, `Unreleased` is rejected, and an entry with no
  bullet line is empty. `scripts/release-check.ts` is the thin CLI: it reads the files, resolves
  the tag at `HEAD` with `git describe --tags --exact-match`, and accepts `--tag` for CI or a
  dry run. `src/lib/release.test.ts` covers the pure checker and the README invariant.
- `npm run release:check` is wired into `prepublishOnly` before `verify`, so it runs on the
  release path, not from `npm test`.
- README: the badge, prose and command comment no longer hardcode a count (the binary is the
  single source), a test rejects a numeric test-count claim from returning, and the Releasing
  section records bump → changelog → verify → tag → publish.
- Evidence: `npm run verify` — 558 tests pass, typecheck clean, build 152.77 KB. `release:check`
  passes untagged and with `v0.3.1`; `--tag=v0.3.0` exits 1 with the mismatch. The temporary tag
  used for the check was deleted locally and never pushed.
- 2026-12-14: the release policy moved into `docs/releasing.md` (when a release is worth cutting,
  the Semantic Versioning mapping, the first-person note style and the publish sequence), with the
  binding rules in `AGENTS.md`. Releases are batched for user-visible work; the version bump,
  the tag and the publish stay with the maintainer.

**Files:** `CHANGELOG.md` (new), `scripts/release-check.ts` (new), `src/lib/release.ts` (new),
`src/lib/release.test.ts` (new), `package.json`, `README.md`.

---

### Phase 1 — Definition of done

A subphase is done only when all of the following are true:

- [ ] The behaviour has a test that fails without the change.
- [ ] `npm test`, `npm run typecheck` and `npm run build` pass.
- [ ] `npm run verify` passes.
- [ ] If it touches the TUI, layout was checked in a real terminal (`tmux` capture), not only
      in the test renderer.
- [ ] The diff contains only the intended change.
- [ ] This file is updated with the subphase status and evidence.
- [ ] The memory topic `herlink/roadmap` is updated.
- [ ] The commit is proposed with its message and file list, not written.

**Phase 1 evidence (2026-11-12).** 1.1–1.5 are done. CI is enabled and green on Node 22, 24 and
26 (run `43316370800`). `main` requires a pull request whose three checks are green, rejects
force pushes and deletions, and requires linear history; the ruleset is `main protection`
(id `27161327`). The literal gate, the durable queue, the failed history and `release:check`
are covered by the suite and the evidence above.

**Phase 1 closed on 2026-11-12** by the maintainer, after 1.1–1.5 were done, the phase exit
criteria above were true, and the evidence was reviewed. **Phase 2 was closed on 2026-11-24**
by the maintainer, after 2.1–2.6 were done and their evidence was reviewed. Phase 3 is now the
only active phase.

---

## Phase 2 — Speed and engine

**Status:** closed (2026-11-24). Phase 1 closed on 2026-11-12; 2.1–2.6 are done. The maintainer
closed this phase on 2026-11-24 after the evidence below was reviewed.

### 2.1 Startup and first render

**Status:** done (2026-11-12). **Depends on:** 1.1.

**Objective:** the terminal is usable before the engine is ready. A version check, a help
screen, or a first keypress must not pay for the TUI or the download engine.

**What landed**

- `src/cli.tsx` is a fast launcher: it parses the arguments, handles `--version`, `--help`,
  config and templates, then dynamically imports the runtime. Those paths no longer load Ink.
- `src/run.tsx` owns the TUI path and imports `ink` and `src/app.tsx` only when a run starts.
  The queue load overlaps the UI import instead of running after it.
- `scripts/startup-bench.ts` measures a real `--version` process (median of 5) and a
  `renderToString` first frame from source. `--assert` enforces 600 ms and 3000 ms.
- `scripts/bundle-budget.ts` runs after every build: entry `dist/cli.js` <= 20 KB, largest
  chunk <= 160 KB, whole `dist` <= 180 KB. The stale 115 KB comment is gone.
- CI runs the startup budget on Node 26 only; the bundle budget runs inside `npm run build`
  on every matrix job.

**Measured on Termux (aarch64, Node 26)**

| Metric | Before | After | Budget |
| --- | --- | --- | --- |
| `herlink --version` | ~1.4 s | 322 ms median (5 runs) | 600 ms |
| First usable frame (source render) | not measured | 1645 ms (import 1395 + render 250) | 3000 ms |
| First usable frame (real tmux pane) | not measured | 1727–1795 ms (3 runs) | 3000 ms |
| `dist/cli.js` | 152.77 KB | 10.06 KB | 20 KB |
| `dist` total | ~153 KB | 156 KB | 180 KB |

Ink 7.1.1 imports `yoga-layout` WASM eagerly; native `import('ink')` costs ~1.2 s before the
render. That is the floor this architecture can reach without replacing Ink, so the honest
budget is 3 s, not 1 s.

**Evidence:** `npm test` 558 passing; `npm run typecheck` clean; `npm run build` clean and
within the bundle budget; `npm run bench:startup -- --assert` within budget; real-terminal
capture of the first frame in a tmux pane. Merged as PR #2; CI green on Node 22, 24 and 26
(run `43321556649`). The 2.1 subphase is done; Phase 2 stays active.

### 2.2 Single-file output guarantee

**Status:** done (2026-11-13). **Depends on:** 2.1.

**Objective:** every finished download is one container with cover art, metadata, chapters
and subtitles inside it. No loose `.jpg`, `.vtt`, `.m4a` or stray `.part`; a merge never
leaves two files; the ffmpeg requirement is explicit before the download.

**What landed**

- Video subtitles now pass `--write-subs --embed-subs --compat-options no-keep-subs`, so
  yt-dlp deletes the `.vtt` after embedding. Without the compat switch it keeps the sidecar
  beside the video (yt-dlp's documented behaviour). Audio keeps its sidecar: an MP3 has no
  subtitle track, and the existing message explains that.
- `--no-keep-video` and `--no-write-thumbnail` are explicit, so a user yt-dlp config cannot
  re-enable an intermediate `.m4a`/`.webm` or a loose `.jpg` beside the result. They are
  yt-dlp defaults; the flags make the guarantee independent of user config.
- `runScriptable` warns on stderr before the first download when ffmpeg is missing; the
  picker already warned interactively. The message says merging/extraction may fail, not
  that it already did.
- A fake-yt-dlp test creates the sidecars only when the flags ask for them and deletes the
  subtitle only on `no-keep-subs`; it asserts the output directory ends with exactly one
  `video.mp4`. Golden argv tests pin the new flags and the cases that must not use them.

**Evidence:** `npm test` 561 passing (561 total, 0 failing); `npm run typecheck` clean;
`npm run build` clean, entry 10.06 KB, largest chunk 55.86 KB, total 156 KB. No TUI layout
change, so no tmux capture was required. Phase 2 stays active; 2.3+ remain planned.

### 2.3 Read cache

**Status:** done (2026-11-14). **Depends on:** 2.2.

**Objective:** don't pay for the same extraction twice. Cache the `-J` JSON for one hour and
replay it with `--load-info-json`; a signed URL that has expired falls back to a fresh
extraction instead of failing the download.

**What landed**

- `src/lib/read-cache.ts`: one raw JSON file per identity under
  `~/.cache/herlink/read/herlink-info-<sha256>.json`, 1 h TTL from mtime, atomic temp+rename,
  directory `0700`, file `0600`.
- The key covers the URL, the resolved engine path/size/mtime, the cookie file content hash or
  `--cookies-from-browser` value, the raw `--arg`/`--template` list (proxy, impersonation and
  extractor args live there, including cookie files passed through it), and `--no-update`. The engine stamp avoids a `--version` spawn,
  which costs ~0.85 s on Termux; the raw JSON also carries yt-dlp's own `_version`.
- `probe()` reads the cache before spawning and writes it after a successful `-J`.
  `runItem()` hands a reusable cache path to `download()` and deliberately drops it on the
  fresh-extraction retry; a one-shot temp fallback is deleted and never replayed.
- `buildDownloadArgs()` swaps the URL for `--load-info-json` on single videos. Playlists keep
  the URL path, and the Facebook Cobalt fallback strips the cached path.
- yt-dlp's `download_with_info_file` catches `DownloadError`/`ReExtractInfo` and retries from
  `webpage_url`, so an expired signed URL self-heals without user action.

**Evidence:** `npm test` 573 passing; `npm run typecheck` clean; `npm run build` clean, entry
10.06 KB, largest chunk 55.86 KB, total 159 KB (within the 20/160/180 KB budget). No TUI layout
change, so no tmux capture was required. Phase 2 stays active; 2.5+ remain planned.

### 2.4 Engine lifecycle

**Status:** done (2026-11-15). **Depends on:** 2.3.

**Objective:** make the managed yt-dlp a first-class lifecycle instead of an unverified download:
channels, a real release check, staged verification and an atomic swap that never leaves the user
with a broken binary.

**What landed**

- `src/lib/engine.ts` owns the lifecycle: `stable`/`nightly`/`master` map to
  `yt-dlp/yt-dlp`, `yt-dlp/yt-dlp-nightly-builds` and `yt-dlp/yt-dlp-master-builds`; platform
  assets cover Linux x64/arm64/armv7l (zip), macOS x64/arm64 and Windows x64/arm64/ia32.
- Updates stage beside the target under `~/.herlink/bin`, check the release's `SHA2-256SUMS`,
  the asset size and the zip entry CRC (armv7l), then require `yt-dlp --version` to equal the
  release tag. Only a healthy staged binary is renamed over the old copy, under
  `~/.herlink/engine.lock`; a failed check never touches the binary in use.
- `~/.herlink/engine.json` records the channel, installed tag, asset, SHA-256 and rejected tags.
  A tag that fails the health check is skipped on later runs, capped at five entries.
- `herlink engine status` reports the active binary (PATH or own copy), the own copy, the
  channel and rejected versions; `herlink engine update [--channel ...]` runs the same lifecycle
  without loading the TUI. Termux refuses the glibc standalone build and points at `pkg`.
- `ensureYtDlp()` and the startup `maybeSelfUpdate()` now route through the engine instead of an
  unverified `releases/latest/download` fetch and `yt-dlp -U`. `--no-update` still disables the
  startup check; `engine.downloading`/`engine.updated` surface through the existing status
  callback.
- Tests cover asset mapping, state parsing, GNU checksums, deflated/stored zip extraction, SHA-256
  failure, health rejection and its memory, failed-swap cleanup, lock contention, release metadata failures,
  PATH-vs-bundled status, CLI status/update/usage, and concurrent first-runs.

**Evidence:** `npm test` 599 passing; `npm run typecheck` clean; `npm run build` clean, entry
10.20 KB, largest chunk 55.90 KB, total 174.71 KB (within the 20/160/180 KB budget). Manual
`node dist/cli.js engine status` showed the Termux PATH install and no own copy; `engine update`
correctly refused on Termux. No TUI layout change, so no tmux capture was required. Phase 2 stays
active; 2.5 was next.

### 2.5 Progress and stages

**Status:** done (2026-11-18). **Depends on:** 2.4.

**Objective:** one parser owns rate, ETA and byte accounting, post-processing output becomes a
named stage the row can say out loud, and a part rollover never drops the aggregate below the
bytes already reported.

**What landed**

- `src/lib/ytdlp.ts` now exports `createProgressState()` and `parseProgressLine()`. The parser
  latches speed and ETA across the `NA` ticks yt-dlp emits, so a value that was reported does not
  vanish on the next tick.
- `PROGRESS_TEMPLATE` carries `%(info.format_id)s` so a new part (the second format of a merge)
  is distinguishable from a retry of the same format. A rollover adds the finished part's last
  reported bytes; a same-format restart does not add the part twice.
- `postprocessStage()` maps `[Merger]`, `[ExtractAudio]`, `[Metadata]`, `[EmbedThumbnail]`,
  `[EmbedSubtitle]`, `[Fixup*]`, `[MoveFiles]`, `[SponsorBlock]`, `[ModifyChapters]` and the
  converter markers to `PostprocessStage`. `download()` and the queue carry the stage through
  `onProcessing`/`onItemState`; the downloads row shows the specific caption, and a playlist
  still ticks `finalizing` once after its last entry.
- ETA stays parsed and latched but is not shown, preserving REQ-053's two-segment progress line.

**Files:** `src/lib/ytdlp.ts`, `src/lib/queue.ts`, `src/lib/status.ts`, `src/lib/i18n.ts`,
`src/app.tsx`, `README.md`, plus their tests and this roadmap.

**Evidence:** `npm test` 612 passing; `npm run typecheck` clean; `npm run build` clean, entry
10.20 KB, largest chunk 56.51 KB, total 178 KB (within the 20/160/180 KB budget). The processing
row keeps its three-row geometry and only its centred caption changes, so no new tmux capture was
required. Phase 2 stays active; 2.6 was next.

### 2.6 Network state

**Status:** done (2026-11-23). **Depends on:** 2.4.

**Objective:** a run asks about the network once, at start: no internet keeps the queue
held instead of failing items; Wi-Fi-only holds the run on a cellular/tethered link;
a proxy that is down fails the item and never falls back to a direct connection.

**Design decisions (researched 2026-11-23)**

- Reference behaviour (Hazel `DownloadViewModel.kt` run start, read from the live repo):
  internet capability checked once before the first link; absent → stop, keep the queue
  intact, say "No internet connection" — a run that could not start, not item failures.
  Wi-Fi-only asks "is the transport Wi-Fi or Ethernet", never "is it cellular", because
  USB/Bluetooth tethering is neither. `waitingForWifi` is a state separate from error.
- TUI translation: no `ConnectivityManager` exists here. The transport question is answered
  from the default-route interface (`/proc/net/route` on Linux/Android): `wl*` → wifi,
  `eth*`/`en*` → ethernet, `rmnet*`/`ccmni*`/`wwan*` → cellular, `rndis*`/`usb*`/`bnep*`/
  `bt-pan*` → tethering. An interface we cannot classify is `unknown` and never blocks
  (fail-open: a desktop with exotic naming must not be held hostage by the check).
- Online check: one bounded TCP connect to `youtube.com:443` (4 s timeout, no data sent,
  no download URL leaked). Injectable for tests. Checked once at run start, never polled.
- A blocked start creates the queue **held**: rows stay queued, nothing is recorded in
  failed.json, and the warning line says why. The existing hold/release control is how the
  user starts the work once the connection is back — no background watcher (the check is
  once at run start, per the reference).
- Mid-run: when an item exhausts its retries on a network-down error (yt-dlp
  `TransportError` family: `getaddrinfo failed`, name resolution failures, `Network is
  unreachable`, `no route to host`, timeouts, `Unable to download webpage: urlopen error`),
  the pool holds, the item returns to queued, and the run says the connection dropped.
  Nothing is marked failed. Source: yt-dlp `yt_dlp/networking/exceptions.py` —
  `TransportError` is the network family; `HTTPError` (403 etc.) is NOT offline.
- Proxy fail-closed: an error naming a proxy is a failure, not a network hold, and retries
  keep the original `--proxy` argv — herlink never strips it to "recover" via a direct
  connection (ideas §7.6). The retry loop already reuses `extraArgs`; a test pins it.

**Tasks**

- T1 (inline): `src/lib/network.ts` — pure classifiers (`classifyConnection`,
  `defaultRouteInterface`, `isNetworkDownError`, `isProxyError`) plus DI'd
  `connectionKind()` and `checkOnline()`; `wifiOnly` config key with validation;
  `--wifi-only`/`--no-wifi-only` flags; i18n keys and help text. Tests first.
- T2 (inline): run-start gate in `startItems` (app.tsx) — held queue + warning when
  offline or wifi-only-blocked; app tests.
- T3 (inline): mid-run network hold in `runItem`/`createParallelQueue`/`runQueue` +
  proxy fail-closed pinning tests; README and this roadmap updated with evidence.

**Acceptance criteria**

- Offline at start: queue held, zero items in failed history, warning names the cause.
- Wi-Fi-only on cellular/tethering: same held behaviour; ethernet and wifi pass;
  unknown transport passes (fail-open).
- Mid-run network-down after retries: item back to queued, pool held, no failure recorded.
- A 403/DRM/site error is still a failure — the offline classifier must not eat it.
- Proxy down: item fails with the proxy message; no direct-connection retry ever.
- Every existing behaviour that shares the touched code keeps its test green.

**What landed**

- `src/lib/network.ts` owns the pure classifiers (`classifyConnection`,
  `defaultRouteInterface`, `isNetworkDownError`, `isProxyError`, `networkGate`) and the two
  injectable probes (`connectionKind`, `checkOnline`): one 4 s TCP connect to `youtube.com:443`,
  never polled. Unknown interfaces pass open.
- `wifiOnly` is a validated config key with `--wifi-only` / `--no-wifi-only` flags (flags win),
  documented in help and both locales. All new copy lives in `i18n.ts`.
- `startItems` runs one gate before the first link: offline or wifi-only-on-cellular/tethering
  leaves the queue held with a warning naming the cause; nothing reaches `failed.json`.
- Mid-run, a transport error that exhausts retries is no longer mistaken for the DRM audio
  fallback: the item returns to queued and the pool holds, preserving its chosen format. Proxy
  errors fail closed and retries keep `--proxy`. A 403 stays a failure.
- The scriptable path reports `cli.networkHold` and exits 1; the TTY exit code is unchanged.

**Files:** `src/lib/network.ts`, `src/lib/queue.ts`, `src/app.tsx`, `src/run.tsx`,
`src/lib/{args,config,help,i18n}.ts`, `scripts/bundle-budget.ts`, `tsup.config.ts`, `ROADMAP.md`,
`AGENTS.md` and their tests.

**Evidence:** `npm run typecheck` clean. Full canonical test set with
`node node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 "src/**/*.test.ts"`: 644 tests,
643 pass; the single known root-only B1 failure in `src/lib/ytdlp.test.ts` is unchanged from the
2.5 baseline (unwritable-dir probe succeeds as root). Default concurrency was lowered only because
this environment's shell shim hits `spawn /usr/bin/node ENOENT` when Node starts many isolated
test processes at once — the same tests pass with one worker, with no `--test-isolation=none`.
`npm run build` green: entry 11 KB,
largest chunk 58 KB, total 183 KB — the 180 KB total budget was raised to 190 KB because the
2.5 baseline already occupied 178 KB and the network state adds ~4.7 KB of real code (no
duplication across chunks; measured against a clean HEAD build). No tmux in this environment,
so no live capture: the new warnings reuse the existing warning line at 55–66 characters,
shorter than the 77-character corrupt-queue notice already layout-verified in 2.4. The maintainer
closed Phase 2 on 2026-11-24.

### Remaining subphases

- None planned — 2.6 is the last subphase of Phase 2.

## Phase 3 — Capabilities (closed 2026-11-24)

Phase 3 advanced one subphase at a time. The maintainer authorized continuing after 3.1 on
2026-11-23, closed 3.2 on the same day, closed 3.3 and authorized 3.4 on 2026-11-24, and closed
3.4 the same day. **Phase 3 was closed on 2026-11-24** by the maintainer after 3.1–3.4 were done
and their evidence was reviewed. 3.5 was not implemented: it is gated on exposing tag editing,
which the product does not do. Phase 4 stays in outline until the maintainer authorizes it.

### 3.1 Search — implemented

**Status:** verified and superseded by the maintainer's authorization to continue on
2026-11-23. Real tmux capture and the `--version exited null` diagnosis are recorded below.

**Design** (research first; sources in Engram `herlink/roadmap`):

- yt-dlp's official README documents `ytsearch:` and the counted `N:` form
  (`gvsearch2:python` downloads two videos). Herlink builds `ytsearchN:<query>` with
  `--flat-playlist`, so the answer is a list of entries, not a downloaded video.
- Picking a candidate turns it into a URL and calls the existing `startItems([url])` →
  probe → format picker → queue path. There is no second download implementation.
- yt-dlp's installation wiki lists ffmpeg as *highly recommended*, not required; herlink
  already self-manages yt-dlp in `src/lib/engine.ts`. This subphase installs nothing and
  never touches the download path.

**Tasks**

- T1 (inline): `searchVideos()` in `src/lib/ytdlp.ts` — flat extraction, entry parsing,
  injectable spawn, bounded `--limit`; RED tests with a fake yt-dlp recording argv.
- T2 (inline): `search` subcommand in `src/lib/args.ts`, `src/cli.tsx`, `src/run.tsx` —
  query positionals, `--limit` (1..50), no URL rejection, lazy TUI loading.
- T3 (inline): inline search in `src/app.tsx` — `^g` turns the normal input into a search
  bar, live debounced results under it, ↑/↓ navigate, ↵ feeds the chosen URL to `startItems`,
  Esc leaves search mode; copy in `i18n.ts`.
- T4 (inline): help, README, ROADMAP evidence, full verification, one commit + push.

**Acceptance criteria**

- `herlink search <query>` and `^g` show live candidates inline; nothing is downloaded until a
  row is picked.
- The chosen URL goes through the same probe and format picker as a pasted link.
- `--limit` is validated (1..50, default 10); an empty query fails before any TUI work.
- Every existing behaviour sharing the touched parser, i18n and screen helpers keeps its test.

**What landed**

- `searchVideos()` returns lightweight `{id, title, url, duration?, uploader?}` results,
  accepts an `AbortSignal`, writes no cache, and skips unusable entries.
- `herlink search <query> [--limit <n>]` parses positionals as a query, not URLs. In
  scriptable mode every result follows the same `--best`/`--mp3` downloader with no picker.
- The search bar is the normal input in a `^g`-toggled mode. Typing fires a 250 ms debounced
  `searchVideos()` (min 2 chars, previous request aborted) and renders at most five
  single-line hits in the reserved menu slot under the input, so the URL row and the footer
  never move. ↑/↓ move the highlight, ↵ calls `startItems([url])`, Esc aborts the in-flight
  query and restores the URL input. `herlink search <query>` opens the same UI prefilled.
  All copy lives in `i18n.ts` for both locales.

**Files:** `src/lib/ytdlp.ts`, `src/lib/args.ts`, `src/lib/{help,i18n}.ts`, `src/cli.tsx`,
`src/run.tsx`, `src/app.tsx`, `scripts/text-allowlist.txt`, `README.md`, `ROADMAP.md` and their
tests.

**Evidence** (2026-11-23; this container's process spawner degrades under orphaned node/tsx/
esbuild processes — clearing them restored the official commands, so the final run used the
project runner directly with `--test-concurrency=1`):

- Typecheck: `node node_modules/typescript/bin/tsc --noEmit` clean.
- Full suite: 43 test files, 658 tests — 657 pass, 1 known baseline failure
  (`probe() falls back to ~/.cache/herlink … (B1)`, root-only, unchanged from 2.5). All nine
  earlier 3.1 tests plus five new ones (query threshold, subtle row cap/debounce, keyboard
  contract, footer hints, inline-search copy) pass; no regression in the touched parser, i18n,
  help or screen helpers.
- Build: `npm run build` green (entry `dist/cli.js` 10.86 KB), then `bundle-budget`: entry 11 KB,
  largest `app-*.js` 60 KB, total 189 KB — under the 20/160/190 KB budgets (2.6 was 183 KB;
  search adds ~6 KB of real code).
- Real terminal (tmux 3.8, 100×28): `^g` turned the same input into `Buscá un video…`; typing
  `gatos en piano` showed five live single-line hits (title · channel · duration) in the
  reserved slot, `↑↓` moved the highlight, `esc` restored `https://youtube.com/watch?v=…`, and
  the logo, input row and footer stayed at the same rows in every state. The query resolved
  real yt-dlp results after installing yt-dlp 2025.12.08 + ffmpeg 9.1 from pacman: before that,
  the engine tried the standalone `yt-dlp_linux_aarch64` asset and `--version exited null`
  (the binary cannot exec on this ARM container). With yt-dlp on PATH, `ensureYtDlp()` returns
  it directly and search works; no source change was needed.

### 3.2 Storage safety — closed

**Status:** closed by the maintainer on 2026-11-23. Published to `main` through PR #7 and PR #8,
with Node 22, 24 and 26 green on both pull requests and on the pushes to `main`.

**Design** (research first; sources in Engram `herlink/roadmap`):

| Concern | Decision |
| --- | --- |
| Free-space preflight | `fs.statfs(dir).bsize * bavail`, the space available to unprivileged users; 256 MiB floor before a batch. |
| Writable check | A real probe file, not `access(W_OK)`: root bypasses mode bits and a read-only mount can still report `W_OK`. |
| Fallback directory | Default destination only: `~/Downloads` → `~/.cache/herlink/downloads`, announced on the warning line. An explicit `-o` never falls back (REQ-004). |
| Real-path reporting | `realpathSync` on absolute printed filepaths; relative paths from yt-dlp are preserved byte-for-byte (MED-1). |
| FAT filename rules | `< > : " \| ? *`, reserved device names and trailing dots refused in the literal part of a template; `%(…)` format specs such as `%(duration>%H:%M:%S)s` stay valid. |

- Node.js fs docs: `statfs` reports `bsize`/`bavail`; `realpath` uses native `realpath(3)`.
- Microsoft Learn, "Naming Files, Paths, and Namespaces" (updated 2025-04-11) and the exFAT
  spec's Table 35 define the illegal characters and reserved device names.

**Verification:** 12 new tests (10 in `src/lib/storage.test.ts`, 1 in `filename-template.test.ts`,
1 canonical-path test in `ytdlp.test.ts`). RED observed before implementation; the existing
MED-1 tests caught a real regression when relative paths were canonicalised, and it was fixed by
leaving relative paths untouched. Full suite, per file: 670 tests; the only reproducible failure
is the known root-only B1 baseline (an "unwritable" temp dir is still writable as root), plus an
occasional REQ-par-018 timing failure that passes 3/3 in isolation. Typecheck green. Build green
after raising the bundle cap from 190 to 200 KB in `scripts/bundle-budget.ts`: 3.2's helpers
pushed the 2.6 baseline ~1.7 KB over the old cap, and the cap follows the baseline in documented
steps. README updated. Node's default multi-file test concurrency is unstable in this proot
container (`spawn ENOENT`), so verification runs file by file. Risk: none (no persisted format,
security, public API, concurrency, CI or deploy change; the bundle cap is a local build guard).

### 3.3 Cookie identity — closed

**Status:** closed and merged on 2026-11-24. PR #9 passed `npm run verify` on Node 22, 24 and 26
and I merged it at `bfa63f2`. I started 3.4 from `58fa532`, so no 3.3 commit was rewritten, and
later rebased PR #10 onto `bfa63f2`.

**Design** (research first; yt-dlp primary sources):

| Concern | Decision |
| --- | --- |
| One identity | A cookie jar and the User-Agent it was exported with travel in one `Access` object (`{cookies?, cookiesFromBrowser?, userAgent?}`), consumed by both `probe()` and `download()` so the two calls cannot diverge. |
| Why the agent matters | yt-dlp's FAQ notes that a browser's cookies commonly need that browser's User-Agent to pass a bot check; a jar from Chrome alone is not enough. |
| Wire format | The agent is sent as `--add-headers "User-Agent:<ua>"`. `--user-agent UA` is yt-dlp's deprecated alias of the same flag, so herlink emits the current form. |
| Override order | The `--user-agent` flag wins over `userAgent` in `config.json`; an explicit `--arg --add-headers` still lands last in argv and wins over both. |
| Storage | Only `userAgent` is saved in config. Cookie jars and browser cookies stay unpersisted and are redacted from history and logs. No migration: an absent key is the previous behaviour. |

- yt-dlp README: `--cookies FILE`, `--cookies-from-browser BROWSER[+KEYRING][:PROFILE][::CONTAINER]`.
- yt-dlp FAQ: pass the matching User-Agent with exported cookies to avoid bot checks.
- yt-dlp option list: `--user-agent UA` (deprecated alias of `--add-headers "User-Agent:UA"`).

**What landed**

- `src/lib/ytdlp.ts`: `Access` type and `accessArgs()`; `probe()` and `DownloadArgs` take the same
  object, so cache identity, probe argv and download argv all read the same fields.
- `src/lib/read-cache.ts`: `userAgent` is part of the read-cache key, so two agents cannot reuse
  each other's extracted JSON.
- `src/lib/config.ts` / `src/lib/args.ts`: validated `userAgent` config key and `--user-agent`
  flag with config fallback; `CliArgs.access` is built once from cookies, browser cookies and
  the resolved agent.
- `src/lib/queue.ts`, `src/run.tsx`, `src/app.tsx`: the access object is threaded through
  retries, playlists, parallel and scriptable paths.
- `src/lib/help.ts`, `src/lib/i18n.ts`, `README.md`: help and documentation in both locales.

**Verification:** RED observed first in `read-cache.test.ts`, `config.test.ts`, `args.test.ts`
and `ytdlp.test.ts`. Typecheck clean. New and touched tests pass (args/config 64/64; ytdlp's
shared-access and bot-check tests pass; queue access-threading tests pass). PR #9 ran
`npm run verify` green on Node 22, 24 and 26; the local container lost `/usr/bin/sh` and the
esbuild binary mid-run, so `npm run build` could not execute here. No TUI layout change, so no
tmux capture was required. Risk: none (no persisted format, security, public API, concurrency,
CI or deploy change; the flag is additive and the access object replaces two parallel
parameters with one).

### 3.4 Cut — closed and merged

**Status:** closed and merged on 2026-11-24. I published 3.3 through PR #9 at `bfa63f2` and the
cut implementation through PR #10 at `20391e7`. `npm run verify` passed on Node 22, 24 and 26 in
https://github.com/WilberHernan/Herlink/actions/runs/45308309079 and again on `main` in
https://github.com/WilberHernan/Herlink/actions/runs/45312278070. 3.5 does not start until I
authorize it explicitly. The container's `/tmp` disappears during long runs, so I ran each suite
separately and used CI for the full command.

**Design** (research first; yt-dlp primary sources):

| Concern | Decision |
| --- | --- |
| Surface | `--download-sections <spec>` is repeatable, one argv element per range. `--precise-cut` is a boolean that maps to `--force-keyframes-at-cuts`. No config key: a cut is a per-download choice, like subs. |
| Grammar | Local validation mirrors `parse_chapters` in `yt_dlp/__init__.py`: a `*` value is a comma-separated list of `start-end` ranges; an omitted side, negative times and `inf`/`infinite` ends are valid, a bare `-` and `-inf` as an end are not. `*from-url` is accepted. A value without `*` is a chapter regex left for Python's `re` to compile rather than rejected by JavaScript's. |
| Timestamp values | Deliberately permissive shapes (clock, unit suffixes, ISO-8601). yt-dlp's `parse_duration` stays authoritative, so a syntax the project does not reimplement cannot drift. |
| Downloader | A section download cannot use an external downloader: `process_info` in `yt_dlp/YoutubeDL.py` aborts a partial download unless FFmpegFD is active. `--downloader aria2c` is therefore suppressed for that run and the suppression is announced. |
| ffmpeg | Checked before the spawn. A section download without ffmpeg fails with an actionable message instead of a Python traceback after the picker. |
| Exact cuts | `--force-keyframes-at-cuts` re-encodes and is slow, so it is opt-in and refused without a section. The cost is stated when it is used. |
| Bypass | Raw `--download-sections`, `--force-keyframes-at-cuts` and `--no-force-keyframes-at-cuts` are blocked in `--arg` and templates, so validation and the downloader choice cannot be skipped. |
| Retries | Sections and the precise-cut choice travel with the item through queue, queue.json and failed history, so a retry keeps the same window. |

- yt-dlp README: `--download-sections REGEX` is repeatable, `*` means a time range, negative
  timestamps count from the end, `*from-url` uses the URL's own times, needs ffmpeg.
- `yt_dlp/__init__.py` `parse_chapters`: the range grammar, comma-separated ranges, `inf` and
  `infinite`, `-inf` invalid, chapter regex compiled with Python `re`.
- yt-dlp FAQ and issues #8011 / #4216: a cut lands on a keyframe unless the video is re-encoded;
  `--force-keyframes-at-cuts` is the exact, slower option.
- `yt_dlp/YoutubeDL.py` `process_info`: a partial download is aborted unless FFmpegFD drives it.

**Files:** `src/lib/sections.ts` (new), `src/lib/sections.test.ts` (new), `src/lib/args.ts`,
`src/lib/extra-args.ts`, `src/lib/i18n.ts`, `src/lib/help.ts`, `src/lib/ytdlp.ts`,
`src/lib/queue.ts`, `src/lib/queue-store.ts`, `src/lib/failed.ts`, `src/run.tsx`, `src/app.tsx`,
`README.md`, `ROADMAP.md` and their tests.

- **Evidence:** typecheck green; validator 7/7; args 58/58; queue-store 15/15; failed 13/13 with a
  fresh `TMPDIR`; the three cut tests green inside ytdlp; tsup build and bundle budget green;
  `git diff --check` clean. One ytdlp cache test fails on this container and on base `58fa532`
  because `/tmp` disappears mid-run; CI passed the full command on all three Node lines.

- **3.5 Metadata editing — deferred at Phase 3 closure, implemented in Phase 6.3.** The
  `--parse-metadata` literal-escaping plan was gated on the product exposing tag editing;
  Herlink only embedded source metadata with `--embed-metadata`, so the maintainer closed
  Phase 3 on 2026-11-24 without this subphase. Phase 6.3 delivered it through `--title` and
  `--author` (PR #55, 2026-12-17; see 6.3 below).

## Phase 4 — Product

**Status:** closed by maintainer decisions (4.1–4.5, 2026-11-25 to 2026-12-08).

**Objective:** make the product legible and safe to operate before adding more surface.

- **4.1 Docs.** `docs/guide.md`, `docs/faq.md`, `docs/configuration.md`, linked from README,
  with link validation. **Status:** closed by the maintainer on 2026-11-25. Merged to `main`
  as `eceac0d` through PR #16; CI passed `npm run verify` and the startup budget on Node 22,
  24 and 26 at head `bdba85b` (run 45423277198). Route: inline. The validator's own RED/GREEN
  evidence was observed before implementation, and the repository link check resolves every
  relative link and heading anchor.
- **4.2 Layout matrix.** tmux at 40×24, 60×24, 84×30 and 84×44; assert the footer and keys
  are present and not overflowing. **Status:** closed by the maintainer on 2026-12-04. Merged
  to `main` as `8d2caf1` through PR #17; CI runs 46559396502 and 47129524023 completed
  `success` on Node 22.x, 24.x and 26.x. `npm run layout:check` passed locally in tmux 3.8 at
  all four sizes with 24, 24, 30 and 44 captured lines, and in CI on tmux 3.6, where the Node
  26 layout step reported `ok` for all four sizes. Its 10 pure assertions pass in
  `npm run verify`. Route: inline.
- **4.3 Backup/export.** One JSON with config, history and queue; restore with preview and a
  schema-version guard; cookies excluded by default. **Status:** closed by the maintainer on
  2026-12-05. Implemented on `feat/4.3-backup-export` (PR #19, head `4ae78d8`) and merged to
  `main` as `96504c2`. An independent review found two defects the first pass missed — credential
  flags beyond cookies leaking through saved arguments, and `--lang` swallowing `--apply` — both
  fixed and rechecked (no credential-shaped value exported, a hand-edited file sanitized on restore,
  bad locale exits 1 without writing). Tests 15/15 across the three backup files and 143/143 on the
  touched surface. CI passed on Node 22.x, 24.x and 26.x in run 47347067240. Open items: history
  URLs keep their own query tokens, and a corrupt `queue.json` is quarantined by the existing
  loader, so an export reports an empty queue instead of failing. Route: inline.
- **4.4 First run and what's new.** One panel, one demo download, a `seenVersion` marker.
  **Status:** closed by the maintainer on 2026-12-05. Implemented on `feat/4.4-first-run`
  (PR #20, head `35af860`) and merged to `main` as `dbafd08`. Adds a welcome panel shown once
  per app version (`config.seenVersion`), with Esc to dismiss or Enter to start one demo
  download through the normal download flow. Evidence: CI run 47515234488 passed on Node 22.x,
  24.x and 26.x for head `35af860`; local focused tests pass (`config` 11/11, `welcome` 3/3,
  footer/text-gate/layout-matrix 42/42, `app` 123/123), `tsc --noEmit`, `npm run build`
  (bundle budget pass) and `npm run docs:check` pass; real tmux layout matrix ok at
  40x24/60x24/84x30/84x44. Full `npm run verify` not run locally (known Node test-runner
  process-isolation issue in this environment); CI is authoritative. Route: inline.
- **4.5 Settings search.** A filter over the options list. **Status:** closed by the maintainer
  on 2026-12-08. Implemented on `feat/4.5-settings-search` (PR #21, head `881312c`, merged as
  `e3a076f`). The command palette matches the typed query as a prefix (1 char) or as a
  substring (2+ chars) across command name, label, and aliases, so `/tema`, `/theme`, or a
  fragment like `/descarg` finds the command. Evidence: CI run 47957486617 passed on Node
  22.x, 24.x and 26.x for head `881312c`; focused local tests pass (`commands` 17/17,
  `command-menu` 5/5, `footer` 15/15, `app` 98/98), `npm run typecheck`, `npm run build` and
  `npm run docs:check` pass. Full local `npm run verify` was not authoritative in this
  environment (known runner isolation issue); CI is authoritative. Route: inline.

## Phase 5 — Hardening

**Status:** closed by maintainer decisions (5.1–5.5, 2026-12-09 to 2026-12-16).

- **5.1 Diagnostics.** `herlink doctor`, a capped and rotated log, redacted error reports.
  **Status:** closed by maintainer decision (2026-12-09). Implemented on `feat/5.1-diagnostics`
  (PR #22) and merged to `main` as `bb83c4a`. Adds `herlink doctor` (versions, yt-dlp/ffmpeg
  resolution, config/queue/failed/log paths, writable checks, recent redacted errors),
  `~/.local/state/herlink/herlink.log` (JSONL, 1 MiB × 3, best-effort, redacted) and redaction for
  secrets/URL details. CI passed (Node 22/24/26). Route: inline.
- **5.2 Security review.** argv construction, secret handling, file permissions, path
  traversal, raw-arg blocklist, cookie storage.
  **Status:** closed by maintainer decision (2026-12-10). Implemented and merged to `main` as
  `8937e29` (PR #25). Blocks dangerous yt-dlp passthrough hooks/files (`--exec*`,
  `--batch-file/-a`, `--load-info-json`, `--print-to-file`, `--netrc*`, `--plugin-dirs`,
  `--ffmpeg-location`) in `--arg`/templates, redacts credential-bearing persisted args
  (`cookies-from-browser`, `ap-mso`/`ap-username`/`ap-password`, proxy credentials), and
  writes config/history/queue/failed/log/json-store state with owner-only permissions
  (`0600`/`0700`) where supported. argv remains array-based (`spawn`, no shell); filename
  templates reject path traversal/control chars; backup export omits cookie/token secrets and
  restore preserves the local Cobalt token. CI passed (Node 22/24/26). Route: inline.
- **5.3 Cross-platform.** Linux, Termux and Windows (or an explicit statement of what is not
  supported).
  **Status:** closed by maintainer decision (2026-12-12). Linux and Termux remain first-class; Windows
  is supported (best-effort) with real CI evidence (no `android/` changes). Delivered in small verified
  PRs: PR #28 (`aad4ea4`, Windows paths/`.exe` probing/`windowsHide`/Windows CI matrix/docs/tests, CI
  run 48792373478 green: Ubuntu+Windows, Node 22/24/26) and PR #30 (`ce62354`, Windows archive default,
  resolved help paths, Windows path/docs alignment, CI run 48905323629 green: Ubuntu+Windows, Node
  22/24/26). Support matrix and Windows install/verify notes documented; known local full-verify
  flakiness remains environment-only (CI authoritative). Route: inline/small units.
- **5.4 Performance budget.** Startup time, memory, and a regression check for the hot paths.
  **Status:** closed by maintainer decision (2026-12-12). `scripts/startup-bench.ts` enforces measurable
  budgets with `--assert`: `--version` median (5 runs, 600 ms), first-frame import+render (3000 ms),
  first-frame RSS (256 MB) and heap used (96 MB), and a hot-path regression check (`parseProgressLine`,
  200k calls, 500 ms). CI runs it as "Performance budget" on Node 26/Linux. Delivered in PR #34 (`6af69f1`,
  CI run 48961933880 green: Ubuntu+Windows, Node 22/24/26). Local evidence: `--version` 127 ms, first frame
  1926 ms (import 1700 + render 224), RSS 121.7 MB, heap 26.8 MB, hot path 229 ms; `npm run typecheck`,
  `npm run build` (bundle budget pass), `npm run docs:check` pass. Full local `npm run verify` remains
  environment-flaky; CI is authoritative. Route: inline/small PR.
- **5.5 App update check and `/update`.** When a new herlink version is released, detect it without blocking startup (respect offline/Wi-Fi-only/no-update policy and cache the check), show a clear non-intrusive notice, and offer a `/update` slash command (and a CLI equivalent) that updates in place when the install method allows it. Never require visiting the repository manually; when auto-update is not possible (package-manager-owned install), show the exact safe command instead. **Unblocked / planned (2026-12-12):** v0.4.0 is the first normal GitHub Release (`v0.4.0`, release workflow + changelog notes) and the version source of truth is GitHub Releases/tags `vX.Y.Z` (npm remains an optional distribution channel). 5.5 should check GitHub `releases/latest` (cached, non-blocking), compare against the running version, and use an install-method-aware update path (source/git checkout: `git pull --ff-only && npm install && npm run build`; npm global, if/when published: `npm i -g herlink@<version>`); never run destructive auto-updates.
  **Status:** closed by maintainer decision (2026-12-16). Delivered across PR #39 (`ba0c63d`,
  CI run 49174880256 green), PR #41 (`c70aa61`) and PR #45 (`4a1e67e`, CI run 49525215254 green:
  Ubuntu+Windows, Node 22/24/26). `src/lib/app-update.ts` checks GitHub `releases/latest` in the
  background (5 s timeout, 24 h cache at `~/.local/state/herlink/update-check.json`,
  `%LOCALAPPDATA%\herlink\state\update-check.json` on Windows), skips on `--no-update`, saved
  `wifiOnly` and offline, and ignores prereleases. A newer normal release adds a warning dot on
  the product name and the `/update` palette row plus one derived home-screen line that clears
  when no release is known. `/update` opens a dedicated, scrollable screen that forces a fresh
  check (bypassing the cache but still honouring offline/`wifiOnly`) and shows the running
  version, status, detected install method, exact command, release-notes link and a restart
  note; `r` re-checks, `o` opens the notes when a release exists, and `esc` goes back. Nothing
  is applied from inside the running TUI. `herlink update` prints the same install-method-aware
  command and `--apply` runs the safe steps with `spawn` (no shell on Linux, Termux and macOS;
  Windows runs npm's `.cmd` shim through `cmd.exe` with whitelisted tokens); an unrecognised
  install is only described. Help and README updated; the palette slot grew from 6 to 7 rows and the
  home screen was verified at 40x24 and 60x24 in tmux. Route: inline/small PR.
  PR #41 treats a 404 from `releases/latest` as "no public release" rather than a failed check,
  because GitHub answers 404 to an unauthenticated request when the repository is private. The
  repository became public on 2026-12-14 (the empty `AndroidStudioLab` branch was deleted first),
  and the check gets a 200 with `v0.4.0`; `herlink update` reports the running copy as current
  until a newer release is published. The 404 handling stays as the correct answer for a private
  fork.

## Phase 6 — Confidence

**Status:** closed by maintainer decision (2026-12-17; opened 2026-12-16).

**Objective:** make "works on every environment we ship" a verified statement instead of a
best-effort one, then close the last skipped capability.

- **6.1 Windows suite in CI.** Run `npm test` in the Windows job of
  `.github/workflows/ci.yml`, fix the real cross-platform defects it finds, and mark only
  genuinely POSIX-only test harnesses (fake shell binaries, POSIX permission bits) with an
  explicit platform skip and a reason. **Exit:** the Windows matrix runs the same suite as
  Linux, minus documented skips, and is green on Node 22/24/26.
  **Status:** done (PR #53, 2026-12-17). Windows CI now runs `npm test`. Node 22/24/26 Windows:
  758 tests, 704 pass, 0 fail, 54 skipped (52 POSIX shell-script fake binaries, 1 POSIX
  permission-bit test, 1 `/sdcard` absolute-path-alias test). Fixed test isolation bugs
  (HOME vs `USERPROFILE`/`APPDATA`, `configFilePath()` instead of hardcoded paths), path
  expectations (`path.join`, `fs.realpathSync.native`), platform-aware update command
  expectations, and the win32 mode-bit assertion.
- **6.2 Termux verification checklist.** A repeatable manual checklist in the docs (doctor,
  update detection and `--apply`, shared storage, wake lock, clipboard, build) because Termux
  cannot run in CI. **Exit:** the checklist is documented and the maintainer can follow it on
  device. **Status:** documented in `docs/termux-checklist.md` and linked from README, guide
  and FAQ (2026-12-17); accepted at phase closure, with the on-device run left to the
  maintainer.
- **6.3 Metadata editing.** The last skipped capability: title and author editing through
  `--parse-metadata`, with safe escaping and tests. **Exit:** a user can set title/author and
  the embedded metadata is correct. **Status:** done (PR #55, 2026-12-17). `--title` and
  `--author` build `--parse-metadata` pairs with `%` -> `%%` and `:` -> `\:` escaping, reject
  blank/control values, set `title` + `meta_title` and `meta_artist`; new module
  `src/lib/metadata-edit.ts`, tests in `src/lib/metadata-edit.test.ts` and `args.test.ts`,
  help/README/guide updated.

**Phase exit criteria:** 6.1–6.3 are done and the maintainer closes the phase.

**Closed 2026-12-17** by maintainer decision after the merged work and the local
verification pass (typecheck, build + bundle budget, docs check, layout matrix, startup
budget, smoke CLI; 763/764 tests locally with the one documented root-only cache fallback
failure, CI green on Node 22/24/26 Ubuntu+Windows).

---

## Phase 7 — Frontier (proposed)

**Status:** closed (2026-12-24 by maintainer decision; 7.1 toolchain, 7.2 scrollable lists, 7.3 headless retry, 7.4 aria2c progress, 7.5 interface polish audit — all done with merged evidence).

**Objective:** keep the foundation current as the ecosystem moves, turn the stated
limitations into either a solved behaviour or a closed decision, and give the whole
interface the same deliberate polish.

Research checked on 2026-12-17 (primary sources): TypeScript 7.0.2 is npm `latest`
(native Go port announced 2026-07-08, 10x faster than the JS compiler per the
announcement); Ink 8.0.0 requires React 19.3+ and adds `contentOffsetX/Y`,
`clientWidth/clientHeight` in `useBoxMetrics()`, `incrementalRendering` prefix skipping and
a set of terminal rendering fixes (breaking: numeric `minWidth`/`maxWidth`, generic Node
stream types, `useInput` drops unrecognized control sequences); tsup 9.0.0 is current;
Node 22 is in maintenance until 2027-04-30, Node 24 and 26 are the supported LTS lines;
yt-dlp's current release is 2026.12.12.

- **7.1 Toolchain on current majors.** Upgrade TypeScript 5.9 -> 7.0, Ink 7.1 -> 8.0 with
  React 19.3, and tsup 8.5 -> 9.0; adapt to the breaking changes (numeric `Box` width
  constraints, generic stream types where `stdout.columns` is read, dropped terminal
  replies), and record the typecheck and startup-budget deltas. **Exit:** typecheck, build,
  full suite and layout matrix are green on Node 22/24/26 Ubuntu+Windows, with measured
  before/after typecheck time and no startup or bundle-budget regression.
  **Status:** done (2026-12-17). Ink 8.0.0, React 19.3.1, `@types/react` 19.3.4 and tsup
  9.0.0 landed without code changes; TypeScript 7.0.2 runs the typecheck (median 7.2 s ->
  0.72 s, three runs each) and the text gate keeps the 5.9.3 compiler through the
  `typescript-legacy` npm alias because 7.0 ships no stable parser API. Suite 763/764
  (the documented root-only cache fallback failure), build and bundle budget 238 KB,
  layout 10/10, startup inside budget (`--version` ~105 ms, first frame ~1.6 s, hot path
  ~236 ms; the unchanged hot path also moved ~19%, so the delta reads as host variance,
  not a code regression).
- **7.2 Scrollable full-screen lists.** Use Ink 8's `contentOffsetY` and
  `clientHeight`/`measureElement()` to let the finished-files list (and any list that still
  truncates, such as the picker or failed history) scroll instead of ending in `+N more`.
  Keyboard-first: arrows plus page keys, selection and focus preserved, verified in tmux at
  40x24 and 60x24. **Exit:** every finished file is reachable at the smallest supported
  size; layout matrix stays green.
  **Status:** done (2026-12-20). The done screen's file list is a clamped window
  (`filepathWindow`/`nextDoneScroll`), the same pattern as the about/update screens rather
  than Ink `contentOffsetY`: the block is centred content, and a window keeps the summary
  anchored while the `1–5 de 12 archivos` range line says where it sits. Arrows, j/k,
  PageUp/PageDown, Home/End and the mouse wheel move it, and the footer announces `↑↓`
  only while files sit below the window. The picker and history/files lists already scroll
  through `ScrollableList`, so the done list was the only truncating one. Verified in tmux
  at 40x24 and 60x24 with a fake yt-dlp finishing 12 files: `1–5` on arrival, `8–12` after
  End, `2–6` after Home + two Downs. One finding from that capture goes to 7.5: paths still
  shorten at a fixed 60 columns, so at 40 wide they wrap instead of eliding to the pane.
- **7.3 Non-interactive retry.** Give scripts and cron a way to retry saved failures
  without a prompt: `herlink retry --all` re-runs every saved failure with its stored
  options, prints one result line per item and exits non-zero when any item fails. Keep the
  interactive picker as the default. **Exit:** `--all` works with no TTY, refuses when the
  failed list is empty with a clear message, and has tests for success, partial failure and
  option propagation.
  **Status:** done (2026-12-20). `herlink retry --all` replays the failed history through
  `runRetryAll`, which wraps the same `runScriptable`/`runQueue` headless downloads use: a
  saved format replays (`runQueue` now short-circuits a saved choice the same way the
  parallel driver does for a resumed item), a choiceless failure gets a fresh probe and the
  best format, and the format a failed attempt resolved is recorded back so the next retry
  replays it. One line per item (✓ path on stdout, ✗ reason on stderr), successes leave the
  history, failures return with attempts + 1, exit 1 when any item fails (empty history:
  clear message, exit 0). `--all` without `retry`, or combined with `--best`/`--mp3`, is
  refused with its own message. The queue gains an `onItemSettled` hook fired at each item's
  terminal state, never on a network hold. Tests pin the replay, the choiceless probe, and
  the re-record with its grown attempt count.
- **7.4 aria2c progress decision.** Investigate whether external-downloader progress can be
  surfaced honestly (yt-dlp progress output with `aria2c` downloader args, or observing the
  `.aria2` control file/file growth) without unreliable heuristics. **Exit:** either live
  progress works with a fake-downloader test, or the question is closed in `ROADMAP.md` and
  README with the evidence and the UI keeps saying why the bar is static.
  **Status:** done (2026-12-21) — live progress works, from a source neither branch
  expected: aria2c's own console readout. yt-dlp 2026.12.12's `ExternalFD` inherits the
  downloader's stdout (only stderr is captured) and calls `_hook_progress` once at the end,
  but aria2c prints `[#gid done/total(pct%) CN:n DL:speed ETA:...]` about once a second
  even under yt-dlp's `--console-log-level=warn`. `parseAria2cProgressLine` reads those
  ticks and folds them through the same progress state as a template tick (gid as format
  id), only while no template tick has been seen, so native and fragment downloads keep
  their own driver. Measured with aria2c 1.37.0 against a local range server using yt-dlp's
  exact command line: ~1 tick/s through a pipe, and the TUI bar moving (8% · 2.0 MB of
  15 MB · 13 MB/s) with the real yt-dlp + aria2c. Rejected with measurements: watching the
  `.part` size (with `--file-allocation=none` it jumps to the full total within ~1.25 s as
  out-of-order segment writes extend the file), the `.aria2` control file (saved every 10 s
  by `--auto-save-interval=10`, in an internal binary format), and per-instance RPC
  (precise, but a localhost port lifecycle per download for no truer number than the
  readout). A tick that stops matching degrades to the old static bar, never to garbage.
  **Amendment (2026-12-21):** that first claim did not survive contact with a pipe.
  Re-measuring with arrival timestamps showed every readout tick flushing in one burst
  at process exit — aria2c fully buffers stdout when it is not a TTY, and herlink always
  pipes it. Live ticks need line buffering: `stdbuf -oL` restores them at one per
  second (measured), so herlink now runs aria2c through a two-line shim under stdbuf on
  Unix (see 8.2, where the wiring fix that made `--aria2c` reach the download at all
  also landed). On Windows there is no stdbuf and the ticks arrive at the end; the
  up-front notice says so. The tmux captures from the original 7.4 run were the native
  downloader's template ticks — the flag never reached `download()` until 8.2.
- **7.5 Interface polish audit.** Walk every screen and state against one set of rules, from
  a 40x24 phone terminal to a wide desktop: one alignment model (titles, body and commands
  share the same left edge or are centred as a block, never both by accident), one spacing
  scale between sections and rows, action rows that fit the width and read as actions, and
  copy that says what the next key does. The update screen is the first offender: its
  hierarchy, centring, spacing and action affordances need a redesign, not another tweak.
  The 7.2 tmux capture adds one: done-screen paths shorten at a fixed 60 columns, so at
  40 wide they wrap onto a second line instead of eliding to the pane width.
  **Findings from the capture pass (2026-12-21, tmux 40x24 and 60x24):** (1) list screens
  centre the title and subtitle while the rows sit on a left spine — three axes on one
  screen; (2) at 40 wide the picker panel's 28-column floor crushes the info column to
  ~8 columns and the title/meta wrap mid-word; (3) `/update` title/current/message lines
  were never wrapped, so at 40 columns the message truncates mid-word; (4) the footer drops
  `^c` first, so at 40 columns the exit hint vanishes (and on `/about` the scroll hint
  with it) while convenience rows stay; (5) done-screen paths shorten at a fixed 60
  columns and wrap at 40, and with error lines unwrapped the whole block overflows a
  24-row terminal — the centred frame clips the top and pushes the footer off-screen;
  (6) welcome at 40x24 likewise loses its footer off the bottom; (7) history and
  background subtitles truncate mid-word at 40 instead of wrapping. The fixes follow one
  rule set: one left spine per screen (the about model), footer drops keep
  first/`↵`/`esc`/`^c` before convenience rows, and nothing truncates mid-word where
  wrapping is honest.
  Capture each screen in tmux at 40x24 and 60x24, compare, and record the findings here
  before changing them. **Exit:** every screen passes the alignment/spacing checklist at both
  sizes, the update screen is redesigned, and the layout matrix stays green.
  **Status:** done (2026-12-21). Every screen was captured in tmux at 40x24 and 60x24
  before and after the fixes. One spine now: list titles and subtitles sit on the rows'
  left edge (the about model), the about/update document column is the same `boxWidth`
  the input uses, and the update lines wrap at that column instead of truncating. The
  picker stacks info over panel below ~56 columns instead of crushing the info column
  mid-word. Done-screen paths shorten to the real terminal width and error lines take
  one line each (the full text stays in the failed history), so the summary, the list
  window and the footer all stay on screen at 40x24; welcome drops its paragraph gaps
  on compact heights for the same reason. The footer drop order now keeps
  first/`↵`/`esc`/`^c` and sacrifices convenience rows first, so the exit hint survives
  phone width. Exact-repeat errors collapse to one line on the done screen. The capture
  pass also found a crash — a first-attempt 403 threw `invalid itemStateTransition` into
  audio-fallback — fixed ahead of this work in PR #65. Layout matrix green at all four
  sizes; the done-with-errors screen was re-captured at 40x24 (one truncated error
  line, footer visible).

**Researched after 7.1–7.3 (2026-12-20; Parabolic, Tartube and Stacher releases and docs):**
candidates for a later subphase, none scheduled until I pick one — shell completions
(bash/zsh/fish; yt-dlp ships them and the flag table here is already centralized), deno in
`doctor`/`engine` (yt-dlp's YouTube extractor increasingly needs a JS runtime and herlink
only manages yt-dlp/ffmpeg/aria2c today), a first-class `--limit-rate` (Parabolic and
JDownloader expose a speed limit; here it is `--arg` only), channel subscriptions with
scheduled checks (Tartube's core; the largest gap and the one that needs its own scoping),
and winget/scoop manifests once releases carry a portable asset (Stacher ships on winget).
Considered and left out: a browser-extension companion (Parabolic has one; outside the
terminal scope) and split-chapter files (against one-download-one-file unless opt-in).

**Considered and deferred:** adding a second implementation language (Rust/Go native helper)
for the measured hot paths. Node 22/24/26 already starts the built CLI in ~90 ms and keeps
the first frame inside its budget; a second toolchain would add install, Termux, Windows and
release cost for no measured user gain. Revisit only if a profiled bottleneck proves Node
cannot meet a budget. macOS CI is not claimed as a target and stays out of scope unless the
maintainer asks for it.

**Phase exit criteria:** 7.1–7.5 are done or explicitly closed with evidence, and the
maintainer closes the phase.

---

## Phase 8 — Reach

**Status:** closed (2026-12-25 by maintainer decision; 8.1–8.11 all done with merged
evidence. The only remainder is external: Microsoft's merge of winget PR #516219).

**Objective:** be effortless to adopt and to live with: completions in the shell, the JS
runtime yt-dlp increasingly needs, a first-class rate limit, and packaging that meets
people where they are.

- **8.1 Shell completions.** `herlink completions <bash|zsh|fish>` prints a completion
  script: every flag the parser accepts and every subcommand completes, generated from
  the same inventory so it cannot go stale. **Exit:** sourcing the bash output registers
  completion for herlink, and a test pins the generator's inventory to `parseArgs` exactly.
  **Status:** done (2026-12-21). `herlink completions <bash|zsh|fish>` prints the script
  from one inventory in `src/lib/completions.ts`; the drift test extracts the accepted
  flag set from `args.ts` itself and compares. I verified the bash output by sourcing it
  (`complete -p herlink` registers); zsh and fish are covered by structure tests. An
  unknown or missing shell exits 1 with the usage line.
- **8.2 JS runtime for yt-dlp.** yt-dlp's YouTube extractor needs an external JS runtime
  for full support: deno is enabled by default, node >= 22 works when told explicitly
  (yt-dlp wiki, EJS). Herlink only runs on node >= 22, so instead of managing a deno
  binary I lend yt-dlp my own node (`--js-runtimes node:<execPath>`) whenever no deno is
  on PATH — guarded by asking the binary's own `--help` whether it knows the flag, so an
  old yt-dlp never dies on it, and suppressed when the user already picked a runtime
  through `--arg`. `doctor` gained a JS runtime line saying which one will answer.
  **Status:** done (2026-12-21). The wiring pass also found that the parallel driver,
  the sequential driver and `runScriptable` were dropping `aria2c`, `embedThumbnail`,
  `embedSubs`, `sponsorblockMark` and `filenameTemplate` between their options and the
  download call — playlists honored them, single downloads never did, which is why the
  7.4 screenshots showed native progress under `--aria2c`. All three objects now pass
  every field, pinned by threading tests, and the aria2c stdbuf shim (see the 7.4
  amendment) makes the readout live in the TUI: captured climbing 2% → 6% during a real
  aria2c download. The same pass found `herlink doctor` crashing from the bundle since
  its first ship (a source-relative `package.json` path) — the version now arrives from
  the entry point, which resolves it correctly in both layouts. Managed-deno install
  stays rejected: node already satisfies yt-dlp, and a second binary to download, verify
  and update buys nothing node lacks.
- **8.3 `--rate-limit`.** A first-class speed limit flag instead of `--arg` folklore
  (Parabolic and JDownloader both expose one). Candidate.
  **Status:** done (2026-12-21) — named `--rate-limit` because that is yt-dlp's canonical
  flag today (`--limit-rate` survives upstream only as a deprecated alias; `parse_bytes`
  in 2026.12.12 accepts a float with a K/M/G/T/P/E/Z/Y suffix at 1024x, and Aria2cFD maps
  the same value to `--max-overall-download-limit`, so one flag caps both downloaders).
  I validate with that grammar plus > 0 at parse time, thread it through both drivers and
  the headless paths, and let a user `--arg --rate-limit` win by landing later in the
  argv. Captured from a real run: the download invocation carries the flag at 50K.
- **8.4 Subscriptions.** Channel/playlist watching with scheduled checks (Tartube's
  core). The largest gap; needs scoping before it is scheduled.
  **Status:** done (2026-12-21), scoped from Tartube's model (add a channel, check what
  is new against a seen-set, download only the unseen). `herlink watch add <url>` probes
  the list flat and seeds the seen ids, so the first check only reports what arrives
  later; `watch check` reports news without marking it, `watch check --download` fetches
  the fresh entries at best quality and marks each seen only when its download settles
  done, so failures are news again next time. The store is one more json-store document
  (`subscriptions.json`, seen capped at 5000 per watch) and it rides along in backups as
  an optional section. No built-in scheduler — cron pointing at `watch check --download`
  is the schedule, same as retry --all. Deferred, deliberately: a TUI screen, per-watch
  format choice, and an unseeded backfill mode. The TUI screen was re-evaluated on
  2026-12-22 against actual use and stays unbuilt: watch users live in cron and the CLI,
  and the app's centre of gravity is downloading, not browsing — revisit only if usage
  says otherwise.
- **8.5 Packaging.** winget/scoop manifests once releases carry a portable asset
  (Stacher ships on winget). Candidate — depends on a release-asset decision.
  **Researched (2026-12-21):** releases today carry no assets and the package is not on
  npm; the tag workflow already verifies and builds, so a portable zip (`dist` +
  production `node_modules` — 26 MB measured — + `package.json` + a `herlink.cmd`
  launcher, roughly 8–12 MB compressed) attaches cleanly. Winget's community repo
  accepts zip + portable nested installers with a command alias (manifest schema
  1.10, silent by construction), one PR per version under
  `manifests/w/WilberHernan/Herlink/<version>/`. Scoop needs no gatekeeper: a
  `bucket/herlink.json` in this repo (`checkver: github`, autoupdate hash from the
  published `.sha256`), and users add the bucket once. Node >= 22 stays a documented
  prerequisite either way — bundling node (+~30 MB and its own update treadmill) is
  rejected, as is Chocolatey (a moderation queue duplicating scoop + winget).
  **Proposed sequence:** (1) the release workflow publishes the zip and its sha256 on
  tag; (2) the scoop bucket in-repo; (3) the first winget PR once a zip URL exists.
  The maintainer picked this sequence on 2026-12-21.
  **Status:** step 1 done (2026-12-21). The release workflow now attaches
  `herlink-<version>-windows-x64.zip` and its `.sha256` to every tag release: `dist` +
  production dependencies + `package.json` + `LICENSE` + a CRLF `herlink.cmd` launcher,
  assembled with `python3 -m zipfile` so the step needs no zip binary on the runner.
  Measured at 3.8 MB — half my estimate; the production tree compresses well. I simulated
  the assembly locally end to end: the zipped tree runs (`--version`, completions) on
  production dependencies alone, and I confirmed the tree carries no native binaries
  (yoga-layout is wasm), so assembling on ubuntu is safe for Windows. Steps 2 (scoop
  bucket in this repo) and 3 (first winget PR after the first tagged release) remain,
  in that order.
  **Status:** step 2 done (2026-12-21). `bucket/herlink.json` is in this repo with
  `checkver: github` and autoupdate reading the hash from the published `.sha256`; the
  excavator workflow (same shape as the Main bucket) runs every four hours and bumps
  the manifest itself once a tagged release carries the zip — until the first such
  release it stays at the current version and installs nothing, which is exactly the
  quiet state a bucket should sit in. A test pins the manifest version to `package.json`
  and the URL to the asset name the workflow publishes. Step 3 done as far as opening it goes (2026-12-24): the live winget PR is #516219
  (0.6.4 multi-file manifests, herlink.exe portable alias); the 0.6.2 run passed every
  stage including installation validation on a Microsoft agent, and the latest run is
  green except stage 08 (NEUTRAL). The maintainer signed the CLA on 2026-12-24, so
  only Microsoft's merge remains. Two schema facts were learned the
  hard way en route: the community repo no longer accepts singleton manifests, and
  `.cmd` is not a valid portable file — winget needs a real .exe, so the zip carries a
  tiny compiled launcher (`tools/windows-launcher.c`, built in the release workflow and
  compile-checked in CI) next to `herlink.cmd`. Later releases need one such PR each
  (or a `wingetcreate` run) — same loosened cadence as the excavator, on the other side
  of the fence

- **8.6 `--impersonate`.** yt-dlp can impersonate a browser's TLS fingerprint via
  curl_cffi — the defence sites with bot checks actually read, and the missing half of
  the cookies answer in the limitations. Official yt-dlp builds bundle curl_cffi (the
  unix zipimport and 32-bit Windows builds are the exceptions, per upstream's README);
  herlink's managed binary is one of the bundled ones, verified against
  `yt-dlp_linux_aarch64` 2026.12.12 (`--list-impersonate-targets` answers).
  **Status:** done (2026-12-21). `--impersonate [client[:os]]` (bare = any available
  target, upstream's empty-string semantics) threads through probe, download and search
  like `--rate-limit`; `doctor` lists how many targets the active binary offers, so a
  package build without curl_cffi says so instead of failing mid-download. Captured
  from a real run: the probe argv carries the flag, and a binary without curl_cffi
  fails cleanly with the doctor line as the explanation.

- **8.7 Open the finished file.** `o` on the files screen opens the highlighted file
  with the system player; `o` on the done screen opens the newest download. I reuse
  the platform opener `o` already had for URLs (termux-open with its am fallback on
  Termux), and a failure to open surfaces as a transient footer notice instead of
  silence. Status: done (2026-12-21); verified in tmux with a logging opener on both
  screens.

- **8.8 Done screen opens the folder.** When a finished run produced several files in
  one place, `o` on the done screen opens that folder instead of only the first file;
  single downloads still open the file itself. Status: done (2026-12-22) — the target
  choice is a pure helper over the run's filepaths, verified in tmux with a logging
  opener (three files, one folder opened).

- **8.9 Custom player for `o`.** A `player` config key (command line, file appended
  last) lets finished files open in the user's own player (mpv and friends) instead
  of the system default; unset keeps today's opener behavior, Termux included.
  Status: done (2026-12-24). The spawn is detached so the TUI never freezes behind a
  player, and a missing binary fails as a visible footer notice, checked
  synchronously before spawning.

- **8.10 Doctor reports aria2c.** `herlink doctor` now answers whether the optional
  external downloader is reachable, next to ffmpeg and the JS runtime — the three
  things a "why is this not working" session actually asks about. Status: done
  (2026-12-24).

- **8.11 `--concurrent-fragments`.** Parallel fragment downloads for HLS/DASH sources
  (yt-dlp's `-N`, default 1) as a first-class flag, validated like the other numeric
  flags and threaded through both drivers. Status: done (2026-12-24).

**Phase exit criteria:** each subphase is done or explicitly closed with evidence, and
the maintainer closes the phase.

---

## Phase 9 — Maturity (proposed)

**Status:** ready-to-close (2027-01-01). 9.1–9.3 and 9.5–9.9 shipped with merged evidence and real-usage verification; 9.4 (npm publish) is parked by maintainer decision, not by code. The maintainer closed Phase 8 and asked to keep
maturing the product; the order below follows the anti-bloat rule — only what real
users will certainly use, each unit verified with a real-usage run as well as tests.
The maintainer's own feedback on 2026-12-25 puts the update flow first: a user
should never have to copy a command by hand to stay current.

- **9.1 Update from inside the TUI.** `/update` today prints the install-method
  command and asks for a restart (the 2026-12-14 decision log entry records why:
  applying from inside the running TUI mutates the checkout the process is reading).
  The maintainer reversed that on 2026-12-25 — manual commands are the friction
  users feel, and mature TUIs (OpenCode's `upgrade`, researched 2026-12-25) detect
  the install method from the running binary, run that method's own update steps,
  refuse when it is unsafe, and surface failures with the manual command as the
  fallback. Herlink already has that shape at the CLI layer: `herlink update
  --apply` runs whitelisted, shell-free steps per method (`update-cli.ts`).
  **Design:** the available screen asks "update now?" (`y`/`esc`); on yes the TUI
  exits cleanly and the steps run in the install root with live terminal output —
  git: `pull --ff-only`, `npm install`, `npm run build`; npm (once published):
  `npm i -g herlink@<version>` — then herlink relaunches with the same argv. Guards:
  refuse while downloads are active, refuse unknown/portable installs (printed
  instructions only, as today), one update at a time, stop at the first failed step
  and print the manual command. A preflight catch to fold in: `--apply` runs its
  steps in the process cwd today, so the install root must be resolved and passed
  as the steps' cwd or a from-home update fails in a non-repository.
  **Exit:** from a git checkout, `/update` → yes → updated and relaunched at the new
  version without user shell commands; the failure path is verified live to land on
  the manual steps, never on a half-applied tree presented as success.
  **Status:** done (2026-12-25). The screen asks «¿La actualizamos ahora?» (`s`/`esc`);
  yes exits the TUI cleanly and `run.tsx` applies the whitelisted steps in the
  resolved install root with live output, then relaunches with the launch URLs
  stripped so nothing downloads twice. While downloads run the offer is a refusal;
  unknown and not-yet-npm installs keep the printed manual text. The preflight
  `--apply` cwd bug is fixed by the same root resolution (`installRootFor`).
  Verified live in tmux against a simulated checkout launched from $HOME (steps
  logged in the checkout root): the success path relaunched at the new version
  with zero manual commands, a failing build step stopped with the manual
  command as fallback, and a busy queue refused and stayed put.
- **9.2 Playlist entry selection.** Today a playlist paste offers whole-list quality
  strategies (MAX, 360p, AUDIO) and a window, but never *which* entries: the user who
  wants three videos out of forty must paste them one by one. The candidate: after
  the flat probe, list the entries in the existing scrollable picker, let the user
  mark a subset (and ranges by number), and queue only those at the chosen quality.
  Headless form: `--playlist-items` passthrough is yt-dlp's own grammar
  (`1,3,5-7`), so the TUI picker and the flag share one selection model.
  **Exit:** a marked subset downloads exactly those entries, in a real run; the
  unmarked ones never reach the queue.
  **Status:** done (2026-12-25). The strategy picker gains «Elegir videos (N)», which
  flat-lists the playlist into a marks screen (space toggle, `a`/`n`, digit jump,
  `r` ranges; everything starts marked) and returns to the strategies with the
  cursor on MAX; the marks ride the resolved choice into the per-entry window,
  progress totals only the selection, and unknown-count playlists hand yt-dlp the
  same set as `--playlist-items`. The headless flag shares the grammar (validated
  at parse time) and resolves scriptable runs to playlist MAX carrying the marks.
  Key input folds through a pure reducer char by char, so a pasted `2-3` burst
  behaves like slow typing. Verified live in tmux with a fake playlist engine:
  `n` + range `2-3` downloaded exactly entries 2 and 3, `--playlist-items 3`
  headless downloaded only entry 3, and the screen holds up at 40 columns.
- **9.3 Per-watch format.** `watch add` takes the format the watch downloads at
  (`--mp3` for music channels, best otherwise) instead of always best — the deferred
  half of 8.4. Small, and it closes the cron use case end to end.
  **Status:** done (2026-12-25). `watch add <url> --mp3` stores `format: 'mp3'` on
  the watch (absent means best, so pre-9.3 rows and backups parse unchanged;
  unknown format values drop to the default instead of failing the load).
  A downloading check runs scriptable in the watch's format, `list` and the
  `added` line tag mp3 watches, and `--mp3` with `--best` together is a usage
  error. Verified live with a fake engine: add seeded two videos, the check
  downloaded only the premiere with `-x --audio-format mp3` in the argv.
- **9.5 Background-finish notice.** A run that ends while the user is elsewhere
  (sent behind the home screen with `^f`, or finished after a picker-cancel) used
  to end in silence: no beep, no line, nothing to find when they look back. It now
  rings the terminal bell once and leaves a footer notice — full or partial,
  counted — until the next keypress. Ending on the done screen itself stays
  silent, and a nothing-landed abort stays silent too.
  **Status:** done (2027-01-01). Verified live in tmux under `script`: the bar was
  on the downloads screen, the run was detached with `^f`, and at finish the raw
  output carried exactly one BEL byte with the notice painted in the footer
  while the home screen kept the user's place.
- **9.6 Shortcuts help (`?`).** Every screen's footer shows only that screen's
  keys, so a first-time user met the advanced keys (mark ranges, `^f`, `s` on
  update) only by wandering into them. `?` from anywhere now opens a shortcuts
  document grouped by place, generated from the same hint table the footers
  render, so it can never list a key a screen does not have — the pattern
  lazygit (`?` menu), OpenCode (help dialog / which-key) and Textual all share,
  ported as plain text so Windows, Linux and Termux compose it identically.
  **Status:** done (2027-01-01). The document rides the about screen's layout and
  scroll model; `?` never fires while typing a URL or a search query; every
  footer's last row is `? atajos` where width allows. Verified live in tmux:
  opens from home, scrolls through every group, Esc returns to the exact screen
  it came from, and a pasted URL containing `?` stays a URL.
- **9.7 The finish notice survives the process.** The 9.5 footer notice lived
  only in memory: closing herlink (or a kill) after a background finish erased
  the news. The counts now persist in `queue.json` (`pendingNotice`, counts
  only — the line re-renders in the current locale), the next launch
  re-announces them once on the input screen, and the first keypress
  acknowledges and clears them on disk. Junk values in the file read as absent
  rather than failing the queue load.
  **Status:** done (2027-01-01). Verified live in tmux: a background finish
  persisted the counts, the app died untouched, a plain relaunch re-announced
  exactly once, the first keypress cleared disk, and a second relaunch stayed
  silent.
- **9.8 Release provenance.** Every release zip now carries a signed GitHub
  artifact attestation (`actions/attest@v4`, Sigstore-backed): the claim binds
  the exact bytes to this repository, this workflow and this tag, so anyone can
  verify origin with `gh attestation verify` instead of trusting a hash alone.
  The attestation runs after the upload, and a test pins the step, its two
  permissions and that order so it cannot silently disappear. It proves where
  the file came from, never that the code is safe.
  **Status:** done (2027-01-01). Workflow YAML only — no shipped code changes, no
  new dependency in the product, identical on Windows, Linux and Termux because
  verification happens on the download, not the platform. First attested zip is
  the next release's.
- **9.4 npm publish.** Publishing the package and flipping `HERLINK_ON_NPM` (the
  documented switch in `docs/releasing.md`) so `/update` can offer the npm command
  to installs that detect as npm. Blocked on the maintainer's npm credentials and
  decision, not on code.
  **Parked (maintainer decision, 2026-12-26):** development continues without it.
  State when parked: account created, `herlink@0.6.3` staged (name reserved,
  placeholder public), the exact-tag tarball kept for the resume. The registry
  now refuses new authenticator-app (TOTP) enrollment server-side; the remaining
  paths are the passkey in Chrome Android or a granular bypass token typed by the
  maintainer in his own terminal. Git installs keep updating in-app meanwhile.
- **9.9 Portable Windows in-app update.** The manual portable install (the
  release zip with `herlink.exe`/`herlink.cmd`) used to fall through to
  `unknown` and print manual text, while Scoop and winget own the same layout.
  The latest-release check now reads the published zip asset's `browser_download_url`
  and GitHub `digest` (`sha256:`) and carries it in the update cache. Detection
  recognises a portable install by its own manifest + built CLI + launcher,
  classifies Scoop/winget paths as manager-owned, and resolves the install root.
  On Windows, `/update` offers the same in-place apply for a portable install
  only when the release carries a verifiable zip: it downloads, verifies the
  SHA-256 digest, extracts with a zip reader that refuses traversal, absolute or
  drive paths, symlinks, CRC/size lies and oversize expansion, validates the
  staged `package.json` version, mirrors the old install, swaps, and rolls back
  on any failure. The running Windows launcher may stay locked, so the old
  `herlink.exe` is kept only when the OS refuses that swap and the rest of the
  install is new; Scoop and winget keep their manager command and are never
  file-swapped.
  **Status:** done (2027-01-01, local unit). Unit tests cover asset parsing,
  cache round-trip, detection/root resolution, safe extraction refusals, verified
  swap, digest-mismatch refusal, CLI/TUI portable apply wiring, and manager/asset
  fallbacks. Live verification: a simulated portable install updated end to end
  against a local verified zip (version swapped, user file kept, old launcher
  kept when absent from zip), and a bad digest stopped before touching files.

Explicitly not queued: a TUI screen for watches (rejected on usage evidence in
8.4), bundling node or deno (rejected in 8.2/8.5), and a renderer migration (no
measured Ink failure, §15 of `docs/ideas.md`).

**Phase exit criteria:** each picked subphase ships with merged evidence and a
real-usage verification, and the maintainer closes the phase.

---

## Decision log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-03 | Phase 1 is the P0 set, not a feature phase | Enforcement and durable state make every later phase cheaper; features can wait |
| 2026-11-03 | Only the maintainer closes a phase | The agent can verify work but cannot judge product completeness |
| 2026-11-03 | Queue persistence stores the chosen format, not the format list | A resume must reproduce the decision, not re-litigate it |
| 2026-11-03 | Failures are durable; cancellations are not | A cancellation is a decision, a failure is an unfinished job |
| 2026-11-07 | Failed history keeps one row per URL, not per format | Two rows for one link make "retry all" download it twice; the newest attempt replaces the row |
| 2026-11-03 | Drop Node 18 and 20; require >=22 | Both lines are end-of-life; testing them would be a false promise |
| 2026-11-03 | One download is one file | A loose sidecar is cleanup the user never asked for |
| 2026-12-14 | Releases are batched and cut only for user-visible work, never per merge | A tag on every pull request teaches users to ignore the update notice; the notice is only as useful as the notes are honest |
| 2026-12-14 | The changelog entry is the GitHub Release body, written in the first person | One text to maintain, and the `Release` workflow extracts it, so the notes and the changelog cannot drift |
| 2026-12-14 | The version bump, tag and publish stay with the maintainer | A release is a product statement; the maintainer decides the version, the moment and the tag |
| 2026-12-14 | `/update` opens a screen and never applies an update from inside the running TUI | `git pull`, `npm install` and `npm run build` would mutate the checkout the process is reading; the screen prints the exact command and asks for a restart |
| 2026-12-14 | The explicit update check bypasses the 24 h cache but still honours offline and `wifiOnly` | The user asked now, so a day-old answer is not one; a held connection is still a real reason to skip |
| 2026-12-16 | Resolve the running script's real path to its package root when detecting the install method, and give an unrecognised install manual instructions instead of a guessed npm command | The documented `git clone` + `npm link` installs a bin symlink, so `argv[1]` and the working directory do not name the checkout; guessing `npm i -g` sends the user to a 404 when the package is not published |
| 2026-12-16 | On Windows print the git update steps one per line and run `--apply` tokens through `cmd.exe` | PowerShell 5.1 has no `&&`, and Node refuses to spawn npm's `.cmd` shim without a shell; whitelisting the fixed tokens keeps shell syntax out |
| 2026-12-16 | Phase 6 runs the suite on Windows and skips only POSIX-only harnesses | "Works everywhere" needs the same tests on Windows; a shell-script fake or a POSIX permission bit is a harness limit, not a product exemption |
| 2026-12-17 | Title/author editing uses leading-space literal `--parse-metadata` with `%` and `:` escaping, setting `title` + `meta_title` and `meta_artist` | yt-dlp treats any non-field FROM side as an output template; escaping `%` prevents template expansion and `:` prevents splitting, while meta_* guarantees the embedded tag wins over source fields without changing the filename for author |
| 2026-12-24 | Phase 7 closed by maintainer decision; Phase 8 continues with only the winget merge outstanding |
| 2026-12-25 | Phase 8 closed by maintainer decision; Phase 9 proposed with playlist entry selection first | 8.1–8.11 all shipped with merged evidence (completions, JS-runtime lending, rate limit, subscriptions, packaging, impersonation, open file/folder, custom player, doctor aria2c, concurrent fragments); the winget submission is fully ours-done — CLA signed, pipeline green bar a NEUTRAL stage 08 on the 0.6.3 run — and waits only on Microsoft's merge, which does not block closing. The maintainer then redirected the front of the queue the same day: `/update` must ask and apply in place instead of printing commands to copy by hand, so in-app auto-update leads Phase 9, ahead of playlist entry selection, per-watch format and the maintainer-gated npm publish | 7.1–7.5 all shipped with evidence (toolchain #61, scrollable lists #62, headless retry #63, aria2c progress #64, polish audit #66 plus the audio-fallback crash fix #65 found during it); the winget submission passed every pipeline stage and now waits on the maintainer's CLA signature and Microsoft's merge, neither of which blocks closing Phase 7 |
| 2026-12-25 | 9.1 shipped: /update asks and applies in place, then relaunches — the 2026-12-14 sit-out is superseded with guards | The maintainer reversed that entry the same day (copying commands is the friction users feel; OpenCode's updater is the professional shape). The guards mirror its refusals: never while downloads are active, never on unknown or not-yet-published installs (printed manual text), whitelisted shell-free steps in the resolved install root, stop at the first failure with the manual command as fallback, and a relaunch that strips the launch URLs so nothing downloads twice. Verified live in tmux: success, build-failure fallback, and busy refusal |
| 2026-12-25 | 9.2 shipped: playlist entry selection in the TUI and headless --playlist-items | One grammar (yt-dlp's 1,3,5-7) shared by picker marks and the flag; the per-entry window iterates only the marks and counts progress against them, unknown-count runs pass --playlist-items to yt-dlp, and scriptable runs resolve to playlist MAX carrying the selection instead of a single-video best. Verified live in tmux (marks, burst-typed range, cursor back on MAX, exactly the marked entries in the engine log; clean at 40 columns) |
| 2026-12-25 | 9.3 shipped: per-watch format (watch add --mp3) | The deferred half of 8.4: a music channel's cron check now downloads mp3s without anyone remembering a flag, because the format lives on the watch row (absent = best, junk values parse as absent so old backups and forward files stay safe). Verified live: seeded add, tagged list, premiere downloaded with audio args in the argv, conflicting flags refused |
| 2027-01-01 | 9.5 shipped: a background finish rings once and leaves a footer notice | A long download sent behind the home screen used to finish in silence; now the terminal bell and a counted footer line (full or partial) announce it without ever stealing the screen, and the done screen / empty aborts stay silent. Verified live: exactly one BEL byte in the raw output at finish, notice painted at home |
| 2027-01-01 | 9.6 shipped: ? opens a generated shortcuts document | Footer-only discoverability hid the advanced keys; the ecosystem standard (? help: lazygit, OpenCode, Textual) lists them by place. Generated from the same hints() table the footers render, riding the about layout/scroll, so it cannot drift; plain text so all three platforms compose it the same. Verified live in tmux (open/scroll/return; URL-embedded ? untouched) |
| 2027-01-01 | 9.7 shipped: the background-finish notice persists in queue.json and re-announces once | 9.5's notice was memory-only, so exiting after a background finish erased the news. Counts (never copy) now ride the durable queue: persisted at finish, re-announced on the next plain launch, cleared on disk at the first keypress; junk values parse as absent. Verified live end to end in tmux |
| 2027-01-01 | 9.8 shipped: release zips carry a signed provenance attestation | A hash proves integrity, not origin. GitHub's first-party attest action signs the exact zip bytes against this repo, workflow and tag (SLSA build level 2), verifiable with gh attestation verify; running it after upload means a failure cannot leave a published-but-unattested asset looking complete. Workflow-only, so all three platforms inherit it for free |
| 2026-12-25 | The interface voice is a mature, warm, Colombian register and the built-in demo download is removed | The maintainer asked for Cortázar-grade precision — everyday words chosen one by one, poetry as depth without romantic excess or peninsular office diction — and for screen composition that stays attached at every title length; both are now rules in AGENTS.md. The welcome panel no longer queues anybody's video: Enter simply starts, and his tagline text stays untouched. The downloading row's detached gauge is the first composition fix queued under the new rule |
| 2026-12-21 | Phase 7 ready to close (7.1–7.5 done); Phase 8 opened with shell completions first | The maintainer told me to continue with the researched candidates rather than stop at a ready-to-close report; completions is the cheapest candidate that touches every shell user, and its inventory can be drift-guarded against the parser itself |
| 2026-12-17 | Phase 6 closed; Phase 7 proposed with toolchain upgrades, scrollable lists, headless retry and an aria2c decision | Ink 8 directly supplies scrollable views for the `+N more` limitation and TypeScript 7 speeds the gate; the headless retry and aria2c questions are the remaining stated limitations worth closing before claiming a complete product |
