/**
 * Private benchmark state: durable attempt ledger, non-auto-reclaimed
 * whole-benchmark lock, review approval, frozen binding and audit score file.
 *
 * Files live under `.preview/ai-benchmark/web-v1/` with 0700/0600 permissions via
 * the existing private-file helpers. Provider attempt receipts stay in the
 * existing `.preview-ai/eval-attempts/` directory; nothing here touches the
 * budget ledger or global dispatch locks.
 */

import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { previewAiProposalSetSchema } from '../../../../src/types/preview-ai';
import { replacePrivateFile } from '../ledger-fs';

export const BENCHMARK_STATE_FILE = 'state.json' as const;
export const BENCHMARK_LOCK_FILE = 'benchmark.lock' as const;
export const BENCHMARK_APPROVAL_FILE = 'review-approval.json' as const;
export const BENCHMARK_SCORE_FILE = 'score.json' as const;
export const BENCHMARK_MAX_ATTEMPTS = 24 as const;
/** Minimum spacing between every benchmark dispatch, including pilot/run boundaries. */
export const BENCHMARK_MIN_INTERVAL_MS = 6_100 as const;
const MAX_STATE_BYTES = 4 * 1024 * 1024;

export class BenchmarkStateError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BenchmarkStateError';
    this.code = code;
  }
}

const isoTimestamp = z.iso.datetime({ offset: true });
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);

const usageSchema = z
  .object({
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
    costMicros: z.number().int().nonnegative(),
    reconciled: z.boolean(),
    reportedOverrun: z.boolean(),
  })
  .strict();

const errorSchema = z.object({ code: z.string().min(1), message: z.string().min(1) }).strict();

const attemptSchema = z
  .object({
    caseId: z.string().min(1),
    model: z.string().min(1),
    status: z.enum(['completed', 'quality', 'halted', 'refused']),
    attempted: z.boolean(),
    attemptId: z.string().nullable(),
    reservationId: z.string().nullable(),
    usage: usageSchema.optional(),
    proposals: previewAiProposalSetSchema.optional(),
    error: errorSchema.optional(),
    at: isoTimestamp,
  })
  .strict();

const frozenSchema = z
  .object({
    datasetSha256: sha256Hex,
    sourcesSha256: sha256Hex,
    systemPromptSha256: sha256Hex,
    schemaSha256: sha256Hex,
    models: z.array(z.string().min(1)).length(2),
  })
  .strict();

const stateSchema = z
  .object({
    version: z.literal(1),
    frozen: frozenSchema.nullable(),
    lastDispatchAt: isoTimestamp.nullable(),
    attempts: z.array(attemptSchema).max(BENCHMARK_MAX_ATTEMPTS),
    halted: z
      .object({ reason: z.string().min(1), at: isoTimestamp })
      .strict()
      .nullable(),
  })
  .strict();

export type StoredUsage = z.infer<typeof usageSchema>;
export type StoredAttempt = z.infer<typeof attemptSchema>;
export type FrozenBinding = z.infer<typeof frozenSchema>;
export interface BenchmarkState {
  version: 1;
  frozen: FrozenBinding | null;
  lastDispatchAt: string | null;
  attempts: StoredAttempt[];
  halted: { reason: string; at: string } | null;
}

const approvalSchema = z
  .object({
    status: z.literal('PASS'),
    datasetSha256: sha256Hex,
    sourcesSha256: sha256Hex,
    systemPromptSha256: sha256Hex,
    schemaSha256: sha256Hex,
  })
  .strict();

const profileSchema = z
  .object({
    model: z.string().min(1),
    inputMicrosPerMillion: z.number().int().nonnegative(),
    outputMicrosPerMillion: z.number().int().nonnegative(),
    contextTokens: z.number().int().positive(),
    reservationMicros: z.number().int().positive(),
    requireReportedModel: z.boolean(),
  })
  .strict();

const receiptCoreSchema = z
  .object({
    version: z.literal(1),
    runId: z.string().min(1),
    sampleId: z.string().min(1),
    attemptId: z.string().min(1),
    reservationId: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    policyDigest: sha256Hex,
    requestSha256: sha256Hex,
    requestBytes: z.number().int().positive(),
    createdAt: isoTimestamp,
  })
  .strict();

const attemptReceiptSchema = receiptCoreSchema
  .extend({ profile: profileSchema, phase: z.literal('dispatched') })
  .strict();

const attemptEvidenceSchema = receiptCoreSchema
  .extend({
    rawContent: z.unknown().optional(),
    usage: usageSchema.optional(),
    proposals: previewAiProposalSetSchema.optional(),
    error: errorSchema.optional(),
  })
  .strict();

export type AttemptReceipt = z.infer<typeof attemptReceiptSchema>;
export type AttemptEvidence = z.infer<typeof attemptEvidenceSchema>;

/** Shape-checked durable receipt; `null` means the stored bytes are not a valid receipt. */
export function parseAttemptReceipt(value: unknown): AttemptReceipt | null {
  const result = attemptReceiptSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** Shape-checked durable evidence; `null` means the stored bytes are not valid evidence. */
export function parseAttemptEvidence(value: unknown): AttemptEvidence | null {
  const result = attemptEvidenceSchema.safeParse(value);
  return result.success ? result.data : null;
}

export interface BenchmarkApproval {
  status: 'PASS';
  datasetSha256: string;
  sourcesSha256: string;
  systemPromptSha256: string;
  schemaSha256: string;
}

export function emptyBenchmarkState(): BenchmarkState {
  return { version: 1, frozen: null, lastDispatchAt: null, attempts: [], halted: null };
}

export function benchmarkStatePath(dir: string): string {
  return path.join(dir, BENCHMARK_STATE_FILE);
}

export function attemptReceiptPath(accountingDir: string, attemptId: string): string {
  return path.join(accountingDir, 'eval-attempts', `${attemptId}.json`);
}

export function readBenchmarkState(dir: string): BenchmarkState {
  const file = benchmarkStatePath(dir);
  let raw: string;
  try {
    const stats = statSync(file);
    if (!stats.isFile() || stats.size > MAX_STATE_BYTES) {
      throw new BenchmarkStateError('benchmark_state_invalid', 'Benchmark state file is not a valid file');
    }
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyBenchmarkState();
    if (error instanceof BenchmarkStateError) throw error;
    throw new BenchmarkStateError('benchmark_state_unavailable', 'Benchmark state could not be read');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BenchmarkStateError('benchmark_state_invalid', 'Benchmark state file is corrupt');
  }
  const result = stateSchema.safeParse(parsed);
  if (!result.success) {
    throw new BenchmarkStateError('benchmark_state_invalid', 'Benchmark state does not match the expected shape');
  }
  const pairs = new Set<string>();
  for (const attempt of result.data.attempts) {
    const pair = `${attempt.caseId}\u0000${attempt.model}`;
    if (pairs.has(pair)) {
      throw new BenchmarkStateError('benchmark_state_invalid', 'Benchmark state repeats a case/model attempt');
    }
    pairs.add(pair);
  }
  return result.data;
}

export function writeBenchmarkState(dir: string, state: BenchmarkState): void {
  replacePrivateFile(dir, BENCHMARK_STATE_FILE, `${JSON.stringify(state)}\n`);
}

export function readReviewApproval(dir: string): BenchmarkApproval | null {
  const file = path.join(dir, BENCHMARK_APPROVAL_FILE);
  if (!existsSync(file)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new BenchmarkStateError('benchmark_approval_invalid', 'Benchmark review approval is not valid JSON');
  }
  const result = approvalSchema.safeParse(parsed);
  if (!result.success) {
    throw new BenchmarkStateError('benchmark_approval_invalid', 'Benchmark review approval is missing PASS or hashes');
  }
  return result.data;
}

export function approvalMatches(
  approval: BenchmarkApproval | null,
  expected: { datasetSha256: string; sourcesSha256: string; systemPromptSha256: string; schemaSha256: string },
): boolean {
  return (
    approval !== null &&
    approval.datasetSha256 === expected.datasetSha256 &&
    approval.sourcesSha256 === expected.sourcesSha256 &&
    approval.systemPromptSha256 === expected.systemPromptSha256 &&
    approval.schemaSha256 === expected.schemaSha256
  );
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Create a whole-benchmark exclusive lock. An existing lock is never reclaimed. */
export function acquireBenchmarkLock(dir: string, now: () => Date): () => void {
  ensurePrivateDir(dir);
  const file = path.join(dir, BENCHMARK_LOCK_FILE);
  let fd: number;
  try {
    fd = openSync(file, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new BenchmarkStateError(
        'benchmark_locked',
        'Another benchmark process holds the lock; recover it explicitly if it is stale',
      );
    }
    throw new BenchmarkStateError('benchmark_lock_failed', 'Benchmark lock could not be created');
  }
  try {
    writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: now().toISOString() }));
    fsyncSync(fd);
  } catch {
    try {
      unlinkSync(file);
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new BenchmarkStateError(
          'benchmark_lock_failed',
          'Benchmark lock could not be persisted or cleaned up',
        );
      }
    }
    throw new BenchmarkStateError('benchmark_lock_failed', 'Benchmark lock could not be persisted');
  } finally {
    closeSync(fd);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      unlinkSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      // Leave the lock in place so the next attempt fails closed.
    }
  };
}

export function writeBenchmarkScore(dir: string, score: unknown): void {
  replacePrivateFile(dir, BENCHMARK_SCORE_FILE, `${JSON.stringify(score)}\n`);
}
