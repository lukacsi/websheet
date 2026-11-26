/**
 * Per-item proposal filtering for app jobs.
 *
 * `validateProposalSet` (strict, all-or-nothing) stays the contract for gold
 * sets, benchmarks and grounded drafts. Live jobs instead keep every proposal
 * that passes the same checks and report the rest as dropped, so one inexact
 * quote or repeated relation no longer discards an otherwise useful answer.
 *
 * Evidence is located forgivingly (whitespace, quote marks, dashes, Markdown
 * markers, case) and then replaced by the exact saved-source span, so every
 * returned quote is still a verbatim substring of the chunk. Nothing here
 * invents text: an item whose evidence cannot be located is dropped.
 */

import {
  PREVIEW_AI_MAX_UPDATES,
  previewAiEntryUpdateProposalSchema,
  previewAiNewEntityProposalSchema,
  previewAiRelationProposalSchema,
  type PreviewAiEntityRef,
  type PreviewAiProposalSet,
} from '../../../src/types/preview-ai';
import { normalizeEntityTerm } from '../../../src/utils/notes-analysis/entities';
import { ProposalValidationError, type ProposalValidationContext } from './validation';

export interface DroppedProposal {
  kind: 'entity' | 'relation' | 'update';
  /** Entity name, or "from → kind → to" for relations; never note text beyond a name. */
  label: string;
  code: string;
}

export interface FilteredProposals {
  proposals: PreviewAiProposalSet;
  dropped: DroppedProposal[];
  /** The provider returned a full card list (before filtering), so the chunk may hold more. */
  atCap: boolean;
}

/** Matches the shared proposal schema and the compact app schema. */
export const MAX_ENTITIES = 16;
const SKIPPED = new Set(['*', '_', '`', '#', '>', '~']);
const EQUIVALENT: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '–': '-', '—': '-', '−': '-', ' ': ' ',
};

/** Lowercased, marker-free text with a map from each kept character back to its source index. */
function fold(text: string): { folded: string; map: number[] } {
  let folded = '';
  const map: number[] = [];
  let lastSpace = true;
  const source = text.normalize('NFC');
  for (let index = 0; index < source.length; index++) {
    let char = source[index];
    if (SKIPPED.has(char)) continue;
    char = EQUIVALENT[char] ?? char;
    if (/\s/u.test(char)) {
      if (lastSpace) continue;
      folded += ' ';
      map.push(index);
      lastSpace = true;
      continue;
    }
    folded += char.toLocaleLowerCase();
    map.push(index);
    lastSpace = false;
  }
  return { folded: folded.trimEnd(), map };
}

function trimQuote(quote: string): string {
  return quote
    .normalize('NFC')
    .trim()
    .replace(/^(?:[-+*]\s+|\d+[.)]\s+)/u, '')
    .replace(/^["'“‘]+|["'”’]+$/gu, '')
    .trim();
}

/**
 * The exact span of `chunkText` that `quote` refers to, or null. Exact
 * substrings are returned unchanged; otherwise the folded forms are compared
 * and the original characters are returned. With an ellipsis, the longest
 * locatable fragment (at least three words) is used.
 */
export function locateQuote(chunkText: string, quote: string): string | null {
  const direct = quote.trim();
  if (direct && chunkText.includes(direct)) return direct;
  const candidates = [trimQuote(quote), ...trimQuote(quote).split(/\s*(?:\.\.\.|…)\s*/u)]
    .map((part) => part.replace(/[.,;:!?]+$/u, '').trim())
    .filter((part, index) => part && (index === 0 || part.split(/\s+/u).length >= 3))
    .sort((a, b) => b.length - a.length);
  const source = fold(chunkText);
  for (const candidate of candidates) {
    const needle = fold(candidate).folded;
    if (needle.length < 3) continue;
    const at = source.folded.indexOf(needle);
    if (at < 0) continue;
    const start = source.map[at];
    const end = source.map[at + needle.length - 1] + 1;
    const span = chunkText.normalize('NFC').slice(start, end).trim();
    if (span && chunkText.includes(span)) return span;
  }
  return null;
}

function locateEvidence(
  evidence: { chunkId: string; quote: string }[],
  context: ProposalValidationContext,
): { chunkId: string; quote: string }[] | string {
  const kept: { chunkId: string; quote: string }[] = [];
  let reason = 'evidence_not_exact';
  for (const item of evidence) {
    if (item.chunkId !== context.chunkId) { reason = 'evidence_chunk_mismatch'; continue; }
    if (!item.quote.trim()) { reason = 'evidence_empty'; continue; }
    const quote = locateQuote(context.chunkText, item.quote);
    if (quote && !kept.some((existing) => existing.quote === quote)) kept.push({ chunkId: item.chunkId, quote });
  }
  return kept.length ? kept : reason;
}

function surfacesOf(entities: ProposalValidationContext['existingEntities']): Map<string, string> {
  const surfaces = new Map<string, string>();
  for (const entity of entities) {
    for (const surface of [entity.name, ...entity.aliases]) {
      const normalized = normalizeEntityTerm(surface);
      if (normalized && !surfaces.has(normalized)) surfaces.set(normalized, entity.id);
    }
  }
  return surfaces;
}

/** Compact app answers carry one `quote` string and no tags; expand them to the stored shape. */
function expandCompact(item: unknown, chunkId: string): unknown {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return item;
  const record = item as Record<string, unknown>;
  if (record.evidence !== undefined || typeof record.quote !== 'string') return item;
  const { quote, ...rest } = record;
  return { ...rest, ...('name' in rest && !('tags' in rest) ? { tags: [] } : {}), evidence: [{ chunkId, quote }] };
}

export interface FilterContext extends ProposalValidationContext {
  /** Names/aliases already proposed for other chunks of this entry. */
  alreadyProposed?: ReadonlyArray<{ name: string; aliases: readonly string[] }>;
  /** Entries this chunk's earlier rounds already suggested an update for. */
  alreadyUpdated?: readonly string[];
  /** Detail excerpts the model saw, by entity id: a fact already there is not new. */
  knownDetails?: Readonly<Record<string, string>>;
}

/** Compact update answers name the entry as `id` and carry one quote. */
function expandUpdate(item: unknown, chunkId: string): unknown {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return item;
  const record = item as Record<string, unknown>;
  if (record.evidence !== undefined || typeof record.quote !== 'string') return item;
  const { id, quote, ...rest } = record;
  return { ...rest, entryId: id, evidence: [{ chunkId, quote }] };
}

function filterUpdates(rawUpdates: unknown[], context: FilterContext, dropped: DroppedProposal[]): NonNullable<PreviewAiProposalSet['updates']> {
  const byId = new Map(context.existingEntities.map((entity) => [entity.id, entity]));
  const earlier = new Set(context.alreadyUpdated ?? []);
  const updates: NonNullable<PreviewAiProposalSet['updates']> = [];
  for (const item of rawUpdates.slice(0, PREVIEW_AI_MAX_UPDATES)) {
    const parsed = previewAiEntryUpdateProposalSchema.safeParse(item);
    const target = parsed.success ? byId.get(parsed.data.entryId) : undefined;
    const label = target?.name ?? 'Unknown entry';
    if (!parsed.success) { dropped.push({ kind: 'update', label, code: 'invalid_proposal_schema' }); continue; }
    const fact = parsed.data.fact.replace(/\s+/gu, ' ').trim();
    if (!target || target.id === context.sourceEntryId || target.type === 'session') { dropped.push({ kind: 'update', label, code: 'update_unknown_entry' }); continue; }
    if (!fact) { dropped.push({ kind: 'update', label, code: 'invalid_proposal_schema' }); continue; }
    if (updates.some((update) => update.entryId === target.id)) { dropped.push({ kind: 'update', label, code: 'duplicate_update' }); continue; }
    if (earlier.has(target.id)) { dropped.push({ kind: 'update', label, code: 'already_proposed' }); continue; }
    const known = fold(context.knownDetails?.[target.id] ?? '').folded;
    const folded = fold(fact.replace(/[.!?]+$/u, '')).folded;
    if (known && folded && known.includes(folded)) { dropped.push({ kind: 'update', label, code: 'already_known' }); continue; }
    const evidence = locateEvidence(parsed.data.evidence, context);
    if (typeof evidence === 'string') { dropped.push({ kind: 'update', label, code: evidence }); continue; }
    updates.push({ entryId: target.id, fact, evidence });
  }
  for (let index = PREVIEW_AI_MAX_UPDATES; index < rawUpdates.length; index++) dropped.push({ kind: 'update', label: 'Update', code: 'too_many_updates' });
  return updates;
}

export function filterProposalSet(raw: unknown, context: FilterContext): FilteredProposals {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ProposalValidationError('invalid_proposal_schema', 'Provider proposals do not match the schema');
  }
  const record = raw as Record<string, unknown>;
  const rawEntities = Array.isArray(record.newEntities) ? record.newEntities.map((item) => expandCompact(item, context.chunkId)) : [];
  const rawRelations = Array.isArray(record.relations) ? record.relations.map((item) => expandCompact(item, context.chunkId)) : [];
  const rawUpdates = Array.isArray(record.updates) ? record.updates.map((item) => expandUpdate(item, context.chunkId)) : [];
  if ((record.newEntities !== undefined && !Array.isArray(record.newEntities)) || (record.relations !== undefined && !Array.isArray(record.relations)) || (record.updates !== undefined && !Array.isArray(record.updates))) {
    throw new ProposalValidationError('invalid_proposal_schema', 'Provider proposals do not match the schema');
  }

  const dropped: DroppedProposal[] = [];
  const existingSurfaces = surfacesOf(context.existingEntities);
  const elsewhere = new Set((context.alreadyProposed ?? []).flatMap((entity) => [entity.name, ...entity.aliases]).map(normalizeEntityTerm).filter(Boolean));
  const existingIds = new Set(context.existingEntities.map((entity) => entity.id));
  const nameByTemp = new Map<string, string>();
  const proposedSurfaces = new Set<string>();
  const newEntities: PreviewAiProposalSet['newEntities'] = [];

  for (const item of rawEntities.slice(0, MAX_ENTITIES)) {
    const parsed = previewAiNewEntityProposalSchema.safeParse(item);
    const label = typeof (item as { name?: unknown })?.name === 'string' ? String((item as { name: string }).name).slice(0, 80) : 'Unnamed entity';
    if (!parsed.success) { dropped.push({ kind: 'entity', label, code: 'invalid_proposal_schema' }); continue; }
    const entity = parsed.data;
    const name = entity.name.trim();
    const aliases = [...new Set(entity.aliases.map((alias) => alias.trim()).filter(Boolean))]
      .filter((alias) => normalizeEntityTerm(alias) !== normalizeEntityTerm(name));
    if (!name) { dropped.push({ kind: 'entity', label, code: 'invalid_entity_name' }); continue; }
    if (existingIds.has(entity.tempId) || nameByTemp.has(entity.tempId)) { dropped.push({ kind: 'entity', label: name, code: 'duplicate_temporary_id' }); continue; }
    if (existingSurfaces.has(normalizeEntityTerm(name))) { dropped.push({ kind: 'entity', label: name, code: 'duplicate_existing_entity' }); continue; }
    if (proposedSurfaces.has(normalizeEntityTerm(name))) { dropped.push({ kind: 'entity', label: name, code: 'duplicate_proposed_entity' }); continue; }
    if (elsewhere.has(normalizeEntityTerm(name)) || aliases.some((alias) => elsewhere.has(normalizeEntityTerm(alias)))) { dropped.push({ kind: 'entity', label: name, code: 'already_proposed' }); continue; }
    // An alias that is already someone else's name is dropped, not the entity.
    const freeAliases = aliases.filter((alias) => {
      const normalized = normalizeEntityTerm(alias);
      return normalized && !existingSurfaces.has(normalized) && !proposedSurfaces.has(normalized);
    });
    const evidence = locateEvidence(entity.evidence, context);
    if (typeof evidence === 'string') { dropped.push({ kind: 'entity', label: name, code: evidence }); continue; }
    for (const surface of [name, ...freeAliases]) proposedSurfaces.add(normalizeEntityTerm(surface));
    nameByTemp.set(entity.tempId, name);
    newEntities.push({
      ...entity,
      name,
      aliases: freeAliases,
      detail: entity.detail.trim(),
      tags: [...new Set(entity.tags.map((tag) => tag.trim()).filter(Boolean))],
      evidence,
    });
  }
  for (const item of rawEntities.slice(MAX_ENTITIES)) {
    const label = typeof (item as { name?: unknown })?.name === 'string' ? String((item as { name: string }).name).slice(0, 80) : 'Unnamed entity';
    dropped.push({ kind: 'entity', label, code: 'too_many_entities' });
  }

  const nameOfRef = (ref: PreviewAiEntityRef | undefined): string => {
    if (!ref) return '?';
    if (ref.ref === 'source') return 'this entry';
    if (ref.ref === 'new') return nameByTemp.get(ref.tempId) ?? ref.tempId;
    return context.existingEntities.find((entity) => entity.id === ref.id)?.name ?? 'unknown entry';
  };
  const identity = (ref: PreviewAiEntityRef): string | null => {
    if (ref.ref === 'source') return context.sourceEntryId === null ? null : `id:${context.sourceEntryId}`;
    if (ref.ref === 'existing') return existingIds.has(ref.id) ? `id:${ref.id}` : null;
    return nameByTemp.has(ref.tempId) ? `new:${ref.tempId}` : null;
  };
  const relations: PreviewAiProposalSet['relations'] = [];
  const seen = new Set<string>();
  for (const item of rawRelations.slice(0, 16)) {
    const parsed = previewAiRelationProposalSchema.safeParse(item);
    if (!parsed.success) { dropped.push({ kind: 'relation', label: 'Relation', code: 'invalid_proposal_schema' }); continue; }
    const relation = parsed.data;
    const label = `${nameOfRef(relation.from)} → ${relation.kind} → ${nameOfRef(relation.to)}`.slice(0, 160);
    const from = identity(relation.from);
    const to = identity(relation.to);
    if (!from || !to) { dropped.push({ kind: 'relation', label, code: 'relation_unknown_endpoint' }); continue; }
    if (from === to) { dropped.push({ kind: 'relation', label, code: 'self_relation' }); continue; }
    const key = `${from}\u0000${to}\u0000${relation.kind}`;
    if (seen.has(key)) { dropped.push({ kind: 'relation', label, code: 'duplicate_relation' }); continue; }
    const evidence = locateEvidence(relation.evidence, context);
    if (typeof evidence === 'string') { dropped.push({ kind: 'relation', label, code: evidence }); continue; }
    seen.add(key);
    relations.push({ ...relation, evidence });
  }
  for (let index = 16; index < rawRelations.length; index++) dropped.push({ kind: 'relation', label: 'Relation', code: 'too_many_relations' });

  const updates = filterUpdates(rawUpdates, context, dropped);
  return { proposals: { newEntities, relations, ...(updates.length ? { updates } : {}) }, dropped, atCap: rawEntities.length >= MAX_ENTITIES };
}
