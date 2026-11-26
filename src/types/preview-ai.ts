/**
 * Public contract for the isolated preview AI proposal service.
 *
 * Shared by the Node BFF and the notes UI worker. The server only reads saved
 * character notes and never writes a character snapshot; acceptance returns a
 * typed delta for the UI to merge through its ordinary CAS-protected save.
 */

import { z } from 'zod';
import type { NoteEntry, NoteEntryType } from './character';

export const PREVIEW_AI_PROVIDER = 'deepinfra' as const;
/** Legacy Qwen model: frozen into the original ledger header digest, benchmarks and grounded drafts. */
export const PREVIEW_AI_MODEL = 'Qwen/Qwen3.5-9B' as const;
/**
 * Model for app extraction jobs since 2026-11-26. On fabricated session logs it found
 * ~40% more Codex entries than Qwen 3.5 9B at about 4x the speed and similar cost.
 */
export const PREVIEW_AI_APP_MODEL = 'deepseek-ai/DeepSeek-V4-Flash-0731' as const;
export const PREVIEW_AI_CURRENCY = 'USD' as const;

export const NOTE_ENTRY_TYPES = [
  'npc',
  'quest',
  'location',
  'loot',
  'note',
  'session',
] as const satisfies readonly NoteEntryType[];

/** Semantic links only. `contains` is hierarchy and is never AI-proposable. */
export const PREVIEW_AI_RELATION_KINDS = [
  'ally',
  'enemy',
  'family',
  'rival',
  'mentor',
  'owes',
  'member',
  'visited',
  'related',
] as const;

export type PreviewAiRelationKind = (typeof PREVIEW_AI_RELATION_KINDS)[number];

export const PREVIEW_AI_TEMP_ID_PATTERN = /^tmp_[A-Za-z0-9_-]{1,40}$/;
export const PREVIEW_AI_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
export const PREVIEW_AI_CHUNK_ID_PATTERN = /^nc_[a-f0-9]{64}$/;
export const PREVIEW_AI_JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const previewAiEvidenceSchema = z
  .object({
    chunkId: z.string().min(1).max(128),
    quote: z.string().min(1).max(500),
  })
  .strict();

export const previewAiNewEntityProposalSchema = z
  .object({
    tempId: z.string().regex(PREVIEW_AI_TEMP_ID_PATTERN),
    type: z.enum(NOTE_ENTRY_TYPES),
    name: z.string().min(1).max(80),
    aliases: z.array(z.string().min(1).max(80)).max(8).default([]),
    detail: z.string().max(1000).default(''),
    tags: z.array(z.string().min(1).max(40)).max(8).default([]),
    evidence: z.array(previewAiEvidenceSchema).min(1).max(3),
  })
  .strict();

export const previewAiEntityRefSchema = z.discriminatedUnion('ref', [
  z.object({ ref: z.literal('source') }).strict(),
  z
    .object({ ref: z.literal('existing'), id: z.string().min(1).max(128) })
    .strict(),
  z
    .object({
      ref: z.literal('new'),
      tempId: z.string().regex(PREVIEW_AI_TEMP_ID_PATTERN),
    })
    .strict(),
]);

export const previewAiRelationProposalSchema = z
  .object({
    from: previewAiEntityRefSchema,
    to: previewAiEntityRefSchema,
    kind: z.enum(PREVIEW_AI_RELATION_KINDS),
    evidence: z.array(previewAiEvidenceSchema).min(1).max(3),
  })
  .strict();

/** A new fact about an existing entry, appended to its detail when accepted (never replacing it). */
export const previewAiEntryUpdateProposalSchema = z
  .object({
    entryId: z.string().min(1).max(128),
    fact: z.string().min(1).max(240),
    evidence: z.array(previewAiEvidenceSchema).min(1).max(3),
  })
  .strict();

export const PREVIEW_AI_MAX_UPDATES = 8;

export const previewAiProposalSetSchema = z
  .object({
    newEntities: z.array(previewAiNewEntityProposalSchema).max(16).default([]),
    relations: z.array(previewAiRelationProposalSchema).max(16).default([]),
    updates: z.array(previewAiEntryUpdateProposalSchema).max(PREVIEW_AI_MAX_UPDATES).optional(),
  })
  .strict();

export const previewAiConsentRequestSchema = z
  .object({
    characterId: z.string().min(1).max(64),
    enabled: z.boolean(),
  })
  .strict();

export const previewAiExtractRequestSchema = z
  .object({
    characterId: z.string().min(1).max(64),
    entryId: z.string().min(1).max(128).nullable(),
    chunkId: z.string().regex(PREVIEW_AI_CHUNK_ID_PATTERN),
    expectedFingerprint: z.string().regex(PREVIEW_AI_DIGEST_PATTERN),
    /** Ask for more cards from the same chunk after this job came back full (`moreAvailable`). */
    continueJobId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const previewAiAcceptRequestSchema = z
  .object({
    characterId: z.string().min(1).max(64),
    expectedFingerprint: z.string().regex(PREVIEW_AI_DIGEST_PATTERN).optional(),
  })
  .strict();

export const previewAiCharacterQuerySchema = z
  .object({
    characterId: z.string().min(1).max(64),
  })
  .strict();

export type PreviewAiConsentRequest = z.infer<typeof previewAiConsentRequestSchema>;
export type PreviewAiExtractRequest = z.infer<typeof previewAiExtractRequestSchema>;
export type PreviewAiAcceptRequest = z.infer<typeof previewAiAcceptRequestSchema>;

export interface PreviewAiEvidence {
  chunkId: string;
  quote: string;
}

export interface PreviewAiNewEntityProposal {
  tempId: string;
  type: NoteEntryType;
  name: string;
  aliases: string[];
  detail: string;
  tags: string[];
  evidence: PreviewAiEvidence[];
}

export type PreviewAiEntityRef =
  | { ref: 'source' }
  | { ref: 'existing'; id: string }
  | { ref: 'new'; tempId: string };

export interface PreviewAiRelationProposal {
  from: PreviewAiEntityRef;
  to: PreviewAiEntityRef;
  kind: PreviewAiRelationKind;
  evidence: PreviewAiEvidence[];
}

export interface PreviewAiEntryUpdateProposal {
  /** An existing note entry (never the source entry). */
  entryId: string;
  /** One short sentence to append to that entry's detail. */
  fact: string;
  evidence: PreviewAiEvidence[];
}

export interface PreviewAiProposalSet {
  newEntities: PreviewAiNewEntityProposal[];
  relations: PreviewAiRelationProposal[];
  /** New facts about existing entries; absent on results from before this kind existed. */
  updates?: PreviewAiEntryUpdateProposal[];
}

export interface PreviewAiError {
  code: string;
  message: string;
}

export interface PreviewAiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Reconciled configured-rate accounting in integer micro-USD (1_000_000 = $1). */
  costMicros: number;
  /** False means no trusted provider cost was reported; the reservation remains outstanding. */
  reconciled: boolean;
  /** True when trusted provider usage exceeded the pre-dispatch reservation. */
  reportedOverrun: boolean;
  /** Cached results do not spend again. */
  cached: boolean;
}

export type PreviewAiJobState =
  | 'queued'
  | 'running'
  | 'review'
  | 'failed'
  | 'cancelled'
  | 'stale'
  | 'budget_blocked'
  | 'dismissed';

export interface PreviewAiJob {
  id: string;
  characterId: string;
  entryId: string | null;
  chunkId: string;
  state: PreviewAiJobState;
  createdAt: string;
  updatedAt: string;
  cacheHit: boolean;
  accepted: boolean;
  queuePosition?: number;
  error?: PreviewAiError;
  usage?: PreviewAiUsage;
  proposals?: PreviewAiProposalSet;
  /** Proposals left out because they failed a per-item check (inexact quote, unknown reference, duplicate…). */
  dropped?: PreviewAiDroppedProposal[];
  /** 0 for the first call on a chunk; follow-up calls on the same chunk count up. Omitted when 0. */
  round?: number;
  /** The call returned a full card list, so the chunk may hold more: submit again with `continueJobId`. */
  moreAvailable?: boolean;
}

export interface PreviewAiDroppedProposal {
  kind: 'entity' | 'relation' | 'update';
  /** Entity name, or "from → kind → to"; never longer note text. */
  label: string;
  code: string;
}

export type PreviewAiStatusKind =
  | 'not_configured'
  | 'ready'
  | 'budget_exhausted'
  | 'provider_overrun_blocked'
  | 'accounting_error';

export interface PreviewAiBudgetStatus {
  monthUtc: string;
  currency: typeof PREVIEW_AI_CURRENCY;
  capMicros: number;
  spentMicros: number;
  reservedMicros: number;
  remainingMicros: number;
  reservationMicros: number;
  /** Configured application accounting, not a provider invoice guarantee. */
  accountingNote: string;
}

export interface PreviewAiStatus {
  status: PreviewAiStatusKind;
  configured: boolean;
  provider: typeof PREVIEW_AI_PROVIDER;
  model: typeof PREVIEW_AI_APP_MODEL;
  standardTier: true;
  consentRequired: true;
  /** Present only when the caller supplied an authorized characterId. */
  characterConsent?: boolean;
  budget?: PreviewAiBudgetStatus;
  error?: PreviewAiError;
}

export interface PreviewAiSubmitResponse {
  job: PreviewAiJob;
  deduplicated: boolean;
  cached: boolean;
}

export interface PreviewAiJobListResponse {
  jobs: PreviewAiJob[];
}

export interface PreviewAiJobResponse {
  job: PreviewAiJob;
}

export interface PreviewAiConsentResponse {
  characterId: string;
  enabled: boolean;
  status: PreviewAiStatus;
}

/** One semantic link to add while merging the accepted delta. */
export interface PreviewAiAcceptedLink {
  sourceId: string;
  targetId: string;
  kind: PreviewAiRelationKind;
}

export interface PreviewAiAcceptedUpdate {
  entryId: string;
  fact: string;
  quote: string;
}

export interface PreviewAiAcceptedDelta {
  acceptedJobId: string;
  characterId: string;
  source: {
    entryId: string | null;
    chunkId: string;
    fingerprint: string;
  };
  newEntries: NoteEntry[];
  links: PreviewAiAcceptedLink[];
  /** Facts to append to existing entries, chosen in review. */
  updates?: PreviewAiAcceptedUpdate[];
  /** Temporary proposal id -> minted note-entry id. */
  tempIdMap: Record<string, string>;
}

export interface PreviewAiAcceptResponse {
  job: PreviewAiJob;
  delta: PreviewAiAcceptedDelta;
}
