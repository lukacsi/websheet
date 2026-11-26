/**
 * Dry-run-first CLI for the shared-ledger DeepSeek evaluation.
 *
 * Only metadata reaches stdout: identifiers, digests, counts and configured
 * costs. The provider key is looked up only for a confirmed paid run, through
 * the existing worktree loader; raw evidence stays under the ignored `.preview/`
 * tree. Nothing here writes a character, accepts a proposal, or retries.
 */

import { readFileSync } from 'node:fs';
import {
  MONTHLY_CAP_MICROS,
  ORIGINAL_QWEN_POLICY_DIGEST,
  RESERVATION_MICROS,
  ledgerPolicyDigest,
  type ProviderKeyResult,
} from './config';
import type { EvaluationSource } from './eval-manifest';
import { parseEvalManifest } from './eval-manifest';
import { EVAL_MAX_PAID_CALLS, runEvaluation } from './eval-run';
import { readLedgerFileWithRaw } from './ledger-fs';
import { migrateLedgerToCombinedPolicy } from './ledger-migrate';
import { BudgetLedger, LedgerError, type LedgerStatus } from './ledger';
import { ledgerTotals } from './ledger-schema';
import type { ProviderTransport } from './provider-transport';

export interface EvalCliDeps {
  rootDir: string;
  accountingDir: string;
  evidenceRoot: string;
  readKey: (rootDir: string) => ProviderKeyResult;
  transport: ProviderTransport;
  writeLine: (line: string) => void;
  now?: () => Date;
}

const USAGE =
  'usage: preview-ai-eval [status] | migrate [--confirm] | run --manifest <file> [--confirm]';

function emit(deps: EvalCliDeps, value: Record<string, unknown>): void {
  deps.writeLine(JSON.stringify(value));
}

function ledgerState(digest: string): 'combined' | 'original-qwen' | 'unknown' {
  if (digest === ledgerPolicyDigest()) return 'combined';
  if (digest === ORIGINAL_QWEN_POLICY_DIGEST) return 'original-qwen';
  return 'unknown';
}

function budgetStatus(deps: EvalCliDeps): LedgerStatus | null {
  try {
    return new BudgetLedger({ dir: deps.accountingDir, now: deps.now }).status();
  } catch {
    return null;
  }
}

function statusCommand(deps: EvalCliDeps): number {
  const read = readLedgerFileWithRaw(deps.accountingDir);
  if (!read) {
    emit(deps, {
      command: 'status',
      ledgerState: 'missing',
      migration: 'required',
      capMicros: MONTHLY_CAP_MICROS,
      reservationMicros: RESERVATION_MICROS,
      paidCalls: 'none',
    });
    return 0;
  }
  const state = ledgerState(read.ledger.policyDigest);
  const budget = state === 'combined' ? budgetStatus(deps) : null;
  emit(deps, {
    command: 'status',
    ledgerState: state,
    migration: state === 'combined' ? 'applied' : 'required',
    policyDigest: read.ledger.policyDigest,
    ...ledgerTotals(read.ledger),
    capMicros: MONTHLY_CAP_MICROS,
    reservationMicros: RESERVATION_MICROS,
    ...(budget
      ? {
          spentMicros: budget.spentMicros,
          outstandingReservedMicros: budget.reservedMicros,
          remainingMicros: budget.remainingMicros,
          blocked: budget.blocked,
        }
      : {}),
    paidCalls: 'none',
  });
  return 0;
}

async function migrateCommand(deps: EvalCliDeps, confirm: boolean): Promise<number> {
  const read = readLedgerFileWithRaw(deps.accountingDir);
  if (!read) {
    emit(deps, {
      command: 'migrate',
      status: 'refused',
      code: 'migration_no_ledger',
      message: 'No AI accounting ledger exists to migrate',
    });
    return 1;
  }
  if (!confirm) {
    emit(deps, {
      command: 'migrate',
      status: 'dry_run',
      fromPolicyDigest: read.ledger.policyDigest,
      toPolicyDigest: ledgerPolicyDigest(),
      ...ledgerTotals(read.ledger),
    });
    return 0;
  }
  try {
    const result = await migrateLedgerToCombinedPolicy({
      dir: deps.accountingDir,
      ...(deps.now ? { now: deps.now } : {}),
    });
    emit(deps, {
      command: 'migrate',
      status: result.status,
      fromPolicyDigest: result.fromPolicyDigest,
      toPolicyDigest: result.toPolicyDigest,
      reservationCount: result.reservationCount,
      reservedMicros: result.reservedMicros,
      settledMicros: result.settledMicros,
      backupFile: result.backupFile,
    });
    return 0;
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    emit(deps, {
      command: 'migrate',
      status: 'refused',
      code: error.code,
      message: error.message,
    });
    return 1;
  }
}

function loadManifest(manifestPath: string): EvaluationSource[] {
  const contents = readFileSync(manifestPath, 'utf8');
  return parseEvalManifest(JSON.parse(contents) as unknown);
}

async function runCommand(
  deps: EvalCliDeps,
  options: { manifestPath?: string; confirm: boolean },
): Promise<number> {
  if (!options.manifestPath) {
    emit(deps, {
      command: 'run',
      status: 'refused',
      code: 'eval_manifest_required',
      message: 'Pass --manifest <file> with caller-supplied evaluation samples',
    });
    return 1;
  }
  let sources: EvaluationSource[];
  try {
    sources = loadManifest(options.manifestPath);
  } catch {
    emit(deps, {
      command: 'run',
      status: 'refused',
      code: 'eval_manifest_invalid',
      message: 'Evaluation input manifest could not be loaded',
    });
    return 1;
  }
  const bounded = sources.slice(0, EVAL_MAX_PAID_CALLS);
  if (!options.confirm) {
    emit(deps, {
      command: 'run',
      status: 'dry_run',
      samples: sources.length,
      executableSamples: bounded.length,
      estimatedReservationMicros: RESERVATION_MICROS,
      estimatedTotalMicros: bounded.length * RESERVATION_MICROS,
      capMicros: MONTHLY_CAP_MICROS,
      paidCalls: 'none',
    });
    return 0;
  }
  const key = deps.readKey(deps.rootDir);
  if (key.key === null) {
    emit(deps, {
      command: 'run',
      status: 'not_configured',
      ...(key.problem ? { problem: key.problem } : {}),
      paidCalls: 'none',
    });
    return 1;
  }
  try {
    const result = await runEvaluation({
      dir: deps.accountingDir,
      evidenceDir: deps.evidenceRoot,
      key: key.key,
      sources: bounded,
      transport: deps.transport,
      ...(deps.now ? { now: deps.now } : {}),
    });
    emit(deps, {
      command: 'run',
      status: 'completed',
      runId: result.runId,
      paidCalls: result.paidCalls,
      stopped: result.stopped,
      attempts: result.attempts.map((attempt) => ({
        sampleId: attempt.sampleId,
        attemptId: attempt.attemptId,
        reservationId: attempt.reservationId,
        state: attempt.state,
        ...(attempt.usage
          ? {
              usage: {
                promptTokens: attempt.usage.promptTokens,
                completionTokens: attempt.usage.completionTokens,
                totalTokens: attempt.usage.totalTokens,
                costMicros: attempt.usage.costMicros,
                reconciled: attempt.usage.reconciled,
                reportedOverrun: attempt.usage.reportedOverrun,
              },
            }
          : {}),
        ...(attempt.error ? { error: attempt.error } : {}),
      })),
      ...(result.ledger
        ? {
            ledger: {
              spentMicros: result.ledger.spentMicros,
              reservedMicros: result.ledger.reservedMicros,
              remainingMicros: result.ledger.remainingMicros,
              blocked: result.ledger.blocked,
            },
          }
        : {}),
    });
    return 0;
  } catch {
    emit(deps, {
      command: 'run',
      status: 'failed',
      code: 'eval_run_failed',
      message: 'The evaluation run stopped before completing',
    });
    return 1;
  }
}

export async function runEvalCli(argv: readonly string[], deps: EvalCliDeps): Promise<number> {
  const [command = 'status', ...rest] = argv;
  const confirm = rest.includes('--confirm');
  const manifestIndex = rest.indexOf('--manifest');
  const manifestPath = manifestIndex >= 0 ? rest[manifestIndex + 1] : undefined;
  const allowed = new Set(
    ['--confirm', '--manifest', manifestPath ?? ''].filter((value) => value !== ''),
  );
  if (rest.some((argument) => !allowed.has(argument))) {
    emit(deps, { command, status: 'refused', code: 'eval_usage', message: USAGE });
    return 1;
  }
  if (manifestIndex >= 0 && !manifestPath) {
    emit(deps, { command, status: 'refused', code: 'eval_usage', message: USAGE });
    return 1;
  }

  switch (command) {
    case 'status':
      return statusCommand(deps);
    case 'migrate':
      return migrateCommand(deps, confirm);
    case 'run':
      return runCommand(deps, {
        ...(manifestPath ? { manifestPath } : {}),
        confirm,
      });
    case '--help':
      emit(deps, { command: 'help', usage: USAGE, paidCalls: 'none' });
      return 0;
    default:
      emit(deps, { command, status: 'refused', code: 'eval_usage', message: USAGE });
      return 1;
  }
}
