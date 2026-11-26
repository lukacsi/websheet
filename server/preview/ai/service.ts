/**
 * Asynchronous AI proposal service facade.
 *
 * Wires job storage, submission admission, one-at-a-time execution, acceptance
 * deltas, and durable accounting. No path writes a character snapshot.
 */

import { randomUUID } from 'node:crypto';
import { PreviewHttpError } from '../security';
import type {
  PreviewAiAcceptResponse,
  PreviewAiConsentResponse,
  PreviewAiExtractRequest,
  PreviewAiJob,
  PreviewAiStatus,
  PreviewAiSubmitResponse,
} from '../../../src/types/preview-ai';
import {
  MONTHLY_CAP_MICROS,
  PROMPT_VERSION,
  PROVIDER_TIMEOUT_MS,
  RESERVATION_MICROS,
  SCHEMA_VERSION,
  ledgerPolicyDigest,
  type BudgetOverrides,
} from './config';
import { buildAcceptedDelta } from './accept';
import { JobExecution } from './job-execution';
import { JobStore } from './job-store';
import { JobSubmitter } from './service-submit';
import { buildStatus } from './service-status';
import { BudgetLedger } from './ledger';
import { fetchProviderTransport, type ProviderTransport } from './provider';
import type { CharacterLoader } from './source';

export interface PreviewAiServiceOptions {
  key: string | null;
  dataDir: string;
  loadCharacter: CharacterLoader;
  isAuthorizedCharacter?: (characterId: string) => boolean;
  transport?: ProviderTransport;
  now?: () => Date;
  uuid?: () => string;
  timeoutMs?: number;
  maxPending?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  cacheCapacity?: number;
  maxJobs?: number;
  budget?: BudgetOverrides;
  versions?: { promptVersion?: string; schemaVersion?: string };
}

export interface PreviewAiService {
  isConfigured(): boolean;
  status(characterId?: string | null): Promise<PreviewAiStatus>;
  setConsent(characterId: string, enabled: boolean): Promise<PreviewAiConsentResponse>;
  submit(input: PreviewAiExtractRequest): Promise<{
    statusCode: 200 | 202;
    body: PreviewAiSubmitResponse;
  }>;
  getJob(characterId: string, jobId: string): Promise<PreviewAiJob>;
  listJobs(characterId: string): Promise<PreviewAiJob[]>;
  cancel(characterId: string, jobId: string): Promise<PreviewAiJob>;
  dismiss(characterId: string, jobId: string): Promise<PreviewAiJob>;
  accept(
    characterId: string,
    jobId: string,
    expectedFingerprint?: string,
  ): Promise<PreviewAiAcceptResponse>;
  stop(): void;
}

const DEFAULT_TIMEOUT_MS = PROVIDER_TIMEOUT_MS;
/** A 40,000-char log is ~8 serial chunks; leave room for a second entry. */
const DEFAULT_MAX_PENDING = 24;
const DEFAULT_RATE_MAX = 30;
const DEFAULT_RATE_WINDOW_MS = 60_000;
const DEFAULT_CACHE_CAPACITY = 50;
const DEFAULT_MAX_JOBS = 200;

export class PreviewAiServiceImpl implements PreviewAiService {
  private readonly key: string | null;
  private readonly isAuthorizedCharacter: (characterId: string) => boolean;
  private readonly uuid: () => string;
  private readonly ledger: BudgetLedger;
  private readonly store: JobStore;
  private readonly execution: JobExecution;
  private readonly submitter: JobSubmitter;
  private pumping = false;

  constructor(options: PreviewAiServiceOptions) {
    this.key = options.key;
    this.isAuthorizedCharacter = options.isAuthorizedCharacter ?? (() => true);
    this.uuid = options.uuid ?? randomUUID;
    const now = options.now ?? (() => new Date());
    const versions = {
      promptVersion: options.versions?.promptVersion ?? PROMPT_VERSION,
      schemaVersion: options.versions?.schemaVersion ?? SCHEMA_VERSION,
    };
    this.store = new JobStore({
      now,
      uuid: this.uuid,
      maxJobs: options.maxJobs ?? DEFAULT_MAX_JOBS,
      maxPending: options.maxPending ?? DEFAULT_MAX_PENDING,
      rateLimitMax: options.rateLimitMax ?? DEFAULT_RATE_MAX,
      rateLimitWindowMs: options.rateLimitWindowMs ?? DEFAULT_RATE_WINDOW_MS,
      cacheCapacity: options.cacheCapacity ?? DEFAULT_CACHE_CAPACITY,
    });
    this.ledger = new BudgetLedger({
      dir: options.dataDir,
      now,
      ...options.budget,
    });
    this.execution = new JobExecution({
      key: options.key ?? '',
      transport: options.transport ?? fetchProviderTransport,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ledger: this.ledger,
      store: this.store,
      loadCharacter: options.loadCharacter,
      versions,
    });
    this.submitter = new JobSubmitter({
      key: options.key,
      store: this.store,
      ledger: this.ledger,
      loadCharacter: options.loadCharacter,
      versions,
      onQueued: () => this.schedulePump(),
    });
  }

  isConfigured(): boolean {
    return this.key !== null;
  }

  private assertConfigured(): void {
    if (!this.isConfigured()) {
      throw new PreviewHttpError(503, 'ai_not_configured', 'AI extraction is not configured');
    }
  }

  private assertAuthorized(characterId: string): void {
    if (!this.isAuthorizedCharacter(characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
  }

  async status(characterId?: string | null): Promise<PreviewAiStatus> {
    if (characterId) this.assertAuthorized(characterId);
    return buildStatus({
      key: this.key,
      ledger: this.ledger,
      store: this.store,
      characterId,
    });
  }

  async setConsent(characterId: string, enabled: boolean): Promise<PreviewAiConsentResponse> {
    this.assertConfigured();
    this.assertAuthorized(characterId);
    if (enabled) {
      this.store.consent.add(characterId);
    } else {
      this.store.consent.delete(characterId);
      this.store.cache.deleteScope({ characterId });
      for (const job of this.store.jobs.values()) {
        if (job.characterId !== characterId) continue;
        if (job.state === 'queued' || job.state === 'running') {
          this.store.removeFromQueue(job.id);
          this.store.touch(job, { state: 'cancelled' });
          this.store.clearResult(job);
          job.controller?.abort();
        } else if (job.state === 'review') {
          this.store.markStale(job);
        }
      }
    }
    return {
      characterId,
      enabled,
      status: await this.status(characterId),
    };
  }

  async submit(input: PreviewAiExtractRequest): Promise<{
    statusCode: 200 | 202;
    body: PreviewAiSubmitResponse;
  }> {
    this.assertConfigured();
    this.assertAuthorized(input.characterId);
    return this.submitter.submit(input);
  }

  private schedulePump(): void {
    if (this.pumping || this.store.stopped) return;
    queueMicrotask(() => {
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.store.stopped) return;
    this.pumping = true;
    try {
      while (!this.store.stopped && this.store.activeJobId === null) {
        const id = this.store.queue.shift();
        if (!id) break;
        const job = this.store.jobs.get(id);
        if (!job || job.state !== 'queued') continue;
        this.store.activeJobId = job.id;
        this.store.touch(job, { state: 'running' });
        try {
          await this.execution.run(job);
        } finally {
          this.store.activeJobId = null;
        }
      }
    } finally {
      this.pumping = false;
      if (
        !this.store.stopped &&
        this.store.activeJobId === null &&
        this.store.queue.length > 0
      ) {
        this.schedulePump();
      }
    }
  }

  async getJob(characterId: string, jobId: string): Promise<PreviewAiJob> {
    this.assertAuthorized(characterId);
    const job = this.store.jobFor(characterId, jobId);
    if (job.state === 'queued' || job.state === 'running' || job.state === 'review') {
      const current = await this.execution.revalidate(job);
      if (!current) {
        if (job.state === 'running') job.controller?.abort();
        this.store.markStale(job);
      } else if (!job.accepted) {
        job.source = current;
      }
    }
    return this.store.publicJob(job);
  }

  async listJobs(characterId: string): Promise<PreviewAiJob[]> {
    this.assertAuthorized(characterId);
    return this.store.listFor(characterId).map((job) => this.store.publicJob(job));
  }

  async cancel(characterId: string, jobId: string): Promise<PreviewAiJob> {
    this.assertAuthorized(characterId);
    const job = this.store.jobFor(characterId, jobId);
    if (job.state === 'cancelled') return this.store.publicJob(job);
    this.store.removeFromQueue(job.id);
    this.store.clearResult(job);
    this.store.touch(job, { state: 'cancelled', accepted: false });
    job.controller?.abort();
    return this.store.publicJob(job);
  }

  async dismiss(characterId: string, jobId: string): Promise<PreviewAiJob> {
    this.assertAuthorized(characterId);
    const job = this.store.jobFor(characterId, jobId);
    if (job.state === 'queued' || job.state === 'running') {
      throw new PreviewHttpError(
        409,
        'ai_job_not_dismissable',
        'Cancel an active AI job before dismissing it',
      );
    }
    this.store.clearResult(job);
    this.store.touch(job, { state: 'dismissed', accepted: false });
    return this.store.publicJob(job);
  }

  async accept(
    characterId: string,
    jobId: string,
    expectedFingerprint?: string,
  ): Promise<PreviewAiAcceptResponse> {
    this.assertAuthorized(characterId);
    const job = this.store.jobFor(characterId, jobId);
    if (job.state !== 'review') {
      throw new PreviewHttpError(409, 'ai_job_not_reviewable', 'AI job is not awaiting review');
    }
    if (expectedFingerprint && expectedFingerprint !== job.expectedFingerprint) {
      throw new PreviewHttpError(409, 'ai_source_stale', 'Saved note source is no longer current');
    }
    const current = await this.execution.revalidate(job);
    if (!current) {
      this.store.markStale(job);
      throw new PreviewHttpError(409, 'ai_source_stale', 'Saved note source is no longer current');
    }
    job.source = current;
    if (job.accepted && job.acceptedDelta) {
      return {
        job: this.store.publicJob(job),
        delta: structuredClone(job.acceptedDelta),
      };
    }
    if (!job.proposals) {
      throw new PreviewHttpError(409, 'ai_job_not_reviewable', 'AI job has no proposals to accept');
    }
    const delta = buildAcceptedDelta(job, job.proposals, this.uuid, this.store.iso());
    job.accepted = true;
    job.acceptedDelta = delta;
    job.updatedAt = this.store.iso();
    return { job: this.store.publicJob(job), delta: structuredClone(delta) };
  }

  stop(): void {
    this.store.stopAll();
  }
}

export function createPreviewAiService(options: PreviewAiServiceOptions): PreviewAiService {
  return new PreviewAiServiceImpl(options);
}

// Referenced for the configured budget default in docs/tests.
export const PREVIEW_AI_DEFAULT_CAP_MICROS = MONTHLY_CAP_MICROS;
export const PREVIEW_AI_DEFAULT_RESERVATION_MICROS = RESERVATION_MICROS;
export const PREVIEW_AI_POLICY_DIGEST = ledgerPolicyDigest();
