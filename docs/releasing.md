# Herlink — release guide

A release is a dated, versioned statement to the people who use herlink: *this is what
you get today that you did not have before, and this is how you move to it.* It is not
a receipt for a merge. The changelog entry is the GitHub Release body — the `Release`
workflow copies the versioned section of `CHANGELOG.md` verbatim — so the note is
written once, for the person reading it after an update, and never generated from
commit titles.

This guide is the long form of the rule in [`AGENTS.md`](../AGENTS.md). It answers the
three questions a release raises: when it is worth cutting, how to choose the version,
and how to write and publish the note.

## The three questions before any release

1. Has something changed that a user can see or feel?
2. Is that change merged, verified and documented on `main`?
3. Is now a better moment to say it than the next real change?

If any answer is no, there is no release. A tag is cheap to create and expensive to
take back: it is public, it feeds the in-app update check, and users remember being told
about a change that did not matter.

## When to release

Cut a release when at least one of these is true and the change is already on `main`:

- A user can do something new, or do something old in a noticeably better way.
- A user-visible bug is fixed.
- A security, privacy or data-safety problem is fixed.
- Compatibility moved: a newly supported OS or terminal, a Node, yt-dlp or ffmpeg
  requirement users must meet, or a break they have to act on.

### When not to release

These ride along with the next real release. On their own they are not a release:

- Documentation, README, comments or the docs site.
- Tests, CI, lint, build scripts, release tooling.
- Internal refactors with no observable change.
- Dependency bumps, formatting, dead-code removal.
- An unreleased or unmerged feature.
- "It has been a while" with an empty changelog. `release:check` refuses an entry with
  no user-facing line for a reason.

The Conventional Commits mapping says the same thing mechanically: `fix` maps to
`PATCH`, `feat` to `MINOR`, and `BREAKING CHANGE` to `MAJOR`, while `docs`, `test`,
`ci`, `chore` and `refactor` carry no implicit version. A commit type that does not move
the version is not, by itself, a reason to tag.

### Batch, do not drip

One merged pull request is not one release. Collect coherent user-visible changes and
cut one release that explains them together. A release whose only note is "fixed a typo
in the README" trains people to ignore the update notice.

At the same time, do not hoard a user-facing fix behind an unfinished feature: a correct
PATCH can go out on its own, and the feature ships when it is ready. Two releases in one
day usually mean one of them should have waited, unless the second is a hotfix.

### Pre-releases

Tags like `v0.5.0-rc.1` are for testing a risky change with real users. The in-app check
ignores prereleases on purpose, so an `-rc` never lights the update notice; announce it
where testers will see it. Promote to the final `vX.Y.Z` only after it holds.

## What ships with a release

The tag workflow attaches one asset besides the notes: `herlink-<version>-windows-x64.zip`
(the built `dist/`, production dependencies, `package.json`, `LICENSE` and a `herlink.cmd`
launcher) plus its `.sha256`. That zip is what Scoop and winget point at, so its name and
contents are a publishing contract: do not rename it or drop the hash file without updating
the manifests that reference it. Node >= 22 stays a prerequisite the zip does not bundle.
The Scoop manifest in `bucket/herlink.json` bumps itself: the excavator workflow runs
`checkver` against the latest tag every four hours and commits the new version and hash
(read from the published `.sha256`), so a release needs no manifest edit by hand.

## Choosing the version

The project follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).
The tag carries the `v`, the version does not: `v0.5.0` tags `0.5.0`.

| Change | Version | Example |
| --- | --- | --- |
| Breaking change users must act on | MAJOR (`X.0.0`); while `0.x`, the MINOR slot (`0.X.0`) | a flag removed, a config or state schema the old build cannot read |
| New user-facing feature, backwards compatible | MINOR (`0.X.0`, `X.Y.0`) | `/update`, a new flag, a new output default |
| User-visible fix, backwards compatible | PATCH (`0.x.Y`, `X.Y.Z`) | a crash, a wrong path, a truncated name |
| Docs, tests, CI, refactor only | no release | — |

When in doubt between MINOR and PATCH, ask whether the user gets a new capability. A new
capability is MINOR; making existing behaviour correct is PATCH. When in doubt between
PATCH and the breaking slot, ask whether an existing setup keeps working unchanged. If it
does not, it is breaking, and the note must say so first.

The maintainer decides the version. A contributor may propose one in the pull request;
the release pull request is where it becomes real.

## Writing the note

The changelog entry *is* the note. The `Release` workflow reads the `## [version]`
section of `CHANGELOG.md` and uses its text as the GitHub Release body, so there is one
text to maintain and the two cannot drift.

### Voice

Write in the first person, as the maintainer talking to the user: "I added…", "I fixed
the case where…". This is the same rule as the rest of the written work in
[`AGENTS.md`](../AGENTS.md), and it is what makes a note read like a person instead of a
changelog dump. The opening sentence is always `I`; a bullet may drop the pronoun when
the sentence reads better without it ("`--no-update` now also skips the check"), but the
note never turns into impersonal corporate prose.

Say what the user gets, not what the code does. "`--precise-cut` lands the cut on the
exact frame instead of the nearest keyframe" is a note. "Refactored the section parser and
added an option" is a commit message.

### Structure

Follow [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) headings, in this
order, using only the ones that apply:

- `### Added` — a new capability.
- `### Changed` — existing behaviour that is different now.
- `### Deprecated` — still works, but will be removed.
- `### Removed` — gone.
- `### Fixed` — a bug that is now correct.
- `### Security` — a vulnerability or data-exposure fix.

The `## [version] - YYYY-MM-DD` heading opens the entry. The date is the day the release
ships, not the day the work started. No `[Unreleased]` section sits at the top: the gate
rejects an unreleased top entry, because a release must name the version it publishes.
Draft in the pull request description while you work; write the entry when the version is
decided.

### Rules for a bullet

- One sentence, one visible effect. If a bullet needs an "and", it is probably two
  bullets.
- Name the command, flag, file or message the user will see, exactly as it ships.
- No file names, commit hashes, module names, test counts or internal identifiers unless
  the user types them.
- No "refactor", "cleanup", "bump", "improve" or "various fixes". Say what changed for
  the user.
- Group under the right heading; do not repeat the same change in two sections.
- Link a guide section when a change needs a longer explanation, and keep the note short.
- Wrap at the width the file already uses; do not reflow the whole changelog.

### Breaking changes

If the version slot is breaking, the entry opens with `### Changed` and states the break
and the migration in its first bullets, before anything else. A user who reads only the
first line must know they have to act.

### Worked example

```markdown
## [0.5.0] - 2026-12-20

I focused this release on making updates safe to run from the app itself.

### Added

- `/update` and `herlink update` show the exact command for how this copy was
  installed; `--apply` runs those steps without a shell.
- The home screen shows one short notice when a newer release exists, at most once a
  day and never on a metered connection when `wifiOnly` is set.

### Fixed

- A release lookup that GitHub answers with 404 is treated as "no public release"
  instead of a failed check, so a private fork stays quiet instead of warning.
```

The entry names what the user gets and the visible strings, and never mentions the pull
request, the tests or the workflow.

### What never goes in

- The pull request number, branch name or a link to the diff.
- "Refactored", "cleaned up", "bumped dependencies", "updated CI".
- A test count, coverage number or bundle size, unless it is a user-facing limit.
- Apologies, process commentary, or a description of how the work was done.

## Publishing a release

The sequence reads one version from end to end. Run it from a clean `main`.

1. **Decide the version** from the table above, and confirm `main` is green and contains
   every change the note will mention.
2. **Branch** from `main`: `release/vX.Y.Z`.
3. **Bump the version** in `package.json` and `package-lock.json` with
   `npm version X.Y.Z --no-git-tag-version`, which updates both.
4. **Write the entry** at the top of `CHANGELOG.md` in the format above.
5. **Verify locally**: `npm run verify` and `npm run release:check`. The checker requires
   `package.json` and the top entry to agree, the entry to have a bullet, and a tag at
   `HEAD` to match when one exists.
6. **Open the release pull request**, let CI pass on Node 22/24/26 on Ubuntu and Windows,
   and squash-merge to `main`. The version exists only once it is on `main`.
7. **Tag the merged commit** and push the tag:
   `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.
8. **Let the `Release` workflow publish.** It verifies the tag, runs the gates, extracts
   the entry and creates the GitHub Release with that text, uploads the portable zip
   and its `.sha256`, then signs the zip's provenance with a GitHub artifact
   attestation. It fails instead of publishing a mismatched version.
   the entry and creates the GitHub Release with that text. It fails instead of
   publishing a mismatched version.
9. **Check the result**: the Release page shows `vX.Y.Z`, the note renders with its
   headings, the tag points at the merge commit, and the zip verifies with
   `gh attestation verify herlink-X.Y.Z-windows-x64.zip --repo WilberHernan/Herlink`
   (it proves the file came from this repository's release workflow at that tag —
   origin, not safety).
   headings, and the tag points at the merge commit.
10. **Close the loop**: an installed copy whose 24-hour cache has expired sees the new
    version through `herlink update` and shows the home-screen notice. A copy installed
    from a git checkout updates with
    `git pull --ff-only && npm install && npm run build`.

### After the tag

- Never move, delete or re-point a published tag. If the release is wrong, fix forward
  with the next patch and say what it fixes.
- Never re-publish the same version with different contents. A version is immutable.
- npm publishing is optional, separate and never part of the tag flow. When herlink is first published, flip `HERLINK_ON_NPM` in `src/lib/app-update.ts` so npm-shaped installs are handed the npm command again — until then they get the manual path, because the command would only 404. It runs the same
  gates through `prepublishOnly`.

## What the gates enforce

`npm run release:check` and the `Release` workflow own the mechanical truth:

- `package.json` and the top `CHANGELOG.md` entry agree on the version.
- A tag at `HEAD`, when present, matches that version.
- The entry has at least one user-facing bullet.
- `npm run verify` passes on the exact tagged commit.

They do not decide whether the release is *worth* it. That judgment is what this guide
describes, and it belongs to the maintainer.

## Who decides

The maintainer decides the version, the moment and the tag. A contributor stops at a
green pull request: they may propose a changelog bullet and a version in the description,
but the version bump, the tag and the publish belong to the maintainer. This is
deliberate — a release is a product statement, not a side effect of a merge.
