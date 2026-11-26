/**
 * One job execution: revalidate saved source, reserve durably, perform exactly
 * one provider attempt, reconcile trusted usage, validate proposals, and publish
 * only when the source is still current. No character snapshot write exists.
 */

import { PreviewHttpError } from '../security';
import type { PreviewAiProposalSet } from '../../../src/types/preview-ai';
import { requestWorstCaseMicros } from './config';
import { providerErrorMessage } from './errors';
import { type BudgetLedger, LedgerError } from './ledger';
import { moreAfter, roundCacheKey, type InternalJob } from './job-types';
import type { JobStore } from './job-store';
import {
  APP_PROVIDER_PROFILE,
  callProvider,
  prepareProviderRequest,
  ProviderAdmissionError,
  ProviderCallError,
  type PreparedProviderRequest,
  type ProviderTransport,
  type ProviderUsage,
} from './provider';
import {
  loadSavedSource,
  SourceError,
  type CharacterLoader,
  type SavedSource,
  type SavedSourceVersions,
} from './source';
import { ProposalValidationError } from './validation';
import { filterProposalSet, type DroppedProposal } from './proposal-filter';

export interface JobExecutionOptions {
  key: string;
  transport: ProviderTransport;
  timeoutMs: number;
  ledger: BudgetLedger;
  store: JobStore;
  loadCharacter: CharacterLoader;
  versions: SavedSourceVersions;
}

export class JobExecution {
  private readonly options: JobExecutionOptions;

  constructor(options: JobExecutionOptions) {
    this.options = options;
  }

  async revalidate(job: InternalJob): Promise<SavedSource | null> {
    const { store, loadCharacter, versions } = this.options;
    if (!store.consent.has(job.characterId)) return null;
    try {
      const source = await loadSavedSource(loadCharacter, {
        characterId: job.characterId,
        entryId: job.entryId,
        chunkId: job.chunkId,
        expectedFingerprint: job.expectedFingerprint,
        versions,
      });
      return source.cacheKey === job.cacheKey ? source : null;
    } catch (error) {
      if (error instanceof SourceError) return null;
      throw error;
    }
  }

  /**
   * A dispatched call returned no usage (timeout, dropped connection). The
   * provider can still bill it, but never more than this request's provable
   * bound, so settle at that bound instead of holding the shared reservation.
   */
  private async settleUnknown(job: InternalJob, bodyBytes: number): Promise<void> {
    if (!job.reservationId) return;
    try {
      const bound = requestWorstCaseMicros(bodyBytes);
      // Settling above the reservation would read as a provider overrun.
      if (bound > this.options.ledger.status().reservationMicros) return;
      await this.options.ledger.settle(job.reservationId, bound, false);
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      // Fail closed: the reservation stays outstanding.
    }
  }

  private async settleUsage(job: InternalJob, usage: ProviderUsage): Promise<boolean> {
    const { ledger, store } = this.options;
    if (!job.reservationId) return false;
    try {
      const settled = await ledger.settle(
        job.reservationId,
        usage.reconciled ? usage.costMicros : null,
        usage.reportedOverrun,
      );
      job.usage = {
        ...usage,
        reportedOverrun: usage.reportedOverrun || settled.reportedOverrun,
        cached: false,
      };
      return job.usage.reportedOverrun;
    } catch (error) {
      if (error instanceof LedgerError) {
        store.fail(
          job,
          'accounting_error',
          'Provider response could not be reconciled; the reservation is retained',
        );
        return true;
      }
      throw error;
    }
  }

  async run(job: InternalJob): Promise<void> {
    const { ledger, store } = this.options;
    try {
      const current = await this.revalidate(job);
      if (!current) {
        store.markStale(job);
        return;
      }
      if (job.state !== 'running') return;
      job.source = current;

      // Aggregate admission runs before the reservation. Submission normally
      // supplies the already-admitted body; the fallback covers jobs created
      // without it. The exact serialized string is dispatched after
      // revalidation and is never rebuilt once admitted.
      let prepared: PreparedProviderRequest;
      try {
        prepared = job.prepared ?? prepareProviderRequest({ ...current, alreadyProposed: job.alreadyProposed });
        job.prepared = undefined;
      } catch (error) {
        job.prepared = undefined;
        if (error instanceof ProviderAdmissionError) {
          store.fail(job, 'ai_source_too_large', error.message);
          return;
        }
        throw error;
      }

      try {
        const reservation = await ledger.reserve(job.id);
        job.reservationId = reservation.reservationId;
      } catch (error) {
        if (job.state !== 'running') return;
        if (error instanceof LedgerError) {
          if (error.code === 'budget_exhausted' || error.code === 'provider_overrun_blocked') {
            store.touch(job, {
              state: 'budget_blocked',
              error: {
                code:
                  error.code === 'budget_exhausted'
                    ? 'ai_budget_exhausted'
                    : 'ai_provider_overrun_blocked',
                message: error.message,
              },
            });
          } else {
            store.fail(
              job,
              'accounting_error',
              'AI accounting is unavailable; nothing was dispatched',
            );
          }
          return;
        }
        throw error;
      }

      // A source/consent change or cancellation may land while reserving.
      // Re-check before the only outbound attempt; a stale reservation is
      // retained conservatively.
      const stillCurrent = await this.revalidate(job);
      if (!stillCurrent || job.state !== 'running') {
        store.markStale(job);
        return;
      }
      job.source = stillCurrent;

      const controller = new AbortController();
      job.controller = controller;
      let timer: NodeJS.Timeout | undefined;
      let result: Awaited<ReturnType<typeof callProvider>> | null = null;
      let callError: unknown = null;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new ProviderCallError('provider_timeout', 'Provider request timed out'));
        }, this.options.timeoutMs);
      });
      try {
        result = await Promise.race([
          callProvider({
            key: this.options.key,
            request: prepared,
            transport: this.options.transport,
            signal: controller.signal,
            profile: APP_PROVIDER_PROFILE,
          }),
          timeout,
        ]);
      } catch (error) {
        callError = error;
      } finally {
        if (timer) clearTimeout(timer);
        job.controller = undefined;
      }

      const cancelled = store.stopPublishing(job);
      const usage =
        result?.usage ??
        (callError instanceof ProviderCallError ? callError.usage : undefined);
      let overrun = false;
      if (usage) overrun = await this.settleUsage(job, usage);
      else await this.settleUnknown(job, prepared.bytes);
      if (store.failedJob(job)) return;
      if (cancelled) {
        store.clearResult(job);
        return;
      }
      if (overrun) {
        store.fail(
          job,
          'provider_overrun',
          'Provider-reported usage exceeded the configured reservation; AI is blocked',
        );
        return;
      }
      if (callError) {
        const code =
          callError instanceof ProviderCallError ? callError.code : 'provider_unreachable';
        store.fail(job, code, providerErrorMessage(code));
        return;
      }
      if (!result) {
        store.fail(job, 'provider_unreachable', providerErrorMessage('provider_unreachable'));
        return;
      }

      let proposals: PreviewAiProposalSet;
      let dropped: DroppedProposal[];
      let atCap: boolean;
      try {
        ({ proposals, dropped, atCap } = filterProposalSet(result.rawContent, {
          chunkId: job.chunkId,
          chunkText: job.source.chunk.text,
          sourceEntryId: job.entryId,
          existingEntities: job.source.existingEntities,
          alreadyProposed: job.alreadyProposed,
          alreadyUpdated: job.alreadyUpdated,
          knownDetails: job.source.knownDetails,
        }));
      } catch (error) {
        if (error instanceof ProposalValidationError) {
          store.fail(job, error.code, error.message);
          return;
        }
        store.fail(job, 'invalid_proposal_schema', 'Provider proposals could not be validated');
        return;
      }

      const after = await this.revalidate(job);
      if (!after) {
        store.markStale(job);
        return;
      }
      job.source = after;
      job.proposals = proposals;
      job.dropped = dropped.length ? dropped : undefined;
      job.moreAvailable = moreAfter(job.round ?? 0, atCap, proposals) || undefined;
      job.state = 'review';
      job.error = undefined;
      job.updatedAt = store.iso();
      if (job.usage) {
        store.cache.set(
          roundCacheKey(job.cacheKey, job.round ?? 0),
          { proposals, ...(dropped.length ? { dropped } : {}), usage: job.usage, ...(atCap ? { atCap } : {}) },
          { characterId: job.characterId, entryId: job.entryId },
        );
      }
    } catch (error) {
      if (error instanceof PreviewHttpError) {
        store.fail(job, error.code, error.message);
        return;
      }
      store.fail(job, 'internal_error', 'AI job failed safely');
    }
  }
}
