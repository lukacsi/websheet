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

export interface CachedProposal {
  proposals: PreviewAiProposalSet;
  dropped?: PreviewAiDroppedProposal[];
  usage: PreviewAiUsage;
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
  /** Names/aliases proposed by this entry's earlier chunks when this job was submitted. */
  alreadyProposed?: Array<{ name: string; aliases: string[]; type: PreviewAiProposalSet['newEntities'][number]['type'] }>;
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
