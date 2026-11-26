/**
 * Semantic validation for provider proposals.
 *
 * Shape is validated by the shared strict Zod schema; this layer additionally
 * enforces source evidence, local reference integrity, uniqueness, relation
 * semantics, and the absence of `contains` hierarchy changes.
 */

import {
  previewAiProposalSetSchema,
  type PreviewAiEntityRef,
  type PreviewAiProposalSet,
} from '../../../src/types/preview-ai';
import { normalizeEntityTerm } from '../../../src/utils/notes-analysis/entities';
import type { AnalysisEntity } from '../../../src/utils/notes-analysis/entities';

export class ProposalValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProposalValidationError';
    this.code = code;
  }
}

export interface ProposalValidationContext {
  chunkId: string;
  chunkText: string;
  sourceEntryId: string | null;
  existingEntities: readonly AnalysisEntity[];
}

function normalizedSurfaces(entities: readonly AnalysisEntity[]): Map<string, string> {
  const surfaces = new Map<string, string>();
  for (const entity of entities) {
    for (const surface of [entity.name, ...entity.aliases]) {
      const normalized = normalizeEntityTerm(surface);
      if (normalized && !surfaces.has(normalized)) surfaces.set(normalized, entity.id);
    }
  }
  return surfaces;
}

function assertEvidence(
  evidence: { chunkId: string; quote: string }[],
  context: ProposalValidationContext,
): void {
  for (const item of evidence) {
    if (item.chunkId !== context.chunkId) {
      throw new ProposalValidationError(
        'evidence_chunk_mismatch',
        'Proposal evidence refers to a different source chunk',
      );
    }
    const quote = item.quote.trim();
    if (!quote) {
      throw new ProposalValidationError('evidence_empty', 'Proposal evidence quote is empty');
    }
    if (!context.chunkText.includes(quote)) {
      throw new ProposalValidationError(
        'evidence_not_exact',
        'Proposal evidence quote is not an exact substring of the saved source',
      );
    }
  }
}

function relationIdentity(
  ref: PreviewAiEntityRef,
  temporaryIds: ReadonlySet<string>,
  existingIds: ReadonlySet<string>,
  sourceEntryId: string | null,
): string {
  switch (ref.ref) {
    case 'source':
      if (sourceEntryId === null) {
        throw new ProposalValidationError(
          'relation_source_missing',
          'A scratchpad source cannot be the endpoint of a semantic relation',
        );
      }
      return `id:${sourceEntryId}`;
    case 'existing':
      if (!existingIds.has(ref.id)) {
        throw new ProposalValidationError(
          'relation_unknown_existing',
          'Proposal references an unknown existing entity',
        );
      }
      return `id:${ref.id}`;
    case 'new':
      if (!temporaryIds.has(ref.tempId)) {
        throw new ProposalValidationError(
          'relation_unknown_temporary',
          'Proposal references an unknown temporary entity',
        );
      }
      return `new:${ref.tempId}`;
  }
}

export function validateProposalSet(
  raw: unknown,
  context: ProposalValidationContext,
): PreviewAiProposalSet {
  const parsed = previewAiProposalSetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProposalValidationError('invalid_proposal_schema', 'Provider proposals do not match the schema');
  }
  const proposals = parsed.data;
  const existingSurfaces = normalizedSurfaces(context.existingEntities);
  const existingIds = new Set(context.existingEntities.map((entity) => entity.id));
  const temporaryIds = new Set<string>();
  const proposedSurfaces = new Set<string>();

  for (const entity of proposals.newEntities) {
    const name = entity.name.trim();
    if (!name) {
      throw new ProposalValidationError('invalid_entity_name', 'Proposed entity name is empty');
    }
    if (existingIds.has(entity.tempId)) {
      throw new ProposalValidationError(
        'temporary_id_conflicts_existing',
        'Proposed temporary id collides with an existing saved entity',
      );
    }
    if (temporaryIds.has(entity.tempId)) {
      throw new ProposalValidationError('duplicate_temporary_id', 'Proposed temporary ids are not unique');
    }
    temporaryIds.add(entity.tempId);

    const aliases = [...new Set(entity.aliases.map((alias) => alias.trim()).filter(Boolean))];
    const surfaces = [name, ...aliases];
    for (const surface of surfaces) {
      const normalized = normalizeEntityTerm(surface);
      if (!normalized) continue;
      if (existingSurfaces.has(normalized)) {
        throw new ProposalValidationError(
          'duplicate_existing_entity',
          'A proposed entity duplicates an existing name or alias; reference the existing entity instead',
        );
      }
      if (proposedSurfaces.has(normalized)) {
        throw new ProposalValidationError(
          'duplicate_proposed_entity',
          'Two proposed entities use the same name or alias',
        );
      }
      proposedSurfaces.add(normalized);
    }
    assertEvidence(entity.evidence, context);
  }

  const existingIdsForRelations = new Set(existingIds);
  const seenRelations = new Set<string>();
  for (const relation of proposals.relations) {
    // `contains` is not in the enum, so it can never pass this schema.
    const from = relationIdentity(
      relation.from,
      temporaryIds,
      existingIdsForRelations,
      context.sourceEntryId,
    );
    const to = relationIdentity(
      relation.to,
      temporaryIds,
      existingIdsForRelations,
      context.sourceEntryId,
    );
    if (from === to) {
      throw new ProposalValidationError('self_relation', 'Proposal creates a self relation');
    }
    const pair = `${from}\u0000${to}\u0000${relation.kind}`;
    if (seenRelations.has(pair)) {
      throw new ProposalValidationError('duplicate_relation', 'Proposal repeats the same semantic relation');
    }
    seenRelations.add(pair);
    assertEvidence(relation.evidence, context);
  }

  return {
    newEntities: proposals.newEntities.map((entity) => ({
      ...entity,
      name: entity.name.trim(),
      aliases: [...new Set(entity.aliases.map((alias) => alias.trim()).filter(Boolean))],
      detail: entity.detail.trim(),
      tags: [...new Set(entity.tags.map((tag) => tag.trim()).filter(Boolean))],
    })),
    relations: proposals.relations,
  };
}
