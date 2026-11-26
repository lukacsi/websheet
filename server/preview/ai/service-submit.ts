/**
 * Extraction submission: consent/ledger/source checks, scoped cache and dedup,
 * bounded queue/rate admission, and queued-job creation. It never dispatches
 * directly; the service pump owns the single active provider attempt.
 */

import { PreviewHttpError } from '../security';
import type {
  PreviewAiExtractRequest,
  PreviewAiSubmitResponse,
} from '../../../src/types/preview-ai';
import { ledgerHttpError, sourceHttpError } from './errors';
import type { JobStore } from './job-store';
import { moreAfter, roundCacheKey } from './job-types';
import { type BudgetLedger, LedgerError, type LedgerStatus } from './ledger';
import { prepareProviderRequest, ProviderAdmissionError } from './provider';
import { loadSavedSource, SourceError, type CharacterLoader, type SavedSource } from './source';
import { normalizeEntityTerm } from '../../../src/utils/notes-analysis/entities';
import type { SavedSourceVersions } from './source';

export interface JobSubmitterOptions {
  key: string | null;
  store: JobStore;
  ledger: BudgetLedger;
  loadCharacter: CharacterLoader;
  versions: SavedSourceVersions;
  onQueued: () => void;
}

export class JobSubmitter {
  private readonly options: JobSubmitterOptions;

  constructor(options: JobSubmitterOptions) {
    this.options = options;
  }

  async submit(input: PreviewAiExtractRequest): Promise<{
    statusCode: 200 | 202;
    body: PreviewAiSubmitResponse;
  }> {
    const { key, store, ledger, loadCharacter, versions } = this.options;
    if (!key) {
      throw new PreviewHttpError(503, 'ai_not_configured', 'AI extraction is not configured');
    }
    if (!store.consent.has(input.characterId)) {
      throw new PreviewHttpError(
        409,
        'ai_consent_required',
        'Explicit per-character AI consent is required',
      );
    }

    let ledgerStatus: LedgerStatus;
    try {
      ledgerStatus = ledger.status();
    } catch (error) {
      if (error instanceof LedgerError) throw ledgerHttpError(error);
      throw error;
    }
    if (ledgerStatus.blocked) {
      throw new PreviewHttpError(
        503,
        'ai_provider_overrun_blocked',
        'AI is blocked after provider-reported usage exceeded the configured bound',
      );
    }
    if (ledgerStatus.remainingMicros < ledgerStatus.reservationMicros) {
      throw new PreviewHttpError(503, 'ai_budget_exhausted', 'AI preview monthly budget is exhausted');
    }

    let source: SavedSource;
    try {
      source = await loadSavedSource(loadCharacter, {
        characterId: input.characterId,
        entryId: input.entryId,
        chunkId: input.chunkId,
        expectedFingerprint: input.expectedFingerprint,
        versions,
      });
    } catch (error) {
      if (error instanceof SourceError) throw sourceHttpError(error);
      throw error;
    }

    // Dense text can hold more names than one answer may carry: after a full
    // answer the client asks the same chunk again, continuing that job.
    let round = 0;
    if (input.continueJobId !== undefined) {
      const previous = store.jobs.get(input.continueJobId);
      if (!previous || previous.characterId !== source.characterId || previous.entryId !== source.entryId || previous.chunkId !== source.chunk.id) {
        throw new PreviewHttpError(404, 'ai_job_not_found', 'AI job was not found for this character');
      }
      if (previous.cacheKey !== source.cacheKey || previous.state !== 'review' || !previous.moreAvailable) {
        throw new PreviewHttpError(409, 'ai_no_more_proposals', 'This part of the note has no further suggestions to ask for');
      }
      round = (previous.round ?? 0) + 1;
    }

    // Show the model (and the filter) what was already proposed, so cards are
    // not repeated: this chunk's earlier rounds first, then the entry's other
    // chunks (large logs span several serial calls).
    const reviewed = [...store.jobs.values()].filter((other) => other.characterId === source.characterId && other.entryId === source.entryId && other.state === 'review' && other.proposals);
    const sameChunk = reviewed.filter((other) => other.chunkId === source.chunk.id && other.cacheKey === source.cacheKey && (other.round ?? 0) < round);
    const otherChunks = reviewed.filter((other) => other.chunkId !== source.chunk.id && source.entryChunkIds.includes(other.chunkId));
    const seenNames = new Set<string>();
    const alreadyProposed = [...sameChunk, ...otherChunks]
      .flatMap((other) => other.proposals!.newEntities.map((entity) => ({ name: entity.name, aliases: entity.aliases, type: entity.type })))
      .filter((entity) => {
        const key = normalizeEntityTerm(entity.name);
        if (seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      })
      .slice(0, 200);
    const proposedSurfaces = new Set(alreadyProposed.flatMap((entity) => [entity.name, ...entity.aliases]).map(normalizeEntityTerm));
    const alreadyUpdated = [...new Set(sameChunk.flatMap((other) => (other.proposals!.updates ?? []).map((update) => update.entryId)))];

    const cached = store.cache.get(roundCacheKey(source.cacheKey, round));
    if (cached) {
      const repeated = cached.proposals.newEntities.filter((entity) => [entity.name, ...entity.aliases].some((surface) => proposedSurfaces.has(normalizeEntityTerm(surface))));
      const keptTemp = new Set(cached.proposals.newEntities.filter((entity) => !repeated.includes(entity)).map((entity) => entity.tempId));
      const proposals = {
        newEntities: cached.proposals.newEntities.filter((entity) => keptTemp.has(entity.tempId)),
        relations: cached.proposals.relations.filter((relation) => [relation.from, relation.to].every((ref) => ref.ref !== 'new' || keptTemp.has(ref.tempId))),
        ...(cached.proposals.updates?.some((update) => !alreadyUpdated.includes(update.entryId))
          ? { updates: cached.proposals.updates.filter((update) => !alreadyUpdated.includes(update.entryId)) }
          : {}),
      };
      const job = store.reviewJob(
        store.newJobId(),
        source,
        proposals,
        {
          ...cached.usage,
          costMicros: 0,
          reconciled: true,
          reportedOverrun: false,
          cached: true,
        },
        true,
        [...(cached.dropped ?? []), ...repeated.map((entity) => ({ kind: 'entity' as const, label: entity.name, code: 'already_proposed' }))],
        { round, moreAvailable: moreAfter(round, cached.atCap ?? false, proposals) },
      );
      store.addJob(job);
      return {
        statusCode: 200,
        body: { job: store.publicJob(job), deduplicated: false, cached: true },
      };
    }

    const duplicate = store.findDuplicate(input.characterId, source.cacheKey, round);
    if (duplicate) {
      return {
        statusCode: 200,
        body: {
          job: store.publicJob(duplicate),
          deduplicated: true,
          cached: duplicate.cacheHit,
        },
      };
    }

    let prepared: ReturnType<typeof prepareProviderRequest>;
    try {
      prepared = prepareProviderRequest({ ...source, alreadyProposed });
    } catch (error) {
      if (error instanceof ProviderAdmissionError) {
        throw new PreviewHttpError(413, 'ai_source_too_large', error.message);
      }
      throw error;
    }

    if (store.queueFull()) {
      throw new PreviewHttpError(429, 'ai_queue_full', 'AI pending queue is full');
    }
    store.takeRateSlot();

    const timestamp = store.iso();
    const job = {
      id: store.newJobId(),
      characterId: source.characterId,
      entryId: source.entryId,
      chunkId: source.chunk.id,
      expectedFingerprint: source.sourceFingerprint,
      cacheKey: source.cacheKey,
      source,
      prepared,
      ...(alreadyProposed.length ? { alreadyProposed } : {}),
      ...(alreadyUpdated.length ? { alreadyUpdated } : {}),
      ...(round ? { round } : {}),
      state: 'queued' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
      cacheHit: false,
      accepted: false,
    };
    store.addJob(job);
    store.queue.push(job.id);
    this.options.onQueued();
    return {
      statusCode: 202,
      body: { job: store.publicJob(job), deduplicated: false, cached: false },
    };
  }
}
