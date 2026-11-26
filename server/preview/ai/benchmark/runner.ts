/**
 * Bounded pilot/resume orchestration for the frozen public benchmark.
 *
 * Every dispatch goes through the existing `runEvaluation` engine with exactly
 * one sample, so uncertainty halts immediately instead of being buried in a
 * four-call batch. The runner owns only pacing, the 24-attempt cap, approval and
 * frozen-dataset gates, and durable resume state; budget, receipts and evidence
 * remain the engine's existing ownership.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MONTHLY_CAP_MICROS,
  RESERVATION_MICROS,
  effectiveBudget,
  ledgerPolicyDigest,
  type BudgetOverrides,
  type ProviderKeyResult,
} from '../config';
import { runEvaluation, type EvaluationAttempt } from '../eval-run';
import { readLedgerFile } from '../ledger-fs';
import type { ProviderTransport } from '../provider';
import { validateProposalSet } from '../validation';
import type { BenchmarkCase, BenchmarkDataset } from './schema';
import { sha256Utf8 } from './schema';
import { scoreModel, type CaseOutcome, type ModelSample, type ModelScore } from './score';
import {
  BENCHMARK_APPROVAL_FILE,
  BENCHMARK_MAX_ATTEMPTS,
  BENCHMARK_MIN_INTERVAL_MS,
  BenchmarkStateError,
  acquireBenchmarkLock,
  approvalMatches,
  attemptReceiptPath,
  parseAttemptEvidence,
  parseAttemptReceipt,
  readBenchmarkState,
  readReviewApproval,
  writeBenchmarkScore,
  writeBenchmarkState,
  type BenchmarkState,
  type FrozenBinding,
  type StoredAttempt,
  type StoredUsage,
} from './store';
import {
  BENCHMARK_MODELS,
  BENCHMARK_VARIANTS,
  benchmarkPromptSchemaHashes,
  type BenchmarkVariant,
} from './variants';

export interface BenchmarkRunDeps {
  rootDir: string;
  benchmarkDir: string;
  accountingDir: string;
  evidenceDir: string;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  readKey: (rootDir: string) => ProviderKeyResult;
  transport: ProviderTransport;
  budget?: BudgetOverrides;
  timeoutMs?: number;
}

export interface BenchmarkPair {
  case: BenchmarkCase;
  variant: BenchmarkVariant;
}

const HALTING_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'budget_exhausted',
  'provider_overrun_blocked',
  'accounting_error',
  'accounting_locked',
  'accounting_unavailable',
  'accounting_corrupt',
  'accounting_policy_mismatch',
]);

const QUALITY_CODES: ReadonlySet<string> = new Set([
  'invalid_proposal_schema',
  'invalid_entity_name',
  'temporary_id_conflicts_existing',
  'duplicate_temporary_id',
  'duplicate_existing_entity',
  'duplicate_proposed_entity',
  'duplicate_relation',
  'evidence_chunk_mismatch',
  'evidence_empty',
  'evidence_not_exact',
  'relation_source_missing',
  'relation_unknown_existing',
  'relation_unknown_temporary',
  'self_relation',
  'provider_truncated',
  'provider_refused',
  'provider_empty_content',
  'provider_invalid_content',
]);

function pairKey(caseId: string, model: string): string {
  return `${caseId}\u0000${model}`;
}

function isNonEmptyCase(benchmarkCase: BenchmarkCase): boolean {
  return benchmarkCase.gold.newEntities.length > 0 || benchmarkCase.gold.relations.length > 0;
}

export function pilotPairs(dataset: BenchmarkDataset): BenchmarkPair[] {
  const chosen = dataset.cases.find(isNonEmptyCase) ?? dataset.cases[0];
  if (!chosen) throw new BenchmarkStateError('benchmark_dataset_empty', 'Benchmark dataset has no cases');
  return BENCHMARK_VARIANTS.map((variant) => ({ case: chosen, variant }));
}

export function allPairs(dataset: BenchmarkDataset): BenchmarkPair[] {
  const pairs: BenchmarkPair[] = [];
  for (const variant of BENCHMARK_VARIANTS) {
    for (const benchmarkCase of dataset.cases) {
      pairs.push({ case: benchmarkCase, variant });
    }
  }
  return pairs;
}

function recordedPairs(state: BenchmarkState): Set<string> {
  return new Set(state.attempts.map((attempt) => pairKey(attempt.caseId, attempt.model)));
}

function currentFrozen(dataset: BenchmarkDataset): FrozenBinding {
  const hashes = benchmarkPromptSchemaHashes();
  return {
    datasetSha256: dataset.datasetSha256,
    sourcesSha256: dataset.sourcesSha256,
    systemPromptSha256: hashes.systemPromptSha256,
    schemaSha256: hashes.schemaSha256,
    models: [...BENCHMARK_MODELS],
  };
}

function frozenMismatch(state: BenchmarkState, dataset: BenchmarkDataset): boolean {
  if (state.frozen === null) return false;
  const expected = currentFrozen(dataset);
  const keys: readonly (keyof FrozenBinding)[] = [
    'datasetSha256',
    'sourcesSha256',
    'systemPromptSha256',
    'schemaSha256',
    'models',
  ];
  return keys.some(
    (key) => JSON.stringify(state.frozen?.[key]) !== JSON.stringify(expected[key]),
  );
}

export interface BenchmarkApprovalState {
  present: boolean;
  matches: boolean;
}

export function approvalState(deps: BenchmarkRunDeps, dataset: BenchmarkDataset): BenchmarkApprovalState {
  const approval = readReviewApproval(deps.benchmarkDir);
  const hashes = benchmarkPromptSchemaHashes();
  return {
    present: approval !== null,
    matches: approvalMatches(approval, {
      datasetSha256: dataset.datasetSha256,
      sourcesSha256: dataset.sourcesSha256,
      ...hashes,
    }),
  };
}

export interface BenchmarkPlanMetadata {
  command: 'plan';
  dataset: {
    name: string;
    language: string;
    sha256: string;
    sourcesSha256: string;
    cases: number;
    categories: Record<string, number>;
  };
  models: readonly string[];
  pairs: number;
  pilot: Array<{ caseId: string; model: string }>;
  estimatedPilotReservationMicros: number;
  estimatedTotalReservationMicros: number;
  capMicros: number;
  reservationMicros: number;
  approval: BenchmarkApprovalState;
  frozen: FrozenBinding | null;
  dispatches: number;
  remainingPairs: number;
  paidCalls: 'none';
}

export function buildPlan(deps: BenchmarkRunDeps, dataset: BenchmarkDataset): BenchmarkPlanMetadata {
  const state = readBenchmarkState(deps.benchmarkDir);
  const pairs = allPairs(dataset);
  const recorded = recordedPairs(state);
  const categories: Record<string, number> = {};
  for (const benchmarkCase of dataset.cases) {
    categories[benchmarkCase.category] = (categories[benchmarkCase.category] ?? 0) + 1;
  }
  const pilot = pilotPairs(dataset);
  return {
    command: 'plan',
    dataset: {
      name: dataset.name,
      language: dataset.language,
      sha256: dataset.datasetSha256,
      sourcesSha256: dataset.sourcesSha256,
      cases: dataset.cases.length,
      categories,
    },
    models: BENCHMARK_MODELS,
    pairs: pairs.length,
    pilot: pilot.map((pair) => ({ caseId: pair.case.id, model: pair.variant.model })),
    estimatedPilotReservationMicros: pilot.length * RESERVATION_MICROS,
    estimatedTotalReservationMicros: pairs.length * RESERVATION_MICROS,
    capMicros: MONTHLY_CAP_MICROS,
    reservationMicros: RESERVATION_MICROS,
    approval: approvalState(deps, dataset),
    frozen: state.frozen,
    dispatches: state.attempts.filter((attempt) => attempt.attempted).length,
    remainingPairs: pairs.filter((pair) => !recorded.has(pairKey(pair.case.id, pair.variant.model))).length,
    paidCalls: 'none',
  };
}

function classify(
  attempt: EvaluationAttempt,
  paidCalls: number,
): { status: StoredAttempt['status']; attempted: boolean } {
  // The engine's own paid-call counter is the only proof that a model was
  // actually dispatched; a reservation id or an error code can exist without one.
  if (paidCalls === 0) return { status: 'refused', attempted: false };
  if (!attempt.error) return { status: 'completed', attempted: true };
  if (QUALITY_CODES.has(attempt.error.code)) return { status: 'quality', attempted: true };
  return { status: 'halted', attempted: true };
}

function toStoredUsage(attempt: EvaluationAttempt): StoredUsage | undefined {
  if (!attempt.usage) return undefined;
  return {
    promptTokens: attempt.usage.promptTokens,
    completionTokens: attempt.usage.completionTokens,
    totalTokens: attempt.usage.totalTokens,
    costMicros: attempt.usage.costMicros,
    reconciled: attempt.usage.reconciled,
    reportedOverrun: attempt.usage.reportedOverrun,
  };
}

function toStoredAttempt(
  pair: BenchmarkPair,
  attempt: EvaluationAttempt,
  at: string,
  paidCalls: number,
): StoredAttempt {
  const classification = classify(attempt, paidCalls);
  const usage = toStoredUsage(attempt);
  return {
    caseId: pair.case.id,
    model: pair.variant.model,
    status: classification.status,
    attempted: classification.attempted,
    attemptId: attempt.attemptId,
    reservationId: attempt.reservationId,
    at,
    ...(usage ? { usage } : {}),
    ...(attempt.proposals ? { proposals: attempt.proposals } : {}),
    ...(attempt.error ? { error: attempt.error } : {}),
  };
}

function readStoredJson(file: string, code: string, message: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new BenchmarkStateError(code, message);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new BenchmarkStateError(code, message);
  }
}

function readReservations(deps: BenchmarkRunDeps, policyDigest: string) {
  try {
    const ledger = readLedgerFile(deps.accountingDir, policyDigest, (deps.now ?? (() => new Date()))());
    return new Map(ledger.reservations.map((reservation) => [reservation.id, reservation]));
  } catch (error) {
    throw new BenchmarkStateError(
      'benchmark_ledger_mismatch',
      error instanceof Error ? error.message : 'Benchmark accounting could not be read',
    );
  }
}

function verifyStoredAttempts(
  deps: BenchmarkRunDeps,
  dataset: BenchmarkDataset,
  state: BenchmarkState,
  requireReconciledUsage: boolean,
): void {
  const budget = effectiveBudget(deps.budget ?? {});
  const policyDigest = ledgerPolicyDigest(deps.budget ?? {});
  let reservations: ReturnType<typeof readReservations> | null = null;

  for (const attempt of state.attempts) {
    const benchmarkCase = dataset.cases.find((candidate) => candidate.id === attempt.caseId);
    if (!benchmarkCase) {
      throw new BenchmarkStateError('benchmark_state_tampered', 'Benchmark state references an unknown case');
    }
    const variant = BENCHMARK_VARIANTS.find((candidate) => candidate.model === attempt.model);
    if (!variant) {
      throw new BenchmarkStateError('benchmark_state_tampered', 'Benchmark state references an unknown model');
    }
    const request = variant.prepare(benchmarkCase.source.payload);
    const requestSha256 = sha256Utf8(request.body);
    const expectedAttemptId = `ev_${requestSha256.slice(0, 32)}`;
    if (attempt.attemptId !== null && attempt.attemptId !== expectedAttemptId) {
      throw new BenchmarkStateError('benchmark_state_tampered', 'Benchmark attempt receipt identity does not match');
    }
    if (!attempt.attempted) continue;
    if (attempt.attemptId === null || attempt.reservationId === null) {
      throw new BenchmarkStateError('benchmark_state_tampered', 'An attempted benchmark record has no identities');
    }

    const receiptPath = attemptReceiptPath(deps.accountingDir, expectedAttemptId);
    if (!existsSync(receiptPath)) {
      throw new BenchmarkStateError(
        'benchmark_receipt_missing',
        'A recorded benchmark attempt has no durable pre-dispatch receipt',
      );
    }
    const receipt = parseAttemptReceipt(
      readStoredJson(receiptPath, 'benchmark_receipt_tampered', 'A benchmark receipt is unreadable'),
    );
    if (
      !receipt ||
      receipt.attemptId !== expectedAttemptId ||
      receipt.sampleId !== benchmarkCase.id ||
      receipt.model !== variant.model ||
      receipt.requestSha256 !== requestSha256 ||
      receipt.requestBytes !== request.bytes ||
      receipt.policyDigest !== policyDigest ||
      receipt.reservationId !== attempt.reservationId ||
      JSON.stringify(receipt.profile) !== JSON.stringify(variant.profile)
    ) {
      throw new BenchmarkStateError(
        'benchmark_receipt_tampered',
        'A benchmark pre-dispatch receipt does not match the expected request, model, profile or policy',
      );
    }

    reservations ??= readReservations(deps, policyDigest);
    const reservation = reservations.get(attempt.reservationId);
    if (
      !reservation ||
      reservation.jobId !== expectedAttemptId ||
      reservation.amountMicros !== budget.reservationMicros
    ) {
      throw new BenchmarkStateError(
        'benchmark_reservation_mismatch',
        'A benchmark attempt has no matching durable reservation for its request',
      );
    }

    const evidencePath = path.join(deps.evidenceDir, `${expectedAttemptId}.json`);
    if (!existsSync(evidencePath)) {
      throw new BenchmarkStateError('benchmark_evidence_missing', 'A recorded benchmark attempt has no durable evidence');
    }
    const evidence = parseAttemptEvidence(
      readStoredJson(evidencePath, 'benchmark_evidence_tampered', 'Benchmark attempt evidence is unreadable'),
    );
    if (
      !evidence ||
      evidence.attemptId !== expectedAttemptId ||
      evidence.sampleId !== benchmarkCase.id ||
      evidence.model !== variant.model ||
      evidence.requestSha256 !== requestSha256 ||
      evidence.requestBytes !== request.bytes ||
      evidence.policyDigest !== policyDigest ||
      evidence.reservationId !== attempt.reservationId ||
      JSON.stringify(evidence.usage ?? null) !== JSON.stringify(attempt.usage ?? null) ||
      JSON.stringify(evidence.proposals ?? null) !== JSON.stringify(attempt.proposals ?? null) ||
      JSON.stringify(evidence.error ?? null) !== JSON.stringify(attempt.error ?? null)
    ) {
      throw new BenchmarkStateError(
        'benchmark_evidence_tampered',
        'Stored benchmark evidence does not match the recorded attempt result',
      );
    }

    if (attempt.status === 'completed') {
      // Read-only scoring may report an unknown cost; dispatch may not run on
      // one, so only dispatch insists on a reconciled usage.
      if (
        !attempt.proposals ||
        (requireReconciledUsage && (!attempt.usage || attempt.usage.reconciled !== true))
      ) {
        throw new BenchmarkStateError(
          'benchmark_incomplete_attempt',
          'A completed benchmark attempt is missing a reconciled result; refusing to retry',
        );
      }
      try {
        validateProposalSet(attempt.proposals, {
          chunkId: benchmarkCase.input.chunk.id,
          chunkText: benchmarkCase.input.chunk.text,
          sourceEntryId: benchmarkCase.input.entry.id,
          existingEntities: benchmarkCase.input.existingEntities,
        });
      } catch {
        throw new BenchmarkStateError(
          'benchmark_evidence_tampered',
          'Stored benchmark proposals no longer validate against the case input',
        );
      }
    }
  }
}

export interface BenchmarkRunReport {
  command: 'pilot' | 'run';
  status: 'dry_run' | 'completed' | 'halted' | 'refused' | 'not_configured' | 'nothing_to_do';
  selectedPairs: number;
  dispatched: number;
  reused: number;
  attempts: Array<{
    caseId: string;
    model: string;
    status: StoredAttempt['status'];
    attemptId: string | null;
    error?: { code: string; message: string };
  }>;
  halted: { reason: string } | null;
  error?: { code: string };
  paidCalls: number | 'none';
}

function reportAttempts(state: BenchmarkState, pairs: readonly BenchmarkPair[]): BenchmarkRunReport['attempts'] {
  const wanted = new Set(pairs.map((pair) => pairKey(pair.case.id, pair.variant.model)));
  return state.attempts
    .filter((attempt) => wanted.has(pairKey(attempt.caseId, attempt.model)))
    .map((attempt) => ({
      caseId: attempt.caseId,
      model: attempt.model,
      status: attempt.status,
      attemptId: attempt.attemptId,
      ...(attempt.error ? { error: attempt.error } : {}),
    }));
}

async function dispatchPairs(
  deps: BenchmarkRunDeps,
  dataset: BenchmarkDataset,
  pairs: readonly BenchmarkPair[],
  confirm: boolean,
  command: 'pilot' | 'run',
  requirePilot: boolean,
): Promise<BenchmarkRunReport> {
  if (!confirm) {
    return {
      command,
      status: 'dry_run',
      selectedPairs: pairs.length,
      dispatched: 0,
      reused: 0,
      attempts: [],
      halted: null,
      paidCalls: 'none',
    };
  }

  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => delay(ms));
  const release = acquireBenchmarkLock(deps.benchmarkDir, now);
  let dispatched = 0;
  let halted: { reason: string } | null = null;
  try {
    const approval = approvalState(deps, dataset);
    if (!approval.present) {
      throw new BenchmarkStateError(
        'benchmark_approval_required',
        `A parent review approval with PASS and hashes is required (${BENCHMARK_APPROVAL_FILE})`,
      );
    }
    if (!approval.matches) {
      throw new BenchmarkStateError('benchmark_approval_mismatch', 'Benchmark review approval does not match this dataset');
    }

    let state = readBenchmarkState(deps.benchmarkDir);
    if (frozenMismatch(state, dataset)) {
      throw new BenchmarkStateError('benchmark_dataset_changed', 'Benchmark dataset or prompt differs from the frozen run');
    }
    if (state.halted !== null) {
      throw new BenchmarkStateError('benchmark_halted', 'Benchmark is halted; operator review is required before resuming');
    }
    verifyStoredAttempts(deps, dataset, state, true);
    const recorded = recordedPairs(state);
    if (requirePilot) {
      for (const pair of pilotPairs(dataset)) {
        if (!recorded.has(pairKey(pair.case.id, pair.variant.model))) {
          throw new BenchmarkStateError('benchmark_pilot_required', 'Run the pilot for both models before the full run');
        }
      }
    }
    const todo = pairs.filter((pair) => !recorded.has(pairKey(pair.case.id, pair.variant.model)));
    if (todo.length === 0) {
      return {
        command,
        status: 'nothing_to_do',
        selectedPairs: pairs.length,
        dispatched: 0,
        reused: pairs.length,
        attempts: reportAttempts(state, pairs),
        halted: null,
        paidCalls: 'none',
      };
    }

    const key = deps.readKey(deps.rootDir);
    if (key.key === null) {
      return {
        command,
        status: 'not_configured',
        selectedPairs: pairs.length,
        dispatched: 0,
        reused: pairs.length - todo.length,
        attempts: reportAttempts(state, pairs),
        halted: null,
        paidCalls: 'none',
        ...(key.problem ? { error: { code: key.problem } } : {}),
      };
    }

    if (state.frozen === null) {
      state = { ...state, frozen: currentFrozen(dataset) };
      writeBenchmarkState(deps.benchmarkDir, state);
    }
    let attemptedCount = state.attempts.filter((attempt) => attempt.attempted).length;

    for (const pair of todo) {
      if (attemptedCount >= BENCHMARK_MAX_ATTEMPTS) {
        halted = { reason: 'attempt_cap_reached' };
        break;
      }
      const request = pair.variant.prepare(pair.case.source.payload);
      const attemptId = `ev_${sha256Utf8(request.body).slice(0, 32)}`;
      if (existsSync(attemptReceiptPath(deps.accountingDir, attemptId))) {
        throw new BenchmarkStateError(
          'benchmark_incomplete_attempt',
          'A pre-dispatch receipt exists without a complete benchmark result; refusing to retry',
        );
      }

      if (state.lastDispatchAt !== null) {
        const elapsed = now().getTime() - Date.parse(state.lastDispatchAt);
        const wait = BENCHMARK_MIN_INTERVAL_MS - elapsed;
        if (wait > 0) await sleep(wait);
      }
      state = { ...state, lastDispatchAt: now().toISOString() };
      writeBenchmarkState(deps.benchmarkDir, state);

      const result = await runEvaluation({
        dir: deps.accountingDir,
        evidenceDir: deps.evidenceDir,
        key: key.key,
        sources: [pair.case.source],
        transport: deps.transport,
        variant: pair.variant,
        now,
        sleep,
        maxPaidCalls: 1,
        ...(deps.budget ? { budget: deps.budget } : {}),
        ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
      });

      const attempt = result.attempts[0];
      if (!attempt) throw new BenchmarkStateError('benchmark_engine_empty', 'Benchmark engine returned no attempt');
      const record = toStoredAttempt(pair, attempt, now().toISOString(), result.paidCalls);
      state = { ...state, attempts: [...state.attempts, record] };
      writeBenchmarkState(deps.benchmarkDir, state);
      dispatched += result.paidCalls;
      if (record.attempted) attemptedCount += 1;

      if (!record.attempted) {
        if (HALTING_REFUSAL_CODES.has(record.error?.code ?? '')) {
          halted = { reason: record.error?.code ?? 'pre_dispatch_refused' };
        }
      } else if (record.status === 'halted') {
        halted = { reason: record.error?.code ?? 'provider_failure' };
      } else if (record.usage && !record.usage.reconciled) {
        halted = { reason: 'unreconciled_usage' };
      } else if (record.usage?.reportedOverrun) {
        halted = { reason: 'provider_overrun' };
      }
      if (halted !== null) {
        state = { ...state, halted: { reason: halted.reason, at: now().toISOString() } };
        writeBenchmarkState(deps.benchmarkDir, state);
        break;
      }
    }

    const finalState = readBenchmarkState(deps.benchmarkDir);
    return {
      command,
      status: halted === null ? 'completed' : 'halted',
      selectedPairs: pairs.length,
      dispatched,
      reused: pairs.length - todo.length,
      attempts: reportAttempts(finalState, pairs),
      halted,
      paidCalls: dispatched,
    };
  } finally {
    release();
  }
}

export async function runPilot(
  deps: BenchmarkRunDeps,
  dataset: BenchmarkDataset,
  confirm: boolean,
): Promise<BenchmarkRunReport> {
  return dispatchPairs(deps, dataset, pilotPairs(dataset), confirm, 'pilot', false);
}

export async function runRemaining(
  deps: BenchmarkRunDeps,
  dataset: BenchmarkDataset,
  confirm: boolean,
): Promise<BenchmarkRunReport> {
  return dispatchPairs(deps, dataset, allPairs(dataset), confirm, 'run', true);
}

export interface BenchmarkScoreReport {
  command: 'score';
  datasetSha256: string;
  sourcesSha256: string;
  models: Record<string, ModelScore>;
  halted: { reason: string } | null;
}

export function scoreBenchmark(
  deps: BenchmarkRunDeps,
  dataset: BenchmarkDataset,
  writeFile: boolean,
): BenchmarkScoreReport {
  const state = readBenchmarkState(deps.benchmarkDir);
  if (frozenMismatch(state, dataset)) {
    throw new BenchmarkStateError(
      'benchmark_dataset_changed',
      'Benchmark dataset or prompt differs from the frozen run; stored results cannot be regraded',
    );
  }
  verifyStoredAttempts(deps, dataset, state, false);
  const models: Record<string, ModelScore> = {};
  for (const variant of BENCHMARK_VARIANTS) {
    const samples: ModelSample[] = dataset.cases.map((benchmarkCase) => {
      const record = state.attempts.find(
        (attempt) => attempt.caseId === benchmarkCase.id && attempt.model === variant.model,
      );
      let outcome: CaseOutcome;
      if (!record || !record.attempted) {
        outcome = { attempted: false, ...(record?.error ? { errorCode: record.error.code } : {}) };
      } else {
        outcome = {
          attempted: true,
          valid: record.status === 'completed',
          prediction: record.status === 'completed' ? (record.proposals ?? null) : null,
          ...(record.error ? { errorCode: record.error.code } : {}),
          ...(record.usage
            ? { costMicros: record.usage.costMicros, usageReconciled: record.usage.reconciled }
            : { usageReconciled: false }),
        };
      }
      return {
        case: {
          caseId: benchmarkCase.id,
          category: benchmarkCase.category,
          entryId: benchmarkCase.input.entry.id,
          gold: benchmarkCase.gold,
        },
        outcome,
      };
    });
    models[variant.key] = scoreModel(variant.model, samples, dataset.cases.length);
  }
  const report: BenchmarkScoreReport = {
    command: 'score',
    datasetSha256: dataset.datasetSha256,
    sourcesSha256: dataset.sourcesSha256,
    models,
    halted: state.halted,
  };
  if (writeFile) writeBenchmarkScore(deps.benchmarkDir, report);
  return report;
}
