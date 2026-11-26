/**
 * One bounded evaluation run on the shared ledger.
 *
 * Per sample: admit the exact body, refuse duplicates, reserve durably, write a
 * private attempt receipt, dispatch exactly once, settle trusted usage, and
 * keep the raw evidence under the ignored `.preview/` tree. There are no
 * retries, no cache, no acceptance, and no character writes.
 */

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  PREVIEW_AI_PROVIDER,
  type PreviewAiProposalSet,
} from '../../../src/types/preview-ai';
import {
  DEEPSEEK_EVAL_MODEL,
  PROVIDER_TIMEOUT_MS,
  ledgerPolicyDigest,
  type BudgetOverrides,
} from './config';
import { EVAL_PROVIDER_PROFILE, prepareEvalProviderRequest } from './eval-provider';
import type { EvaluationSource } from './eval-manifest';
import { replacePrivateFile, writePrivateFile } from './ledger-fs';
import { BudgetLedger, LedgerError, type LedgerStatus } from './ledger';
import {
  ProviderAdmissionError,
  ProviderCallError,
  callProvider,
  type PreparedProviderRequest,
  type ProviderPayloadSource,
  type ProviderProfile,
  type ProviderTransport,
  type ProviderUsage,
} from './provider';
import { ProposalValidationError, validateProposalSet } from './validation';

export const EVAL_MIN_INTERVAL_MS = 6_100;
export const EVAL_MAX_PAID_CALLS = 4;
export const EVAL_ATTEMPT_DIR = 'eval-attempts';

/**
 * A fixed request builder + profile + receipt identity. The default keeps the
 * evaluation path on DeepSeek; the benchmark supplies the Qwen variant instead.
 */
export interface EvaluationVariant {
  model: string;
  profile: ProviderProfile;
  prepare: (source: ProviderPayloadSource) => PreparedProviderRequest;
}

const DEFAULT_EVALUATION_VARIANT: EvaluationVariant = {
  model: DEEPSEEK_EVAL_MODEL,
  profile: EVAL_PROVIDER_PROFILE,
  prepare: prepareEvalProviderRequest,
};

export interface EvaluationRunOptions {
  dir: string;
  evidenceDir: string;
  key: string;
  sources: readonly EvaluationSource[];
  transport: ProviderTransport;
  variant?: EvaluationVariant;
  now?: () => Date;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  budget?: BudgetOverrides;
  minIntervalMs?: number;
  maxPaidCalls?: number;
}

export interface EvaluationAttempt {
  sampleId: string;
  attemptId: string | null;
  reservationId: string | null;
  state: 'review' | 'failed';
  usage?: ProviderUsage;
  proposals?: PreviewAiProposalSet;
  error?: { code: string; message: string };
}

export interface EvaluationRunResult {
  runId: string;
  attempts: EvaluationAttempt[];
  paidCalls: number;
  stopped: boolean;
  ledger: LedgerStatus | null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function runEvaluation(options: EvaluationRunOptions): Promise<EvaluationRunResult> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => delay(ms));
  const variant = options.variant ?? DEFAULT_EVALUATION_VARIANT;
  const maxPaidCalls = options.maxPaidCalls ?? EVAL_MAX_PAID_CALLS;
  const minIntervalMs = options.minIntervalMs ?? EVAL_MIN_INTERVAL_MS;
  if (!Number.isInteger(maxPaidCalls) || maxPaidCalls < 1 || maxPaidCalls > EVAL_MAX_PAID_CALLS) {
    throw new Error(`An evaluation run may make between 1 and ${EVAL_MAX_PAID_CALLS} paid calls`);
  }
  const policyDigest = ledgerPolicyDigest(options.budget);
  const ledger = new BudgetLedger({ dir: options.dir, now, ...options.budget });
  const attemptDir = path.join(options.dir, EVAL_ATTEMPT_DIR);
  const runId = `eval-${now().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
  mkdirSync(options.evidenceDir, { recursive: true, mode: 0o700 });
  chmodSync(options.evidenceDir, 0o700);

  const attempts: EvaluationAttempt[] = [];
  let paidCalls = 0;
  let stopped = false;

  for (const source of options.sources) {
    if (paidCalls >= maxPaidCalls) {
      stopped = true;
      break;
    }

    let request;
    try {
      request = variant.prepare(source.payload);
    } catch (error) {
      if (error instanceof ProviderAdmissionError) {
        attempts.push({
          sampleId: source.sampleId,
          attemptId: null,
          reservationId: null,
          state: 'failed',
          error: { code: error.code, message: error.message },
        });
        continue;
      }
      throw error;
    }

    const requestSha256 = sha256(request.body);
    const attemptId = `ev_${requestSha256.slice(0, 32)}`;
    if (existsSync(path.join(attemptDir, `${attemptId}.json`))) {
      attempts.push({
        sampleId: source.sampleId,
        attemptId,
        reservationId: null,
        state: 'failed',
        error: {
          code: 'eval_attempt_exists',
          message: 'An attempt receipt already exists for this exact request; nothing was dispatched',
        },
      });
      continue;
    }

    let reservationId: string;
    try {
      const reservation = await ledger.reserve(attemptId);
      reservationId = reservation.reservationId;
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      attempts.push({
        sampleId: source.sampleId,
        attemptId,
        reservationId: null,
        state: 'failed',
        error: { code: error.code, message: error.message },
      });
      stopped = true;
      break;
    }

    const createdAt = now().toISOString();
    try {
      writePrivateFile(
        attemptDir,
        `${attemptId}.json`,
        `${JSON.stringify({
          version: 1,
          runId,
          sampleId: source.sampleId,
          attemptId,
          reservationId,
          provider: PREVIEW_AI_PROVIDER,
          model: variant.model,
          profile: variant.profile,
          policyDigest,
          requestSha256,
          requestBytes: request.bytes,
          createdAt,
          phase: 'dispatched',
        })}\n`,
      );
    } catch (error) {
      attempts.push({
        sampleId: source.sampleId,
        attemptId,
        reservationId,
        state: 'failed',
        error: {
          code: error instanceof LedgerError ? error.code : 'accounting_error',
          message: 'Attempt receipt could not be persisted; the reservation is retained',
        },
      });
      stopped = true;
      break;
    }

    if (paidCalls > 0) await sleep(minIntervalMs);
    paidCalls += 1;

    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let result: Awaited<ReturnType<typeof callProvider>> | null = null;
    let callError: unknown = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ProviderCallError('provider_timeout', 'Provider request timed out'));
      }, options.timeoutMs ?? PROVIDER_TIMEOUT_MS);
    });
    try {
      result = await Promise.race([
        callProvider({
          key: options.key,
          request,
          transport: options.transport,
          signal: controller.signal,
          profile: variant.profile,
        }),
        timeout,
      ]);
    } catch (error) {
      callError = error;
    } finally {
      if (timer) clearTimeout(timer);
    }

    const usage =
      result?.usage ?? (callError instanceof ProviderCallError ? callError.usage : undefined);
    let reportedOverrun = false;
    if (usage) {
      try {
        const settled = await ledger.settle(
          reservationId,
          usage.reconciled ? usage.costMicros : null,
          usage.reportedOverrun,
        );
        reportedOverrun = usage.reportedOverrun || settled.reportedOverrun;
      } catch (error) {
        if (!(error instanceof LedgerError)) throw error;
        attempts.push({
          sampleId: source.sampleId,
          attemptId,
          reservationId,
          state: 'failed',
          usage,
          error: {
            code: 'accounting_error',
            message: 'Provider usage could not be reconciled; the reservation is retained',
          },
        });
        stopped = true;
        break;
      }
    }

    let proposals: PreviewAiProposalSet | undefined;
    let error: { code: string; message: string } | undefined;
    if (reportedOverrun) {
      error = {
        code: 'provider_overrun',
        message: 'Provider-reported usage exceeded the configured reservation; evaluation stopped',
      };
    } else if (callError) {
      error = {
        code: callError instanceof ProviderCallError ? callError.code : 'provider_unreachable',
        message: callError instanceof Error ? callError.message : 'Provider request failed',
      };
    } else if (!result) {
      error = { code: 'provider_unreachable', message: 'Provider request failed' };
    } else {
      try {
        proposals = validateProposalSet(result.rawContent, {
          chunkId: source.payload.chunk.id,
          chunkText: source.payload.chunk.text,
          sourceEntryId: source.payload.entryId,
          existingEntities: source.existingEntities,
        });
      } catch (validationError) {
        error =
          validationError instanceof ProposalValidationError
            ? { code: validationError.code, message: validationError.message }
            : { code: 'invalid_proposal_schema', message: 'Provider proposals could not be validated' };
      }
    }

    const attempt: EvaluationAttempt = {
      sampleId: source.sampleId,
      attemptId,
      reservationId,
      state: error ? 'failed' : 'review',
      ...(usage ? { usage } : {}),
      ...(proposals ? { proposals } : {}),
      ...(error ? { error } : {}),
    };
    attempts.push(attempt);

    replacePrivateFile(
      options.evidenceDir,
      `${attemptId}.json`,
      `${JSON.stringify({
        version: 1,
        runId,
        sampleId: source.sampleId,
        attemptId,
        reservationId,
        provider: PREVIEW_AI_PROVIDER,
        model: variant.model,
        policyDigest,
        requestSha256,
        requestBytes: request.bytes,
        createdAt,
        ...(result ? { rawContent: result.rawContent } : {}),
        ...(usage ? { usage } : {}),
        ...(proposals ? { proposals } : {}),
        ...(error ? { error } : {}),
      })}\n`,
    );

    if (attempt.state === 'failed' && error?.code === 'provider_overrun') {
      stopped = true;
      break;
    }
  }

  let ledgerStatus: LedgerStatus | null = null;
  try {
    ledgerStatus = ledger.status();
  } catch {
    ledgerStatus = null;
  }
  return { runId, attempts, paidCalls, stopped, ledger: ledgerStatus };
}
