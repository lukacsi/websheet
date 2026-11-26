# Handoff — WebSheet overhaul + AI catch-up (2026-11-26)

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

1. **Large-log live test (not run yet).** Fabricate/stitch a ~20–40k-char log (e.g. all of `scripts/ai-live-eval/fixtures.mts` sessions + `long.mts` in one entry, Codex = base 4 entries) and run it through the app pipeline on DeepSeek. Check: no truncation, cross-chunk duplicates gone, recall vs the gold union.
   - Harness: `pnpm exec tsx --tsconfig tsconfig.app.json scripts/ai-live-eval/direct.mts <label> --filter --variant deepseek [--long] [--dry]` (results in `/tmp/websheet-ai-eval`, or `AI_EVAL_OUT`). Score: `pnpm exec tsx scripts/ai-live-eval/score.mts /tmp/websheet-ai-eval/results-<label>.json` (`CODEX=1` prints the resulting Codex, `RAW=1` scores rejected answers per item).
   - Note: `direct.mts` mirrors the app request but **does not yet** pass `alreadyProposed` between chunks — add that (copy the logic from `server/preview/ai/service-submit.ts`) before judging dedupe.
   - The harness uses its own local $0.05 spend cap (`spend.json` in the out dir) and the app's key loader; never print or read `.env.ai`. Spent so far: ~$0.006.
2. **"Update existing card" suggestions** (the Hindsight-style consolidation gap): new facts about existing entries (e.g. "Mira was frightened, named Edric") are currently ignored. Add a proposal kind that appends a quoted fact to an existing entry's detail, reviewed like new cards.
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
