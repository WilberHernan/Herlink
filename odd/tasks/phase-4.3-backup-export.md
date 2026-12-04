# Phase 4.3 — Backup/export
Branch: feat/4.3-backup-export · Base: 8d2caf1 (main after PR #17) · Delivery: work-unit commits on the feature branch; PR and merge remain the maintainer's decisions · Runner: `node --import tsx --test "<file>"` file by file in this container; canonical `npm run verify` runs in CI on Node 22, 24 and 26.

## Specs

S1 — ROADMAP.md, verbatim: "- **4.3 Backup/export.** One JSON with config, history and queue; restore with preview and a schema-version guard; cookies excluded by default."

S2 — Maintainer's authorization, verbatim: "sii dale arranca". It follows the agent's statement: "No arranqué 4.3. Queda esperando tu autorización explícita para empezar 4.3." Scope: start and implement only Phase 4.3; Phase 4.2 was closed by the maintainer on 2026-12-04; only the maintainer closes Phase 4.3.

S3 — AGENTS.md, verbatim: "The agent never closes a phase. When every subphase and exit criterion is met, report `Phase N ready to close` with the evidence and stop. Only the maintainer closes a phase, explicitly."

S4 — Acceptance derived from S1: `herlink backup export <file>` writes one JSON document carrying the config, the recent-URL history, the failed history and the durable queue; the document has an explicit `schemaVersion`; `herlink backup restore <file>` validates that version and prints a preview without writing; `--apply` is required to write; cookie material and credential-shaped values are excluded by default; the pure schema and sanitization logic has a RED test observed before implementation; the existing gates keep working; nothing under `android/` is touched.

## Tasks

T1 — S1, S4: define the backup schema, validation, cookie/credential sanitization and restore helpers with their tests. Route: inline. Status: done.

T2 — S1, S4: wire `herlink backup export` and `herlink backup restore`, including the preview/apply boundary and localized help. Route: inline. Status: done.

T3 — S1, S4: document the command and schema in the repository docs, update the roadmap evidence, run the applicable checks, commit and push. Route: inline. Status: done locally; push and PR wait for the maintainer.

## Log

L1 — Maintainer's request, verbatim: "sii dale arranca".

L2 — Start state: PR #17 is merged to `main` as `8d2caf1`; PR #18 (the 4.2 closure note) is open and is not merged by the agent. This branch starts from `origin/main` at `8d2caf1`; Phase 4.3 is the only subphase in scope and remains open until the maintainer closes it.

L3 — Primary sources checked before code: the Node.js `fs/promises` documentation confirms that `rename` replaces an existing file and that `writeFile` truncates; the same documentation and the repository's existing `json-store.ts` use the temp-file + rename pattern for durable state. NIST SP 800-63B treats authentication secrets and session cookies as material that must not be exported casually, which supports excluding cookie/credential-shaped values by default. The existing `failed.ts` already redacts secret flags, while `queue-store.ts` does not sanitize `extraArgs`; the backup layer therefore needs its own explicit exclusion rule instead of assuming every source is clean.

L4 — Planned interface: `herlink backup export <file>` and `herlink backup restore <file> [--apply]`. Restore without `--apply` is read-only and prints the schema, counts and target files; `--apply` performs the writes. The backup carries `schemaVersion`, `createdAt`, `config`, `history` (recent URLs), `failed` (failed history) and `queue`. Cookie flags (`--cookies`, `--cookies-from-browser` and cookie-shaped `--add-header`) are removed from queue/failed arguments, and `cobalt.token` is omitted from the config. No cookie jar or browser cookie store is ever copied.

L5 — RED observed before implementation: `src/lib/backup.test.ts` failed with `ERR_MODULE_NOT_FOUND` for `./backup.js`; after the module existed, the round-trip test failed with `+ token: undefined` against the sanitized config. GREEN observed after the module and the canonicalization landed: 6/6 in `src/lib/backup.test.ts`. T2 then added `src/lib/backup-cli.test.ts`; the focused RED/GREEN for the whole surface is 9/9. `tsc --noEmit` exits 0.

L6 — Differential check for the shared stores: the full suite cannot spawn child processes in this container (`spawn /usr/bin/node ENOENT` under the syscall shim), so it ran in-band with `--test-isolation=none`. Base `8d2caf1` reports 696 tests / 15 failures; the feature branch reports 705 tests / 15 failures with the identical names (theme, buildDownloadArgs, engine, storage and probe tests). The touched surface alone runs 137/137: config, history, queue-store, failed, i18n, commands, engine-cli, args and both backup files. No new failure.

L7 — End-to-end with the built CLI: export wrote a `600` file with no `SECRET-TOKEN`, no `--cookies`, no cookie header; the preview wrote nothing; `--apply` restored the queue without cookie args and kept the machine's own Cobalt token. `npm run build` passes with the backup chunk loaded on demand; the total stepped from 199 KB to 208 KB, so `scripts/bundle-budget.ts` raised its documented total cap to 220 KB (entry and largest-chunk limits unchanged). `npm run docs:check` and the 10 layout assertions pass. CI remains the authoritative gate for `npm run verify` and is pending until the branch is pushed.

L8 — Independent verifier found two blockers, both fixed in the correction batch. B1: `--password`, `--username`, `--video-password`, credentialed `--proxy` URLs and `Authorization:`/`Proxy-Authorization:` headers leaked through queue/failed args; `stripCookieArgs` now removes them while keeping credentials-free proxies and ordinary headers, and `parseBackup` re-sanitizes a hand-edited document on restore (advisory A1). B2: `--lang` consumed the next token unconditionally, so `restore <file> --lang --apply` exited 0 without writing and `--lang fr` exited 0; `parseBackupArgs` now rejects an unknown or missing language and never consumes a `-`-prefixed token. Verifier probes kept in `src/lib/backup-verifier.test.ts` (5 tests, all green). E2E after the fix: `--lang fr` and `--lang --apply` exit 1 and write nothing, while a normal `--apply` still restores; seeded `USERQ/PASSQ/VPASSQ/PROXYQ/BEARQ` no longer appear in the export and `X-Test: ok` survives. Advisories left for the maintainer: history URLs keep their own query tokens; a corrupt queue is quarantined by the existing loader and export reports `cola: 0` (pre-existing behavior).
