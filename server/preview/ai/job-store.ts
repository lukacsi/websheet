/**
 * In-memory job storage, consent, scoped cache, bounded queue, submission rate
 * and public snapshots. The ledger is the only durable AI state.
 */

import { PreviewHttpError } from '../security';
import { AnalysisCache } from '../../../src/utils/notes-analysis/cache';
import type { PreviewAiDroppedProposal, PreviewAiJob, PreviewAiProposalSet, PreviewAiUsage } from '../../../src/types/preview-ai';
import { isCachedProposal, type CachedProposal, type InternalJob } from './job-types';
import type { SavedSource } from './source';

export interface JobStoreOptions {
  now: () => Date;
  uuid: () => string;
  maxJobs: number;
  maxPending: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  cacheCapacity: number;
}

export class JobStore {
  readonly jobs = new Map<string, InternalJob>();
  readonly queue: string[] = [];
  readonly consent = new Set<string>();
  readonly cache: AnalysisCache<CachedProposal>;
  activeJobId: string | null = null;
  stopped = false;
  private readonly now: () => Date;
  private readonly uuid: () => string;
  private readonly maxJobs: number;
  private readonly maxPending: number;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly submissionTimes: number[] = [];

  constructor(options: JobStoreOptions) {
    this.now = options.now;
    this.uuid = options.uuid;
    this.maxJobs = options.maxJobs;
    this.maxPending = options.maxPending;
    this.rateLimitMax = options.rateLimitMax;
    this.rateLimitWindowMs = options.rateLimitWindowMs;
    this.cache = new AnalysisCache<CachedProposal>({
      capacity: options.cacheCapacity,
      validate: isCachedProposal,
    });
  }

  iso(): string {
    return this.now().toISOString();
  }

  newJobId(): string {
    return `job_${this.uuid()}`;
  }

  touch(job: InternalJob, patch: Partial<InternalJob>): void {
    Object.assign(job, patch);
    job.updatedAt = this.iso();
  }

  stopPublishing(job: InternalJob): boolean {
    return job.state === 'cancelled' || job.state === 'stale' || this.stopped;
  }

  failedJob(job: InternalJob): boolean {
    return job.state === 'failed';
  }

  clearResult(job: InternalJob): void {
    job.proposals = undefined;
    job.dropped = undefined;
    job.usage = undefined;
    job.prepared = undefined;
  }

  fail(job: InternalJob, code: string, message: string): void {
    if (
      job.state === 'cancelled' ||
      job.state === 'stale' ||
      job.state === 'dismissed' ||
      job.state === 'budget_blocked'
    ) {
      return;
    }
    this.clearResult(job);
    this.touch(job, { state: 'failed', error: { code, message }, accepted: false });
  }

  markStale(job: InternalJob): void {
    if (job.state === 'cancelled') return;
    this.clearResult(job);
    this.touch(job, {
      state: 'stale',
      error: {
        code: 'ai_source_stale',
        message: 'Saved source changed or consent was withdrawn; proposals were not published',
      },
      accepted: false,
    });
  }

  publicJob(job: InternalJob): PreviewAiJob {
    const queueIndex = this.queue.indexOf(job.id);
    return {
      id: job.id,
      characterId: job.characterId,
      entryId: job.entryId,
      chunkId: job.chunkId,
      state: job.state,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      cacheHit: job.cacheHit,
      accepted: job.accepted,
      ...(job.state === 'queued' && queueIndex >= 0 ? { queuePosition: queueIndex } : {}),
      ...(job.error ? { error: { ...job.error } } : {}),
      ...(job.usage ? { usage: { ...job.usage } } : {}),
      ...(job.proposals && (job.state === 'review' || job.accepted)
        ? { proposals: structuredClone(job.proposals) }
        : {}),
      ...(job.dropped?.length && (job.state === 'review' || job.accepted)
        ? { dropped: job.dropped.map((item) => ({ ...item })) }
        : {}),
      ...(job.round ? { round: job.round } : {}),
      ...(job.moreAvailable && job.state === 'review' ? { moreAvailable: true } : {}),
    };
  }

  jobFor(characterId: string, jobId: string): InternalJob {
    const job = this.jobs.get(jobId);
    if (!job || job.characterId !== characterId) {
      throw new PreviewHttpError(404, 'ai_job_not_found', 'AI job was not found for this character');
    }
    return job;
  }

  private trimJobs(): void {
    if (this.jobs.size <= this.maxJobs) return;
    for (const [id, job] of this.jobs) {
      if (this.jobs.size <= this.maxJobs) break;
      if (id === this.activeJobId || this.queue.includes(id)) continue;
      if (job.state === 'queued' || job.state === 'running') continue;
      this.jobs.delete(id);
    }
  }

  addJob(job: InternalJob): void {
    this.jobs.set(job.id, job);
    this.trimJobs();
  }

  reviewJob(
    id: string,
    source: SavedSource,
    proposals: PreviewAiProposalSet,
    usage: PreviewAiUsage,
    cacheHit: boolean,
    dropped?: PreviewAiDroppedProposal[],
    continuation?: { round: number; moreAvailable: boolean },
  ): InternalJob {
    const timestamp = this.iso();
    return {
      id,
      characterId: source.characterId,
      entryId: source.entryId,
      chunkId: source.chunk.id,
      expectedFingerprint: source.sourceFingerprint,
      cacheKey: source.cacheKey,
      source,
      state: 'review',
      createdAt: timestamp,
      updatedAt: timestamp,
      cacheHit,
      accepted: false,
      proposals,
      ...(dropped?.length ? { dropped } : {}),
      ...(continuation?.round ? { round: continuation.round } : {}),
      ...(continuation?.moreAvailable ? { moreAvailable: true } : {}),
      usage,
    };
  }

  queueFull(): boolean {
    return this.queue.length >= this.maxPending;
  }

  takeRateSlot(): void {
    const nowMs = this.now().getTime();
    while (
      this.submissionTimes.length > 0 &&
      this.submissionTimes[0] <= nowMs - this.rateLimitWindowMs
    ) {
      this.submissionTimes.shift();
    }
    if (this.submissionTimes.length >= this.rateLimitMax) {
      throw new PreviewHttpError(429, 'ai_rate_limited', 'AI submission rate is temporarily limited');
    }
    this.submissionTimes.push(nowMs);
  }

  findDuplicate(characterId: string, cacheKey: string, round = 0): InternalJob | undefined {
    for (const job of this.jobs.values()) {
      if (
        job.characterId === characterId &&
        job.cacheKey === cacheKey &&
        (job.round ?? 0) === round &&
        (job.state === 'queued' || job.state === 'running' || job.state === 'review')
      ) {
        return job;
      }
    }
    return undefined;
  }

  removeFromQueue(jobId: string): void {
    const index = this.queue.indexOf(jobId);
    if (index >= 0) this.queue.splice(index, 1);
  }

  listFor(characterId: string): InternalJob[] {
    return [...this.jobs.values()]
      .filter((job) => job.characterId === characterId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  stopAll(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const job of this.jobs.values()) {
      if (job.state === 'queued' || job.state === 'running') {
        this.touch(job, { state: 'cancelled' });
        this.clearResult(job);
        job.controller?.abort();
      }
    }
    this.queue.length = 0;
  }
}
