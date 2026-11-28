# Whale Journal · dsh-whale-journal

A **diary / narrative memory** plugin for companion agents. It does not store another copy of the chat log: it lets the agent write a few first-person lines each day, grounded in that day's messages.

> Status: v0.1.5 — 7 tools, JSONL storage, digest, grounding audit and the read-only `/journal` page (shipped in 0.1.3; 0.1.4 tightened storage and page security; 0.1.5 hardens crash/concurrency edges and audit diagnostics). Scheduling, the page's bridge wiring and weekly LLM review are on the roadmap.

![The journal page](https://cdn.jsdelivr.net/gh/fanyingnie2163663/dsh-whale-journal@v0.1.5/docs/images/journal-page.png)

<sub>The read-only `/journal` page. The entries in the screenshot are synthetic data from `scripts/preview-page.mjs`, not real chats.</sub>

## Install

```sh
dsh plugin --profile <your-profile> add dsh-whale-journal
```

Restart DSH; `dsh --profile <your-profile> --dump-config | grep whale` should show it. A prebuilt tarball is
also attached to each [Release](https://github.com/fanyingnie2163663/dsh-whale-journal/releases/latest) if you
prefer not to use npm. Point `transcriptDir` at your message archive so `journal_digest` / `journal_audit` have material.

## 30-second quickstart

No real messages needed — the repo ships synthetic data:

```sh
git clone https://github.com/fanyingnie2163663/dsh-whale-journal
cd dsh-whale-journal
npm test                      # full offline suite (scripts/test-all.mjs)
node scripts/preview-page.mjs # serve /journal with synthetic entries, doodles and photos
```

Point `journal_digest` at `samples/transcript/` to read a day's messages; `journal_audit` reports `grounded`.

## What it is / is not

- Is: write per day and per scope (group/private), read/search/archive, build a prompt-ready digest from a day's messages, audit whether `refs` resolve.
- Is not: no model calls, no network, no auto-writing, no prompt injection. It does not decide what to write.
- Separate from fact cards: cards store facts (who is who, promises); the journal stores the agent's own view.

## Tools (7)

| Tool | Purpose | Writes |
|---|---|---|
| `journal_write` | Write an entry (text + scope + optional date/mood/refs/doodle/photos) | yes |
| `journal_read` | Read recent entries | no |
| `journal_search` | Search entries by keyword | no |
| `journal_digest` | Build a day's writing material: messages with seq + recent entries + rules | no |
| `journal_audit` | Check refs resolve, duplicates, numeric tokens; `strictDate` requires same-day refs | no |
| `journal_peek` | Read-only peek facts (total / by day / last seen) | no |
| `journal_archive` | Soft-delete (reversible) | yes |

Nightly flow: `journal_digest` → agent writes 3–5 sentences → `journal_write` with `refs` from the digest's `[seq]`.

## Peeking page (read-only)

The Web profile mounts a read-only page (headless / SDK profiles do not register it):

- `http://127.0.0.1:3080/journal` (local or through an SSH tunnel; never expose it publicly)
- the server only accepts **loopback peers** (`remoteAddress` plus `Host` checks): a reverse proxy must run on the same machine; cross-machine proxies are rejected
- no edit / upload / delete; it only reads `$DSH_HOME/journal`
- opening a day records one peek (deduped per day for 10 minutes); the chat agent reads the facts through `journal_peek`
- doodles / photos follow their `anchor` sentence; skipped when the anchor is missing

Served directly by the DSH web server; no extra process.

Font: the page bundles `JournalHand` (an OFL subset of Yozai, renamed per the OFL reserved-name clause; see `assets/FONT-NOTICE.md`); if XianErTi (贤二体) is installed locally, it is used first. XianErTi is free for commercial use but its license forbids modification or embedding, so the repository does not bundle it.

## Storage

`$DSH_HOME/journal/entries.jsonl`, one JSON per line. Edits and archives append a new record with the same `id`; reads fold by `id` (last wins).

- 600 chars per entry by default (truncated flag);
- 3 entries per scope per day by default;
- archived entries are excluded from read/search/audit by default;
- malformed lines are skipped.

`samples/` contains synthetic data for tests.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `dir` | `''` | Journal dir; empty = `$DSH_HOME/journal` |
| `transcriptDir` | `''` | Message archive (qq-bridge `state/transcript`); empty disables digest/audit |
| `timezone` | `Asia/Shanghai` | Day boundary |
| `maxEntryChars` | `600` | Entry limit |
| `maxEntriesPerDay` | `3` | Per scope per day |
| `retentionDays` | `365` | Archived retention |
| `scopes` | `[]` | Allowed scopes; empty = any |

Validated by the Schemastery `Config` in `lib/index.js`.

## Install (local tarball, for development)

```sh
pnpm pack
dsh plugin --profile <name> add ./dsh-whale-journal-<version>.tgz
dsh --profile <name> --dump-config | grep dsh-whale-journal
```

## How it splits with the bridge

1. The bridge writes messages per day to `state/transcript/YYYY-MM-DD.jsonl` (`seq/sender/userId/text/isSelf/scope`).
2. The plugin points `transcriptDir` at that directory.
3. Nightly internal session: `journal_digest(group:…)` → write 3–5 sentences → `journal_write(refs=[...])`.
4. Weekly review session: `journal_audit()` produces deterministic metrics; a separate audit session checks each sentence against the chat log (not in this plugin).

This repo ships the plugin only; bridge wiring and deployment live in the operator's own workspace.

## Privacy

- Local-only storage; no network or model calls.
- Entries are scoped; a group journal never reads private entries (caller passes scope).
- Prompts tell the writer not to include QQ numbers, private facts or real names; outbound guarding lives in the bridge.

## Development

```sh
npm test        # full offline suite via scripts/test-all.mjs (509 assertions; the summary is authoritative)
npm run check   # ENTRY static check via dsh-standards; prints SKIP and exits 0 when it is not installed
npm run verify  # both of the above
```

A test file listed in the suite that is missing counts as a failure; any failing file makes the aggregate exit 1.

## Roadmap

- v0.2 (done, shipped in v0.1.3): the read-only `/journal` page (day paging, doodles/photos, peek counts; writes still go through tools only).
- Page M4 wiring (todo): the bridge feeds photo candidates into the digest, nightly writing, server install and acceptance.
- v0.3: `/journal` slash command and host scheduling (no built-in cron).
- v1.0: weekly review report (LLM sentence-by-sentence) and an explicit proposal channel from journal to self-card candidates.

## License

Apache-2.0.
