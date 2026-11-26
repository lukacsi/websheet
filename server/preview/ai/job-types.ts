import { previewAiProposalSetSchema } from '../../../src/types/preview-ai';
import type {
  PreviewAiAcceptedDelta,
  PreviewAiDroppedProposal,
  PreviewAiJob,
  PreviewAiProposalSet,
  PreviewAiUsage,
} from '../../../src/types/preview-ai';
import type { PreparedProviderRequest } from './provider-payload';
import type { SavedSource } from './source';

export type JobState = PreviewAiJob['state'];

/** Calls per chunk at most: the first plus follow-ups while each comes back full. */
export const MAX_CHUNK_ROUNDS = 4;

/** Round 0 keeps the plain source cache key; follow-up rounds cache separately. */
export function roundCacheKey(cacheKey: string, round: number): string {
  return round > 0 ? `${cacheKey}#round${round}` : cacheKey;
}

/**
 * A full answer may have been cut off by the card cap. Ask again only while
 * the call still added something (a full list of repeats means it is done)
 * and rounds remain.
 */
export function moreAfter(round: number, atCap: boolean, proposals: PreviewAiProposalSet): boolean {
  return atCap && proposals.newEntities.length > 0 && round + 1 < MAX_CHUNK_ROUNDS;
}

export interface CachedProposal {
  proposals: PreviewAiProposalSet;
  dropped?: PreviewAiDroppedProposal[];
  usage: PreviewAiUsage;
  /** The provider returned a full card list. */
  atCap?: boolean;
}

export interface InternalJob {
  id: string;
  characterId: string;
  entryId: string | null;
  chunkId: string;
  expectedFingerprint: string;
  cacheKey: string;
  source: SavedSource;
  prepared?: PreparedProviderRequest;
  state: JobState;
  createdAt: string;
  updatedAt: string;
  cacheHit: boolean;
  accepted: boolean;
  proposals?: PreviewAiProposalSet;
  dropped?: PreviewAiDroppedProposal[];
  /** 0 for the first call on this chunk; follow-ups (same chunk, same source) count up. */
  round?: number;
  /** Set on review: the call came back full, proposed something new, and rounds remain. */
  moreAvailable?: boolean;
  /** Names/aliases proposed by this entry's other chunks, and this chunk's earlier rounds, when this job was submitted. */
  alreadyProposed?: Array<{ name: string; aliases: string[]; type: PreviewAiProposalSet['newEntities'][number]['type'] }>;
  /** Entries this chunk's earlier rounds already suggested an update for. */
  alreadyUpdated?: string[];
  usage?: PreviewAiUsage;
  error?: { code: string; message: string };
  acceptedDelta?: PreviewAiAcceptedDelta;
  reservationId?: string;
  controller?: AbortController;
}

export function isCachedProposal(value: unknown): value is CachedProposal {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return previewAiProposalSetSchema.safeParse(record.proposals).success;
}
