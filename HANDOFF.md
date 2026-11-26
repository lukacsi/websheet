# Handoff — WebSheet overhaul + AI catch-up (2026-11-26)

**Resume here:** step 3 below (quest recall), or step 4/5. Steps 1b(a) "continue until empty" and 2 "update existing card" are done.

Branch `feat/session-workspace-preview` in this worktree. Nothing is pushed or deployed.
Commit authorship: the user only — never add AI co-author/attribution lines (see AGENTS.md).

## Done (commits on this branch)

| Commit | What |
|---|---|
| `24d6fe6` | Checkpoint of the session-workspace preview |
| `a4cf0c3` | Phase 1 — Lantern Slate theme |
| `a28848e` | Phase 2 — Journal rail / Note button / phone bottom nav |
| `0986eba` | Phase 3 — Notes = Journal + Codex, quest board, entry pages |
| `28d9856` | Phase 4 — Session Catch up (local name finder + AI panel) |
| `620fef0` | Phase 5 — Slate through every tab, colour roles |
| `648c08c` | AI pipeline fixes: per-item filtering, forgiving quotes, whole-session chunks, timeout settles at request bound |
| `cc202d9` | DeepSeek V4 Flash for catch-up, 16 cards/5,000 chars, no relations, cross-chunk dedupe, review unticks existing names |

All checks green at `cc202d9`: `pnpm run verify:all`, grounded-draft 22/22, notes-parity, `tsc -b`, build, ESLint on changed files.

## Next steps (in order)

1. **Large-log live test — done 2026-11-26** (`--big`: all fabricated sessions stitched, ~19k chars, Codex = 4 starting entries, DeepSeek, harness now passes `alreadyProposed` like the app): 3 calls, 0 failures, 0 cross-chunk duplicates, **36/49 expected cards (73%) at 84% precision**, 35/36 types right, ~49 s, $0.0011. Each call returned 15–16 cards, i.e. the 16-card cap is binding: try 4,000-char chunks (or 20 cards if max_tokens allows) and re-run. Harness: `AI_EVAL_OUT=<dir> pnpm exec tsx --tsconfig tsconfig.app.json scripts/ai-live-eval/direct.mts <label> --filter --variant deepseek [--big|--long] [--dry]`; score with `scripts/ai-live-eval/score.mts <dir>/results-<label>.json` (`CODEX=1` prints the resulting Codex). Local cap $0.05; spent ~$0.0143 by the harness's count (the old spend file was lost; a new one was seeded at 7,000 micros; four overloaded calls were booked at worst case before refused calls were booked at 0). Never print or read `.env.ai`.
1b. **Dense text beats any card cap** (owner concern). **(a) done 2026-11-26:** a full answer (16 raw cards) that kept at least one card marks the job `moreAvailable`; the client re-submits the same chunk with `continueJobId`; the server shows that chunk's earlier rounds first in `alreadyProposed` and caches each round separately (`roundCacheKey`); at most `MAX_CHUNK_ROUNDS` = 4 calls per chunk. The harness mirrors it under `--filter`. Live `--big` re-run (`big-cont`): 4 calls (chunk 1 hit the cap, its round 2 added 7 and came back short), **37/49 (76%) at 86% precision**, 0 failures, 0 duplicates, $0.0013. The remaining misses sit in chunks that returned under the cap, so (b) only helps if a run is cap-bound again; the recall gap is now model selection (partial names like "Captain Ilse Varn" vs gold "Ilse Varn" also score as miss + FP). Review leftovers (low): a dismissed earlier round drops out of `alreadyProposed` for later rounds; round caches are keyed by source, not by the context they were made with; a stopped batch does not resume a half-finished chain. Original plan: (a) *continue until empty*: when a call returns at the cap, re-submit the same chunk with its own cards in `alreadyProposed` until a call adds nothing (reuses the tested mechanism; needs a same-chunk follow-up job in `service-submit.ts`, which currently excludes the job's own chunk); (b) *names-first*: one call lists names/types only (~5 tokens each, 200+ per call), then detail calls in batches of ~20; (c) raising `max_tokens` needs a ledger policy migration (digest) and owner approval.
2. **"Update existing card" suggestions — done 2026-11-26** (prompt v3, schema v2): the compact answer has `updates` ({id, fact, quote}); the filter keeps one per known non-source entry, drops facts already in the entry's detail excerpt and repeats from earlier rounds; accept returns `delta.updates`; review shows each with a checkbox and editable text; the merge appends to the detail (idempotent). Only entries the chunk mentions send a detail excerpt (≤240 chars, ≤40 entries), so unmentioned prose never leaves the server. Live `--big` (`big-upd3`): 37/49 (76%) at 93% precision, 5 updates (4 good, 1 weak: about the player character, quote does not support it). DeepInfra answered `engine_overloaded` 429s on several calls this evening; the harness now retries those twice after 20 s and books refused calls at 0 (the app does not retry, and a failed chunk or follow-up round still stops the rest of that session, see step 4). Original note: new facts about existing entries (e.g. "Mira was frightened, named Edric") are currently ignored. Add a proposal kind that appends a quoted fact to an existing entry's detail, reviewed like new cards.
3. **Quest recall on DeepSeek:** it proposed no quests on the long log; the prompt now says "propose every such task" — verify.
4. **Session-level review UX:** the Catch up page still lists one AI job per chunk; a merged "Review all suggestions for this session" would be nicer for large logs. Also: one failed chunk currently stops the remaining chunks of that session (`submitSerially`).
5. **Merge to mainline** — plan from this session: merge `origin/master` (14 commits: JSON notes column `f2bf413`, untracked `pb_data` `f5e1a6b`, CI/ghcr image push, husky hooks) **into this branch**, resolve 24 conflicts (branch wins on UI; keep origin's infra, migrations, JSON notes field), switch `serializeCharacter` to send the notes object, back up `pb_data/` first, then fast-forward local `master`. Push and the homelab digest bump each need explicit approval. Tag `8de2507` as `archive/notes-wip-2026-04` before moving master.

## Open state / gotchas

- **Preview AI budget is blocked until Dec 1 UTC**: the ledger holds $0.84 of old `$0.19` timeout reservations (real spend ~$0.005). New calls settle timeouts at their request bound, but old holds are not rewritten. Owner may reconcile against DeepInfra usage; don't touch `.preview-ai/` without approval.
- Ledger policy digest is unchanged by the DeepSeek switch (the combined policy already includes DeepSeek and its rates). `PREVIEW_AI_MODEL` (Qwen) must stay: it is frozen into the original ledger header digest.
- Character "Ping Bo (TESTCOPY)" `35dzpqj7o4xhdv7` is the QA fixture; QA scripts block all non-GET writes. The sheet autosaves, so "Save failed" in QA screenshots is the harness blocking it.
- Monetisation: open. AI cost is negligible (<$0.001/session). Selling or public hosting is blocked mainly by shipping 5e.tools content beyond the SRD (5.1/5.2 are CC-BY-4.0); Ko-fi donations were mentioned as an option.
- Global Claude Code setup done this session: `~/.claude/settings.json` `env.CLAUDE_CODE_SUBAGENT_MODEL=sonnet` (backup `settings.json.bak-20261126`), agents `~/.claude/agents/quick.md` (Haiku) and `worker.md` (Sonnet).
- Master repo `/home/oger/AI/Projects/websheet` has unrelated local changes (`pb_data/*.db` modified, `.omo/` untracked) — leave them.
