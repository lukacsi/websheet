/**
 * Accepted proposal delta: mint real note-entry IDs and resolve local temporary
 * references. This function never writes PocketBase or a character snapshot.
 */

import { PreviewHttpError } from '../security';
import type {
  PreviewAiAcceptedDelta,
  PreviewAiProposalSet,
} from '../../../src/types/preview-ai';
import type { NoteEntry } from '../../../src/types/character';
import type { InternalJob } from './job-types';

export function buildAcceptedDelta(
  job: InternalJob,
  proposals: PreviewAiProposalSet,
  uuid: () => string,
  nowIso: string,
): PreviewAiAcceptedDelta {
  const existingIds = new Set(job.source.existingEntities.map((entity) => entity.id));
  const tempIdMap = new Map<string, string>();
  const newEntries: NoteEntry[] = [];
  for (const entity of proposals.newEntities) {
    let id = uuid();
    let attempts = 0;
    while (existingIds.has(id) && attempts < 5) {
      id = uuid();
      attempts += 1;
    }
    if (existingIds.has(id)) {
      throw new PreviewHttpError(500, 'internal_error', 'Could not allocate a unique note-entry id');
    }
    existingIds.add(id);
    tempIdMap.set(entity.tempId, id);
    newEntries.push({
      id,
      type: entity.type,
      name: entity.name,
      ...(entity.aliases.length > 0 ? { aliases: [...entity.aliases] } : {}),
      detail: entity.detail,
      ...(entity.tags.length > 0 ? { tags: [...entity.tags] } : {}),
      links: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
  const resolve = (ref: PreviewAiProposalSet['relations'][number]['from']): string => {
    switch (ref.ref) {
      case 'source':
        if (job.entryId === null) {
          throw new PreviewHttpError(
            409,
            'ai_source_stale',
            'A scratchpad source cannot anchor an accepted semantic relation',
          );
        }
        return job.entryId;
      case 'existing':
        if (!existingIds.has(ref.id)) {
          throw new PreviewHttpError(
            409,
            'ai_source_stale',
            'Accepted proposal references an entity that no longer exists',
          );
        }
        return ref.id;
      case 'new': {
        const id = tempIdMap.get(ref.tempId);
        if (!id) {
          throw new PreviewHttpError(409, 'ai_source_stale', 'Accepted proposal reference is missing');
        }
        return id;
      }
    }
  };
  const links = proposals.relations.map((relation) => ({
    sourceId: resolve(relation.from),
    targetId: resolve(relation.to),
    kind: relation.kind,
  }));
  const updates = (proposals.updates ?? []).map((update) => {
    if (!existingIds.has(update.entryId) || update.entryId === job.entryId) {
      throw new PreviewHttpError(409, 'ai_source_stale', 'An updated entry no longer exists');
    }
    return { entryId: update.entryId, fact: update.fact, quote: update.evidence[0]?.quote ?? '' };
  });
  return {
    acceptedJobId: job.id,
    characterId: job.characterId,
    source: {
      entryId: job.entryId,
      chunkId: job.chunkId,
      fingerprint: job.source.sourceFingerprint,
    },
    newEntries,
    links,
    ...(updates.length ? { updates } : {}),
    tempIdMap: Object.fromEntries(tempIdMap),
  };
}
