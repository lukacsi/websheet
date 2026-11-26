import type { PreviewAiAcceptedDelta, PreviewAiJob } from '../types/preview-ai';
import { normalizeEntityTerm } from './notes-analysis/entities';

/** A delta under review: one job's, or several merged into one session review (`parts`). */
export interface ReviewDelta extends PreviewAiAcceptedDelta {
  /** Every merged job and the saved source it was accepted against; absent for a single job. */
  parts?: Array<{ jobId: string; source: PreviewAiAcceptedDelta['source'] }>;
}

/** The sources a review was accepted against: each must still be current when applying. */
export function reviewSources(delta: ReviewDelta): PreviewAiAcceptedDelta['source'][] {
  return delta.parts?.map((part) => part.source) ?? [delta.source];
}

/**
 * Per part (chunk and round) of this note, its newest job, plus any job still
 * queued or running (it can be cancelled and may be billed). Re-analyzing a
 * note creates a fresh (cached) job for every part, so older finished copies
 * of the same part are left out.
 */
export function newestPerPart(jobs: readonly PreviewAiJob[], entryId: string | null): PreviewAiJob[] {
  const newest = new Map<string, PreviewAiJob>();
  for (const job of jobs) {
    if (job.entryId !== entryId) continue;
    const key = `${job.chunkId}#${job.round ?? 0}`;
    const seen = newest.get(key);
    if (!seen || job.createdAt > seen.createdAt) newest.set(key, job);
  }
  const kept = new Set(newest.values());
  return jobs.filter((job) => job.entryId === entryId && (kept.has(job) || job.state === 'queued' || job.state === 'running'));
}

/** The jobs a session review covers: each current part's newest job, if it awaits review, in note order. */
export function sessionReviewJobs(jobs: readonly PreviewAiJob[], entryId: string | null, chunkOrder: readonly string[]): PreviewAiJob[] {
  return newestPerPart(jobs, entryId)
    .filter((job) => job.state === 'review' && chunkOrder.includes(job.chunkId))
    .sort((a, b) => chunkOrder.indexOf(a.chunkId) - chunkOrder.indexOf(b.chunkId) || (a.round ?? 0) - (b.round ?? 0));
}

/**
 * Merge accepted deltas (in note order) into one review. A card whose name or
 * alias an earlier part already proposed is folded into that card, and links
 * that pointed at it follow; repeated links and facts appear once.
 */
export function combineDeltas(parts: ReadonlyArray<{ jobId: string; delta: PreviewAiAcceptedDelta }>): ReviewDelta {
  if (!parts.length) throw new Error('Nothing to review.');
  const first = parts[0].delta;
  const surfaces = new Map<string, string>();
  const folded = new Map<string, string>();
  const newEntries: PreviewAiAcceptedDelta['newEntries'] = [];
  const links: PreviewAiAcceptedDelta['links'] = [];
  const updates: NonNullable<PreviewAiAcceptedDelta['updates']> = [];
  const tempIdMap: Record<string, string> = {};
  const squash = (text: string) => text.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
  for (const { delta } of parts) {
    if (delta.characterId !== first.characterId || delta.source.entryId !== first.source.entryId) throw new Error('Suggestions from different notes cannot be reviewed together.');
    for (const entry of delta.newEntries) {
      const keys = [entry.name, ...(entry.aliases ?? [])].map(normalizeEntityTerm).filter(Boolean);
      const existing = keys.map((key) => surfaces.get(key)).find(Boolean);
      if (existing) {
        // Its other names still point at the kept card, so a later part using them folds too.
        folded.set(entry.id, existing);
        for (const key of keys) if (!surfaces.has(key)) surfaces.set(key, existing);
        continue;
      }
      newEntries.push(entry);
      for (const key of keys) if (!surfaces.has(key)) surfaces.set(key, entry.id);
    }
    for (const [temp, id] of Object.entries(delta.tempIdMap)) tempIdMap[`${delta.acceptedJobId}:${temp}`] = folded.get(id) ?? id;
    for (const link of delta.links) {
      const sourceId = folded.get(link.sourceId) ?? link.sourceId;
      const targetId = folded.get(link.targetId) ?? link.targetId;
      if (sourceId !== targetId && !links.some((old) => old.sourceId === sourceId && old.targetId === targetId && old.kind === link.kind)) links.push({ sourceId, targetId, kind: link.kind });
    }
    for (const update of delta.updates ?? []) {
      if (!updates.some((old) => old.entryId === update.entryId && squash(old.fact) === squash(update.fact))) updates.push(update);
    }
  }
  return {
    acceptedJobId: parts.map((part) => part.jobId).join('+'),
    characterId: first.characterId,
    source: first.source,
    newEntries,
    links,
    ...(updates.length ? { updates } : {}),
    tempIdMap,
    parts: parts.map((part) => ({ jobId: part.jobId, source: part.delta.source })),
  };
}
