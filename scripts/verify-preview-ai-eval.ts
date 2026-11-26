/**
 * Offline regressions for the shared-ledger DeepSeek evaluation path.
 *
 * No provider key, no api.deepinfra.com traffic, no Docker, no live ledger.
 * Every accounting file lives in a fresh directory under the ignored
 * `.preview-ai/` tree and is removed at the end.
 */

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMBINED_POLICY,
  DEEPSEEK_EVAL_MODEL,
  DEEPINFRA_ENDPOINT,
  EVAL_CONTEXT_TOKENS,
  EVAL_INPUT_MICROS_PER_MILLION,
  EVAL_OUTPUT_MICROS_PER_MILLION,
  EVAL_POLICY,
  EVAL_WORST_CASE_CONTEXT_MICROS,
  MAX_PROVIDER_INPUT_BYTES,
  MONTHLY_CAP_MICROS,
  ORIGINAL_QWEN_POLICY,
  ORIGINAL_QWEN_POLICY_DIGEST,
  RESERVATION_MICROS,
  ledgerPolicyDigest,
  legacyQwenPolicyDigest,
} from '../server/preview/ai/config';
import { BudgetLedger, LedgerError } from '../server/preview/ai/ledger';
import {
  MIGRATION_RECEIPT_FILE,
  migrateLedgerToCombinedPolicy,
} from '../server/preview/ai/ledger-migrate';
import {
  buildEvalProviderBody,
  prepareEvalProviderRequest,
} from '../server/preview/ai/eval-provider';
import { parseEvalManifest, type EvaluationSource } from '../server/preview/ai/eval-manifest';
import {
  EVAL_MAX_PAID_CALLS,
  EVAL_MIN_INTERVAL_MS,
  runEvaluation,
} from '../server/preview/ai/eval-run';
import { runEvalCli, type EvalCliDeps } from '../server/preview/ai/eval-cli';
import { PROPOSAL_JSON_SCHEMA, LEGACY_SYSTEM_PROMPT as SYSTEM_PROMPT } from '../server/preview/ai/provider-schema';
import type { ProviderTransport } from '../server/preview/ai/provider-transport';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_ROOT = path.join(
  ROOT,
  '.preview-ai',
  `verify-eval-${process.pid}-${randomBytes(4).toString('hex')}`,
);
mkdirSync(TEST_ROOT, { recursive: true, mode: 0o700 });

const NOW = new Date('2026-11-17T10:00:00.000Z');
const TEST_KEY = 'test-eval-key-not-a-real-secret';
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_TEXT = 'The party met Mira Voss at the Lantern Vault.';
const EMPTY_PROPOSAL = JSON.stringify({ newEntities: [], relations: [] });

let total = 0;
let failed = 0;

async function check(label: string, task: () => Promise<void> | void): Promise<void> {
  total += 1;
  try {
    await task();
    console.log(`  ok   ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

let dirCounter = 0;
function freshDir(label: string): string {
  dirCounter += 1;
  const dir = path.join(TEST_ROOT, `${label}-${dirCounter}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function mode(file: string): number {
  return statSync(file).mode & 0o777;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

interface LedgerRow {
  id: string;
  jobId: string;
  month: string;
  amountMicros: number;
  state: 'reserved' | 'settled';
  actualMicros: number | null;
  reportedOverrun: boolean;
  createdAt: string;
  settledAt: string | null;
}

function row(overrides: Partial<LedgerRow> & { id: string }): LedgerRow {
  return {
    jobId: `job-${overrides.id}`,
    month: '2026-11',
    amountMicros: 40_000,
    state: 'reserved',
    actualMicros: null,
    reportedOverrun: false,
    createdAt: '2026-11-02T00:00:00.000Z',
    settledAt: null,
    ...overrides,
  };
}

function writeLedger(
  dir: string,
  options: {
    policyDigest?: string;
    createdAt?: string;
    blocked?: { reason: string; at: string } | null;
    rows?: LedgerRow[];
  } = {},
): string {
  const raw = `${JSON.stringify({
    version: 1,
    policyDigest: options.policyDigest ?? ORIGINAL_QWEN_POLICY_DIGEST,
    createdAt: options.createdAt ?? '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-11-10T12:00:00.000Z',
    blocked: options.blocked ?? null,
    reservations: options.rows ?? [row({ id: 'rsv_a' }), row({ id: 'rsv_b' })],
  })}\n`;
  writeFileSync(path.join(dir, 'ledger.json'), raw);
  return raw;
}

function sampleManifest(texts: string[]): unknown {
  return {
    version: 1,
    samples: texts.map((text, index) => ({
      id: `sample-${index + 1}`,
      entry: { id: ENTRY_ID, name: 'Session 12', type: 'session' },
      chunk: {
        id: `nc_${String(index + 1).padStart(64, '0')}`,
        fingerprint: `${String(index + 1).padStart(64, '0')}`,
        text,
      },
      context: { headingPath: ['Session 12'], before: '', after: '' },
      knownEntities: [],
      existingEntities: [],
    })),
  };
}

function sources(texts: string[]): EvaluationSource[] {
  return parseEvalManifest(sampleManifest(texts));
}

function envelope(options: {
  model?: string | null;
  content?: string;
  usage?: Record<string, unknown> | null;
  finishReason?: string;
}): string {
  const model = options.model === null ? undefined : (options.model ?? DEEPSEEK_EVAL_MODEL);
  return JSON.stringify({
    id: 'chatcmpl-eval',
    object: 'chat.completion',
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: options.content ?? EMPTY_PROPOSAL },
        finish_reason: options.finishReason ?? 'stop',
      },
    ],
    usage:
      options.usage === null
        ? undefined
        : (options.usage ?? {
            prompt_tokens: 1_000,
            completion_tokens: 60,
            total_tokens: 1_060,
            estimated_cost: 0.0002,
          }),
  });
}

const CONFIRMED_USAGE = {
  promptTokens: 1_000,
  completionTokens: 60,
  totalTokens: 1_060,
  costMicros: 200,
  reconciled: true,
  reportedOverrun: false,
};

function transportReturning(
  body: string,
  onCall?: (request: { url: string; body: string }) => void,
): ProviderTransport {
  return async (request) => {
    onCall?.({ url: request.url, body: request.body });
    return { status: 200, bodyText: body };
  };
}

function receiptPath(dir: string, attemptId: string): string {
  return path.join(dir, 'eval-attempts', `${attemptId}.json`);
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function cliDeps(
  overrides: Partial<EvalCliDeps> & { lines: string[]; accountingDir: string; evidenceRoot: string },
): { deps: EvalCliDeps; keyReads: () => number } {
  let keyReads = 0;
  const deps: EvalCliDeps = {
    rootDir: path.join(TEST_ROOT, 'cli-root'),
    readKey: () => {
      keyReads += 1;
      return { key: TEST_KEY };
    },
    transport: async () => {
      throw new Error('CLI must not dispatch in this check');
    },
    writeLine: (line) => overrides.lines.push(line),
    now: () => NOW,
    ...overrides,
  };
  return { deps, keyReads: () => keyReads };
}

function removeEmptyPreviewAiDir(): void {
  try {
    rmdirSync(path.join(ROOT, '.preview-ai'));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Keep a non-empty/operator-owned accounting directory.
    if (code !== 'ENOTEMPTY' && code !== 'ENOENT') throw error;
  }
}

console.log('='.repeat(64));
console.log('preview AI shared-ledger DeepSeek evaluation checks (offline)');
console.log('='.repeat(64));

try {
  await check('combined policy identity preserves the original Qwen digest', () => {
    assert.equal(legacyQwenPolicyDigest(), ORIGINAL_QWEN_POLICY_DIGEST);
    assert.equal(ORIGINAL_QWEN_POLICY_DIGEST, 'a45297eab09d791562540e20c90a2bf7216d2d8489618ca95d84f6f7b5b57bc2');
    assert.deepEqual(ORIGINAL_QWEN_POLICY, {
      provider: 'deepinfra',
      model: 'Qwen/Qwen3.5-9B',
      endpoint: 'https://api.deepinfra.com/v1/openai/chat/completions',
      currency: 'USD',
      inputMicrosPerMillion: 100_000,
      outputMicrosPerMillion: 150_000,
      contextTokens: 262_144,
      maxTokens: 2_048,
      monthlyCapMicros: 1_000_000,
      reservationMicros: 40_000,
    });
    assert.equal(COMBINED_POLICY.originalPolicyDigest, ORIGINAL_QWEN_POLICY_DIGEST);
    assert.deepEqual(COMBINED_POLICY.originalPolicy, ORIGINAL_QWEN_POLICY);
    assert.deepEqual(COMBINED_POLICY.evaluationPolicy, EVAL_POLICY);
    assert.equal(EVAL_POLICY.model, DEEPSEEK_EVAL_MODEL);
    assert.equal(DEEPSEEK_EVAL_MODEL, 'deepseek-ai/DeepSeek-V4-Flash-0731');
    assert.equal(EVAL_POLICY.endpoint, DEEPINFRA_ENDPOINT);
    assert.equal(EVAL_INPUT_MICROS_PER_MILLION, 60_000);
    assert.equal(EVAL_OUTPUT_MICROS_PER_MILLION, 180_000);
    assert.equal(EVAL_CONTEXT_TOKENS, 1_048_576);
    assert.equal(EVAL_POLICY.maxTokens, 2_048);
    assert.equal(EVAL_POLICY.reasoningEffort, 'none');
    assert.equal(EVAL_WORST_CASE_CONTEXT_MICROS, 188_744);
    assert.equal(RESERVATION_MICROS, 190_000);
    assert.equal(MONTHLY_CAP_MICROS, 1_000_000);
    const digest = ledgerPolicyDigest();
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.notEqual(digest, ORIGINAL_QWEN_POLICY_DIGEST);
    assert.notEqual(digest, ledgerPolicyDigest({ reservationMicros: 40_000 }));
  });

  await check('migration rewrites only the header and preserves history', async () => {
    const dir = freshDir('migrate-happy');
    const originalRaw = writeLedger(dir);
    const originalBytes = readFileSync(path.join(dir, 'ledger.json'), 'utf8');
    const result = await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    assert.equal(result.status, 'migrated');
    assert.equal(result.fromPolicyDigest, ORIGINAL_QWEN_POLICY_DIGEST);
    assert.equal(result.toPolicyDigest, ledgerPolicyDigest());
    assert.equal(result.reservationCount, 2);
    assert.equal(result.reservedMicros, 80_000);
    assert.equal(result.settledMicros, 0);
    assert.ok(result.backupFile);

    const migrated = readJson(path.join(dir, 'ledger.json'));
    assert.equal(migrated.policyDigest, ledgerPolicyDigest());
    assert.equal(migrated.createdAt, '2026-10-01T00:00:00.000Z');
    assert.equal(migrated.blocked, null);
    assert.deepEqual(migrated.reservations, (JSON.parse(originalRaw) as Record<string, unknown>).reservations);
    assert.equal(migrated.updatedAt, NOW.toISOString());

    const backupFile = path.join(dir, String(result.backupFile));
    assert.equal(mode(backupFile), 0o600);
    assert.equal(readFileSync(backupFile, 'utf8'), originalBytes);
    assert.equal(mode(path.join(dir, MIGRATION_RECEIPT_FILE)), 0o600);
  });

  await check('migration receipt records full original and combined identity', async () => {
    const dir = freshDir('migrate-receipt');
    const originalRaw = writeLedger(dir, {
      rows: [
        row({ id: 'rsv_a' }),
        row({ id: 'rsv_b' }),
        row({
          id: 'rsv_c',
          month: '2026-11',
          state: 'settled',
          actualMicros: 1_234,
          settledAt: '2026-11-05T00:00:00.000Z',
        }),
      ],
    });
    const result = await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const receipt = readJson(path.join(dir, MIGRATION_RECEIPT_FILE));
    assert.equal(receipt.phase, 'applied');
    assert.equal(receipt.appliedAt, NOW.toISOString());
    assert.deepEqual(receipt.from, {
      policyDigest: ORIGINAL_QWEN_POLICY_DIGEST,
      policy: ORIGINAL_QWEN_POLICY,
    });
    const to = receipt.to as Record<string, unknown>;
    assert.equal(to.policyDigest, ledgerPolicyDigest());
    assert.deepEqual(to.policy, COMBINED_POLICY);
    assert.equal(to.capMicros, MONTHLY_CAP_MICROS);
    assert.equal(to.reservationMicros, RESERVATION_MICROS);
    const ledgerTotals = receipt.ledger as Record<string, unknown>;
    assert.equal(ledgerTotals.reservationCount, 3);
    assert.equal(ledgerTotals.reservedMicros, 80_000);
    assert.equal(ledgerTotals.settledMicros, 1_234);
    const backup = receipt.backup as Record<string, unknown>;
    assert.equal(backup.sha256, sha256(originalRaw));
    assert.equal(backup.file, result.backupFile);
    assert.equal(mode(path.join(dir, String(backup.file))), 0o600);
  });

  await check('migration is idempotent on a second run', async () => {
    const dir = freshDir('migrate-twice');
    writeLedger(dir);
    const first = await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const afterFirst = readFileSync(path.join(dir, 'ledger.json'), 'utf8');
    const second = await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    assert.equal(second.status, 'already_migrated');
    assert.equal(second.backupFile, null);
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), afterFirst);
    const backups = readdirSync(dir).filter((file) => file.startsWith('ledger.pre-combined-policy.'));
    assert.equal(backups.length, 1);
    assert.equal(first.status, 'migrated');
  });

  await check('migration refuses an unknown or old policy digest', async () => {
    const dir = freshDir('migrate-unknown');
    const unknown = 'f'.repeat(64);
    const before = writeLedger(dir, { policyDigest: unknown });
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir, now: () => NOW }),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'migration_policy_mismatch',
    );
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), before);
    assert.equal(existsSync(path.join(dir, MIGRATION_RECEIPT_FILE)), false);
    assert.equal(
      readdirSync(dir).filter((file) => file.startsWith('ledger.pre-combined-policy.')).length,
      0,
    );
    const defaultLedger = new BudgetLedger({ dir });
    assert.throws(
      () => defaultLedger.status(),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'accounting_policy_mismatch',
    );
  });

  await check('migration refuses a missing ledger', async () => {
    const dir = path.join(TEST_ROOT, 'migrate-missing');
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError && error.code === 'migration_no_ledger',
    );
    assert.equal(existsSync(dir), false, 'a read-only migration must not create accounting state');
  });

  await check('migration refuses an unapplied receipt without bypassing it', async () => {
    const dir = freshDir('migrate-incomplete');
    const before = writeLedger(dir);
    writeFileSync(
      path.join(dir, MIGRATION_RECEIPT_FILE),
      `${JSON.stringify({ version: 1, phase: 'prepared' })}\n`,
    );
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError && error.code === 'migration_incomplete',
    );
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), before);
  });

  await check('migration refuses a held lock and leaves the ledger untouched', async () => {
    const dir = freshDir('migrate-locked');
    const before = writeLedger(dir);
    writeFileSync(
      path.join(dir, 'ledger.lock'),
      JSON.stringify({ pid: 999_999, createdAt: NOW.toISOString() }),
    );
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError && error.code === 'accounting_locked',
    );
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), before);
    assert.equal(existsSync(path.join(dir, 'ledger.lock')), true);
  });

  await check('migration refuses an unavailable accounting directory', async () => {
    const fileDir = path.join(TEST_ROOT, 'migrate-not-a-dir');
    writeFileSync(fileDir, 'not a directory');
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir: fileDir, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError,
    );
  });

  await check('migration refuses corrupt ledgers', async () => {
    const broken = freshDir('migrate-broken');
    writeFileSync(path.join(broken, 'ledger.json'), '{"bad":true}');
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir: broken, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError && error.code === 'accounting_corrupt',
    );

    const inconsistent = freshDir('migrate-inconsistent');
    writeFileSync(
      path.join(inconsistent, 'ledger.json'),
      `${JSON.stringify({
        version: 1,
        policyDigest: ORIGINAL_QWEN_POLICY_DIGEST,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-11-10T12:00:00.000Z',
        blocked: null,
        reservations: [row({ id: 'rsv_a', state: 'settled' })],
      })}\n`,
    );
    await assert.rejects(
      () => migrateLedgerToCombinedPolicy({ dir: inconsistent, now: () => NOW }),
      (error: unknown) => error instanceof LedgerError && error.code === 'accounting_corrupt',
    );
  });

  await check('migrated ledger restarts on the shared reservation policy', async () => {
    const dir = freshDir('migrate-restart');
    writeLedger(dir);
    await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const ledger = new BudgetLedger({ dir, now: () => NOW });
    const status = ledger.status();
    assert.equal(status.capMicros, 1_000_000);
    assert.equal(status.reservationMicros, RESERVATION_MICROS);
    assert.equal(status.reservedMicros, 80_000);
    assert.equal(status.spentMicros, 0);
    assert.equal(status.remainingMicros, 920_000);
    const reservation = await ledger.reserve('job-after-migration');
    assert.equal(reservation.amountMicros, 190_000);
    assert.equal(ledger.status().remainingMicros, 730_000);
  });

  await check('blocked state survives migration and still fails closed', async () => {
    const dir = freshDir('migrate-blocked');
    const blocked = { reason: 'provider_reported_overrun', at: '2026-11-09T00:00:00.000Z' };
    writeLedger(dir, { blocked });
    await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const migrated = readJson(path.join(dir, 'ledger.json'));
    assert.deepEqual(migrated.blocked, blocked);
    const ledger = new BudgetLedger({ dir, now: () => NOW });
    await assert.rejects(
      () => ledger.reserve('job-blocked'),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'provider_overrun_blocked',
    );
  });

  await check('DeepSeek evaluation request is exact and Qwen-free', () => {
    const [source] = sources([SAMPLE_TEXT]);
    assert.ok(source);
    const prepared = prepareEvalProviderRequest(source.payload);
    const body = JSON.parse(prepared.body) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), [
      'max_tokens',
      'messages',
      'model',
      'n',
      'reasoning_effort',
      'response_format',
      'stream',
    ]);
    assert.equal(body.model, DEEPSEEK_EVAL_MODEL);
    assert.equal(body.reasoning_effort, 'none');
    assert.equal(body.max_tokens, 2_048);
    assert.equal(body.n, 1);
    assert.equal(body.stream, false);
    assert.equal('chat_template_kwargs' in body, false);
    const messages = body.messages as Array<{ role: string; content: string }>;
    assert.equal(messages[0]?.role, 'system');
    assert.equal(messages[0]?.content, SYSTEM_PROMPT);
    assert.equal(messages[1]?.role, 'user');
    const payload = JSON.parse(messages[1]?.content ?? '') as Record<string, unknown>;
    assert.deepEqual(payload.note, {
      chunkId: source.payload.chunk.id,
      fingerprint: source.payload.chunk.fingerprint,
      text: SAMPLE_TEXT,
      headingPath: ['Session 12'],
    });
    assert.deepEqual(body.response_format, {
      type: 'json_schema',
      json_schema: {
        name: 'websheet_note_extraction',
        strict: true,
        schema: PROPOSAL_JSON_SCHEMA,
      },
    });
    assert.equal(buildEvalProviderBody(source.payload).model, DEEPSEEK_EVAL_MODEL);
    assert.equal(prepared.bytes, Buffer.byteLength(prepared.body, 'utf8'));
  });

  await check('evaluation admission is a byte size cap before reserve', async () => {
    const [source] = sources(['x']);
    assert.ok(source);
    const filler = MAX_PROVIDER_INPUT_BYTES;
    const payload = {
      ...source.payload,
      chunk: { ...source.payload.chunk, text: 'y'.repeat(100_000) },
      context: { headingPath: [], before: 'z'.repeat(filler), after: '' },
    };
    assert.throws(
      () => prepareEvalProviderRequest(payload),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        (error as { code: string }).code === 'provider_request_too_large',
    );

    const dir = path.join(TEST_ROOT, 'eval-admission');
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-admission-evidence'),
      key: TEST_KEY,
      sources: [
        {
          sampleId: 'oversized',
          payload,
          existingEntities: [],
        },
      ],
      transport: transportReturning(envelope({})),
      now: () => NOW,
    });
    assert.equal(result.paidCalls, 0);
    assert.equal(result.attempts.length, 1);
    assert.equal(result.attempts[0]?.state, 'failed');
    assert.equal(result.attempts[0]?.error?.code, 'provider_request_too_large');
    assert.equal(existsSync(path.join(dir, 'ledger.json')), false);
  });

  await check('evaluation response must echo the exact model', async () => {
    for (const model of ['Qwen/Qwen3.5-9B', null] as const) {
      const dir = freshDir('eval-model');
      const result = await runEvaluation({
        dir,
        evidenceDir: path.join(TEST_ROOT, `eval-model-evidence-${dirCounter}`),
        key: TEST_KEY,
        sources: sources([SAMPLE_TEXT]),
        transport: transportReturning(envelope({ model })),
        now: () => NOW,
      });
      assert.equal(result.attempts[0]?.state, 'failed');
      assert.equal(result.attempts[0]?.error?.code, 'provider_model_mismatch');
    }
  });

  await check('evaluation run receipts, dispatches once and settles trusted cost', async () => {
    const dir = freshDir('eval-happy');
    const evidenceDir = path.join(TEST_ROOT, 'eval-happy-evidence');
    const [source] = sources([SAMPLE_TEXT]);
    assert.ok(source);
    const prepared = prepareEvalProviderRequest(source.payload);
    const calls: Array<{ url: string; body: string }> = [];
    const result = await runEvaluation({
      dir,
      evidenceDir,
      key: TEST_KEY,
      sources: [source],
      transport: transportReturning(envelope({}), (request) => calls.push(request)),
      now: () => NOW,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, DEEPINFRA_ENDPOINT);
    assert.equal(calls[0]?.body, prepared.body);
    const attempt = result.attempts[0];
    assert.ok(attempt);
    assert.equal(attempt.state, 'review');
    assert.deepEqual(attempt.proposals, { newEntities: [], relations: [] });
    assert.deepEqual(attempt.usage, CONFIRMED_USAGE);
    assert.equal(result.paidCalls, 1);
    assert.equal(result.stopped, false);

    const ledger = readJson(path.join(dir, 'ledger.json'));
    const rows = ledger.reservations as LedgerRow[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, attempt.reservationId);
    assert.equal(rows[0]?.amountMicros, 190_000);
    assert.equal(rows[0]?.state, 'settled');
    assert.equal(rows[0]?.actualMicros, 200);

    const receipt = readJson(receiptPath(dir, String(attempt.attemptId)));
    assert.equal(receipt.reservationId, attempt.reservationId);
    assert.equal(receipt.provider, 'deepinfra');
    assert.equal(receipt.model, DEEPSEEK_EVAL_MODEL);
    assert.equal(receipt.requestSha256, sha256(prepared.body));
    assert.equal(receipt.policyDigest, ledgerPolicyDigest());
    assert.equal(mode(receiptPath(dir, String(attempt.attemptId))), 0o600);

    const evidenceFile = path.join(evidenceDir, `${String(attempt.attemptId)}.json`);
    assert.equal(mode(evidenceFile), 0o600);
    const evidence = readJson(evidenceFile);
    assert.equal(evidence.requestSha256, sha256(prepared.body));
    assert.equal(evidence.model, DEEPSEEK_EVAL_MODEL);
    assert.deepEqual(evidence.proposals, { newEntities: [], relations: [] });
  });

  await check('counts-only usage keeps the shared reservation outstanding', async () => {
    const dir = freshDir('eval-counts-only');
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-counts-only-evidence'),
      key: TEST_KEY,
      sources: sources([SAMPLE_TEXT]),
      transport: transportReturning(
        envelope({
          usage: { prompt_tokens: 1_000, completion_tokens: 60, total_tokens: 1_060 },
        }),
      ),
      now: () => NOW,
    });
    const attempt = result.attempts[0];
    assert.ok(attempt);
    assert.equal(attempt.state, 'review');
    assert.equal(attempt.usage?.reconciled, false);
    assert.equal(attempt.usage?.costMicros, 0);
    const rows = readJson(path.join(dir, 'ledger.json')).reservations as LedgerRow[];
    assert.equal(rows[0]?.state, 'reserved');
    assert.equal(rows[0]?.actualMicros, null);
  });

  await check('malformed and missing usage keep the reservation', async () => {
    for (const usage of [null, { prompt_tokens: 1_000, completion_tokens: 60, total_tokens: 9_999 }]) {
      const dir = freshDir('eval-bad-usage');
      const result = await runEvaluation({
        dir,
        evidenceDir: path.join(TEST_ROOT, `eval-bad-usage-evidence-${dirCounter}`),
        key: TEST_KEY,
        sources: sources([SAMPLE_TEXT]),
        transport: transportReturning(envelope({ usage })),
        now: () => NOW,
      });
      assert.equal(result.attempts[0]?.state, 'failed');
      const code = result.attempts[0]?.error?.code;
      assert.ok(code === 'provider_invalid_envelope' || code === 'provider_invalid_usage');
      const rows = readJson(path.join(dir, 'ledger.json')).reservations as LedgerRow[];
      assert.equal(rows[0]?.state, 'reserved');
    }
  });

  await check('timeout keeps the reservation after one dispatch', async () => {
    const dir = freshDir('eval-timeout');
    let calls = 0;
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-timeout-evidence'),
      key: TEST_KEY,
      sources: sources([SAMPLE_TEXT]),
      timeoutMs: 20,
      transport: () => {
        calls += 1;
        return new Promise(() => undefined);
      },
      now: () => NOW,
    });
    assert.equal(calls, 1);
    assert.equal(result.attempts[0]?.state, 'failed');
    assert.equal(result.attempts[0]?.error?.code, 'provider_timeout');
    const rows = readJson(path.join(dir, 'ledger.json')).reservations as LedgerRow[];
    assert.equal(rows[0]?.state, 'reserved');
  });

  await check('provider overrun blocks both the evaluation and default paths', async () => {
    const dir = freshDir('eval-overrun');
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-overrun-evidence'),
      key: TEST_KEY,
      sources: sources([SAMPLE_TEXT]),
      transport: transportReturning(
        envelope({
          usage: {
            prompt_tokens: 1_000,
            completion_tokens: 60,
            total_tokens: 1_060,
            estimated_cost: 0.5,
          },
        }),
      ),
      now: () => NOW,
    });
    assert.equal(result.attempts[0]?.state, 'failed');
    assert.equal(readJson(path.join(dir, 'ledger.json')).blocked !== null, true);

    const defaultLedger = new BudgetLedger({ dir, now: () => NOW });
    await assert.rejects(
      () => defaultLedger.reserve('qwen-after-overrun'),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'provider_overrun_blocked',
    );
    let dispatched = 0;
    const second = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-overrun-evidence-2'),
      key: TEST_KEY,
      sources: sources(['A second note.']),
      transport: async () => {
        dispatched += 1;
        return { status: 200, bodyText: envelope({}) };
      },
      now: () => NOW,
    });
    assert.equal(dispatched, 0);
    assert.equal(second.attempts[0]?.error?.code, 'provider_overrun_blocked');
  });

  await check('an existing attempt receipt blocks a duplicate dispatch', async () => {
    const dir = freshDir('eval-duplicate');
    const options = {
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-duplicate-evidence'),
      key: TEST_KEY,
      sources: sources([SAMPLE_TEXT]),
      now: () => NOW,
    };
    let calls = 0;
    const first = await runEvaluation({
      ...options,
      transport: async () => {
        calls += 1;
        return { status: 200, bodyText: envelope({}) };
      },
    });
    assert.equal(calls, 1);
    const second = await runEvaluation({
      ...options,
      transport: async () => {
        calls += 1;
        return { status: 200, bodyText: envelope({}) };
      },
    });
    assert.equal(calls, 1);
    assert.equal(second.paidCalls, 0);
    assert.equal(second.attempts[0]?.error?.code, 'eval_attempt_exists');
    assert.equal(second.attempts[0]?.attemptId, first.attempts[0]?.attemptId);
    const rows = readJson(path.join(dir, 'ledger.json')).reservations as LedgerRow[];
    assert.equal(rows.length, 1);
  });

  await check('evaluation runs are serial, spaced and hard-capped at four paid calls', async () => {
    const dir = freshDir('eval-cap');
    const waits: number[] = [];
    let calls = 0;
    const texts = ['One note.', 'Two note.', 'Three note.', 'Four note.', 'Five note.'];
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-cap-evidence'),
      key: TEST_KEY,
      sources: sources(texts),
      minIntervalMs: EVAL_MIN_INTERVAL_MS,
      sleep: async (ms) => {
        waits.push(ms);
      },
      transport: async () => {
        calls += 1;
        return { status: 200, bodyText: envelope({}) };
      },
      now: () => NOW,
    });
    assert.equal(EVAL_MIN_INTERVAL_MS, 6_100);
    assert.equal(EVAL_MAX_PAID_CALLS, 4);
    assert.equal(calls, 4);
    assert.equal(result.paidCalls, 4);
    assert.equal(result.stopped, true);
    assert.deepEqual(waits, [6_100, 6_100, 6_100]);
    assert.equal(result.attempts.length, 4);
    await assert.rejects(
      () =>
        runEvaluation({
          dir: freshDir('eval-cap-invalid'),
          evidenceDir: path.join(TEST_ROOT, 'eval-cap-invalid-evidence'),
          key: TEST_KEY,
          sources: sources(['Note.']),
          maxPaidCalls: 5,
          transport: async () => ({ status: 200, bodyText: envelope({}) }),
          now: () => NOW,
        }),
      /paid call/,
    );
  });

  await check('competing Qwen and evaluation reservations share the last allowance', async () => {
    const dir = freshDir('eval-allowance');
    const ledger = new BudgetLedger({ dir, now: () => NOW });
    for (let index = 0; index < 4; index += 1) {
      await ledger.reserve(`job-shared-${index}`);
    }
    const file = path.join(dir, 'ledger.json');
    const raw = readJson(file);
    const reservations = raw.reservations as LedgerRow[];
    reservations.push(
      row({ id: 'rsv_hist_a' }),
      row({ id: 'rsv_hist_b', month: '2026-11' }),
    );
    raw.updatedAt = NOW.toISOString();
    writeFileSync(file, `${JSON.stringify(raw)}\n`);
    assert.equal(ledger.status().remainingMicros, 160_000);

    let dispatched = 0;
    const result = await runEvaluation({
      dir,
      evidenceDir: path.join(TEST_ROOT, 'eval-allowance-evidence'),
      key: TEST_KEY,
      sources: sources([SAMPLE_TEXT]),
      transport: async () => {
        dispatched += 1;
        return { status: 200, bodyText: envelope({}) };
      },
      now: () => NOW,
    });
    assert.equal(dispatched, 0);
    assert.equal(result.attempts[0]?.error?.code, 'budget_exhausted');
    await assert.rejects(
      () => new BudgetLedger({ dir, now: () => NOW }).reserve('qwen-last-allowance'),
      (error: unknown) => error instanceof LedgerError && error.code === 'budget_exhausted',
    );
  });

  await check('CLI status is a metadata-only dry run with no key lookup', async () => {
    const dir = freshDir('cli-status');
    const before = writeLedger(dir);
    const lines: string[] = [];
    const { deps, keyReads } = cliDeps({
      lines,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-status-evidence'),
    });
    const code = await runEvalCli(['status'], deps);
    assert.equal(code, 0);
    assert.equal(keyReads(), 0);
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), before);
    const status = JSON.parse(lines.join('\n')) as Record<string, unknown>;
    assert.equal(status.command, 'status');
    assert.equal(status.ledgerState, 'original-qwen');
    assert.equal(status.migration, 'required');
    assert.equal(status.reservationCount, 2);
    assert.equal(status.paidCalls, 'none');
    assert.equal(JSON.stringify(lines).includes(TEST_KEY), false);
  });

  await check('CLI migrate requires an explicit confirm', async () => {
    const dir = freshDir('cli-migrate');
    const before = writeLedger(dir);
    const lines: string[] = [];
    const { deps, keyReads } = cliDeps({
      lines,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-migrate-evidence'),
    });
    assert.equal(await runEvalCli(['migrate'], deps), 0);
    assert.equal(readFileSync(path.join(dir, 'ledger.json'), 'utf8'), before);
    const plan = JSON.parse(lines.join('\n')) as Record<string, unknown>;
    assert.equal(plan.command, 'migrate');
    assert.equal(plan.status, 'dry_run');
    assert.equal(plan.fromPolicyDigest, ORIGINAL_QWEN_POLICY_DIGEST);

    const confirmed: string[] = [];
    const { deps: confirmDeps, keyReads: confirmedKeys } = cliDeps({
      lines: confirmed,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-migrate-evidence'),
    });
    assert.equal(await runEvalCli(['migrate', '--confirm'], confirmDeps), 0);
    assert.equal(confirmedKeys(), 0);
    assert.equal(keyReads(), 0);
    const applied = JSON.parse(confirmed.join('\n')) as Record<string, unknown>;
    assert.equal(applied.status, 'migrated');
    assert.equal(readJson(path.join(dir, 'ledger.json')).policyDigest, ledgerPolicyDigest());
  });

  await check('CLI run is dry by default and needs manifest plus confirm', async () => {
    const dir = freshDir('cli-run');
    writeLedger(dir);
    await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const manifestPath = path.join(TEST_ROOT, 'cli-run-manifest.json');
    writeFileSync(manifestPath, JSON.stringify(sampleManifest([SAMPLE_TEXT])));
    const lines: string[] = [];
    const { deps, keyReads } = cliDeps({
      lines,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-run-evidence'),
    });
    assert.equal(await runEvalCli(['run', '--manifest', manifestPath], deps), 0);
    assert.equal(keyReads(), 0);
    const plan = JSON.parse(lines.join('\n')) as Record<string, unknown>;
    assert.equal(plan.status, 'dry_run');
    assert.equal(plan.samples, 1);
    assert.equal(plan.estimatedReservationMicros, RESERVATION_MICROS);
    assert.equal(existsSync(path.join(TEST_ROOT, 'cli-run-evidence')), false);

    assert.equal(await runEvalCli(['run'], deps), 1);
    assert.equal(keyReads(), 0);
  });

  await check('CLI run refuses to dispatch without a configured key', async () => {
    const dir = freshDir('cli-no-key');
    writeLedger(dir);
    await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const manifestPath = path.join(TEST_ROOT, 'cli-no-key-manifest.json');
    writeFileSync(manifestPath, JSON.stringify(sampleManifest([SAMPLE_TEXT])));
    const lines: string[] = [];
    let dispatched = 0;
    const { deps } = cliDeps({
      lines,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-no-key-evidence'),
      readKey: () => ({ key: null, problem: 'unreadable' }),
      transport: async () => {
        dispatched += 1;
        return { status: 200, bodyText: envelope({}) };
      },
    });
    assert.equal(await runEvalCli(['run', '--manifest', manifestPath, '--confirm'], deps), 1);
    assert.equal(dispatched, 0);
    const output = JSON.parse(lines.join('\n')) as Record<string, unknown>;
    assert.equal(output.status, 'not_configured');
  });

  await check('CLI run never prints the key or note prose', async () => {
    const dir = freshDir('cli-paid');
    writeLedger(dir);
    await migrateLedgerToCombinedPolicy({ dir, now: () => NOW });
    const manifestPath = path.join(TEST_ROOT, 'cli-paid-manifest.json');
    writeFileSync(manifestPath, JSON.stringify(sampleManifest([SAMPLE_TEXT])));
    const lines: string[] = [];
    const { deps } = cliDeps({
      lines,
      accountingDir: dir,
      evidenceRoot: path.join(TEST_ROOT, 'cli-paid-evidence'),
      transport: transportReturning(envelope({})),
    });
    assert.equal(await runEvalCli(['run', '--manifest', manifestPath, '--confirm'], deps), 0);
    const output = lines.join('\n');
    assert.equal(output.includes(TEST_KEY), false);
    assert.equal(output.includes(SAMPLE_TEXT), false);
    assert.equal(output.includes('Mira'), false);
    const parsed = JSON.parse(output) as Record<string, unknown>;
    assert.equal(parsed.status, 'completed');
    assert.equal(parsed.paidCalls, 1);
    const attempts = parsed.attempts as Array<Record<string, unknown>>;
    assert.equal(attempts[0]?.state, 'review');
    assert.equal(typeof attempts[0]?.attemptId, 'string');
    assert.equal(
      existsSync(path.join(TEST_ROOT, 'cli-paid-evidence', `${String(attempts[0]?.attemptId)}.json`)),
      true,
    );
  });
} finally {
  rmSync(TEST_ROOT, { recursive: true, force: true });
  removeEmptyPreviewAiDir();
}

console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
