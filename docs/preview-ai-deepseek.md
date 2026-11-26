# DeepSeek evaluation CLI

This is an operator-only evaluation path, not HTTP/UI model selection. The
default remains `Qwen/Qwen3.5-9B`; no environment or HTTP model override exists.
The [November 17 comparison](preview-ai-evaluation-20261117.md) records the
completed migration and four authorized paid calls. It doesn't qualify either
model for quality or change the default. Keep the
[October 27 evaluation](preview-ai-evaluation-20261027.md) as historical evidence.

## Fixed policy and shared budget

The CLI uses DeepInfra standard-tier `deepseek-ai/DeepSeek-V4-Flash-0731`, the
same system prompt, strict response schema and `max_tokens=2048` as Qwen, with
`reasoning_effort: "none"`. Official input/output rates are `$0.06`/`$0.18` per
million tokens, verified November 17, 2026 against the
[model catalog](https://api.deepinfra.com/models/list) and
[reasoning documentation](https://docs.deepinfra.com/chat/reasoning.md).

Both paths use one `.preview-ai/ledger.json`, one `.preview-ai/ledger.lock`,
and one `$1` UTC monthly cap. Every new dispatch reserves `190_000` micro-USD
(`$0.19`): the full `1,048,576`-token context at the highest rate gives
`188_744` micros rounded up, then rounded to the next cent. Historical
`40_000`-micro reservations aren't rewritten. Five uncertain calls fit an empty
cap (`950_000` micros); the sixth is refused. An existing `80_000` reserved
balance with no settled spend leaves room for four new uncertain calls.

Counts-only usage, missing trusted cost and timeouts retain the reservation.
Reported overruns block both paths. This is application accounting, not a true
provider-invoice guarantee. See [accounting and recovery](preview-ai.md#budget-and-accounting).

## Commands

Run from the worktree root. These are instructions, not commands executed for
this documentation update. Omitting `--confirm` is the dry-run syntax; there's
no `--dry-run` flag.

```bash
pnpm exec tsx scripts/preview-ai-eval.ts status
pnpm exec tsx scripts/preview-ai-eval.ts migrate
# Only after approval and checking the dry run:
pnpm exec tsx scripts/preview-ai-eval.ts migrate --confirm
pnpm exec tsx scripts/preview-ai-eval.ts run --manifest /private/path/samples.json
# Separate approval for paid dispatch:
pnpm exec tsx scripts/preview-ai-eval.ts run --manifest /private/path/samples.json --confirm
```

Status reads accounting metadata without a key or provider call. Migration dry
run reports digests and totals, not proof that migration will succeed. Confirmed
migration accepts only the exact original Qwen policy digest
`a45297eab09d791562540e20c90a2bf7216d2d8489618ca95d84f6f7b5b57bc2`;
an already-combined ledger is a no-op. Unknown headers fail closed. Before the
atomic header rewrite it persists a private `ledger.pre-combined-policy.*.json`
backup and `ledger-migration-receipt.json` under `.preview-ai/`. History,
reservations, blocked state and creation time are preserved. The original
header blocks changed-policy dispatch until migrated. Never reset accounting or
use a separate ledger. A missing ledger can't be migrated.

Run dry run validates the manifest and reports the first four samples' reservation
estimate. It doesn't prove budget availability or provider admission. Only a
confirmed run reads `.env.ai`, read-only through the same application key loader
as the BFF. The key is never printed or exposed to the browser.

## Private version 1 manifest

Keep the manifest private and outside tracked files. This example is fictional:

```json
{
  "version": 1,
  "samples": [{
    "id": "fictional_01",
    "entry": { "id": "fictional-session", "name": "Invented encounter", "type": "session" },
    "chunk": {
      "id": "fictional-chunk",
      "fingerprint": "fictional-fingerprint",
      "text": "Mira the ferryman met us at Lantern Ford."
    },
    "context": { "headingPath": ["Invented encounter"], "before": "", "after": "" },
    "knownEntities": [],
    "existingEntities": []
  }]
}
```

The strict shape accepts 1 to 8 samples, but the CLI uses only the first four.
Sample IDs use 1 to 64 letters, digits, underscores or hyphens. `entry.id` and
`entry.type` may be null. Entity arrays contain `{ id, name, aliases, type }`;
types are `npc`, `quest`, `location`, `loot`, `note` or `session`. `knownEntities`
supplies provider context; `existingEntities` supplies duplicate validation.
The complete serialized provider body still has a 256,000-byte admission cap,
not a DeepSeek token estimate.

## Receipts and review

A run makes at most four paid calls, sequentially, with a 6.1-second wait before
each subsequent dispatch. There are no retries, cache, automatic acceptance or
character writes. A private pre-dispatch receipt in `.preview-ai/eval-attempts/`
refuses repeat attempts for the exact same serialized request, including after
an uncertain failure. Don't delete receipts to force a retry.

Raw response evidence and validated proposals stay in private `.preview/ai-eval/`
files. Stdout contains metadata, counts, accounting and sanitized errors, not
source prose or provider keys. Review receipts and proposal evidence manually;
CLI `completed` doesn't mean every sample succeeded or quality passed.
