/**
 * Strict loaders for the frozen public benchmark.
 *
 * The dataset is untrusted input: every field is shape-checked, chunk identity
 * and source excerpt hashes are derived independently of the files, and gold
 * proposals are re-validated with the same provider schema and semantic
 * validator the live preview uses. Nothing here performs inference or I/O at
 * module load; callers pass the two file texts explicitly.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  NOTE_ENTRY_TYPES,
  previewAiProposalSetSchema,
  type PreviewAiEntityRef,
  type PreviewAiProposalSet,
} from '../../../../src/types/preview-ai';
import type { NoteEntryType } from '../../../../src/types/character';
import { normalizeEntityTerm } from '../../../../src/utils/notes-analysis/entities';
import { parseEvalManifest, type EvaluationSource } from '../eval-manifest';
import { buildProviderPayload } from '../provider-payload';
import { validateProposalSet } from '../validation';

export const BENCHMARK_DATASET_NAME = 'websheet-public-v1' as const;
export const BENCHMARK_CASE_COUNT = 12 as const;

export const BENCHMARK_CATEGORIES = [
  'entity',
  'alias',
  'known-reuse',
  'relation',
  'negative',
  'renamed',
] as const;
export type BenchmarkCategory = (typeof BENCHMARK_CATEGORIES)[number];

export const BENCHMARK_ORIGINS = [
  'verbatim',
  'adapted-facts',
  'authored-control',
  'renamed-control',
] as const;
export type BenchmarkOrigin = (typeof BENCHMARK_ORIGINS)[number];

export const SYMMETRIC_RELATION_KINDS: ReadonlySet<string> = new Set([
  'ally',
  'enemy',
  'family',
  'rival',
  'related',
]);

export class BenchmarkDatasetError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BenchmarkDatasetError';
    this.code = code;
  }
}

export function sha256Utf8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Resolution-map key prefix for a prediction matched to a gold entity. */
export const GOLD_RESOLUTION_PREFIX = 'gold:' as const;

/** Exhaustiveness guard for the three fixed entity ref variants. */
export function assertNeverEntityRef(ref: never): never {
  throw new Error(`Unhandled benchmark entity ref: ${JSON.stringify(ref)}`);
}

/** `nc_` + SHA-256 of `<case id> <exact chunk text>`. */
export function deriveChunkId(caseId: string, text: string): string {
  return `nc_${sha256Utf8(`${caseId} ${text}`)}`;
}

const entitySchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(200),
    aliases: z.array(z.string().min(1).max(200)).max(20),
    type: z.enum(NOTE_ENTRY_TYPES),
  })
  .strict();

const chunkSchema = z
  .object({
    id: z.string().regex(/^nc_[a-f0-9]{64}$/),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    text: z.string().min(1).max(100_000),
  })
  .strict();

const caseSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    category: z.enum(BENCHMARK_CATEGORIES),
    origin: z.enum(BENCHMARK_ORIGINS),
    sourceIds: z.array(z.string().min(1).max(64)).min(1).max(8),
    derivation: z.string().min(1).max(2_000),
    input: z
      .object({
        entry: z
          .object({
            id: z.string().min(1).max(128).nullable(),
            name: z.string().min(1).max(200),
            type: z.enum(NOTE_ENTRY_TYPES).nullable(),
          })
          .strict(),
        chunk: chunkSchema,
        context: z
          .object({
            headingPath: z.array(z.string().max(200)).max(20),
            before: z.string().max(100_000),
            after: z.string().max(100_000),
          })
          .strict(),
        knownEntities: z.array(entitySchema).max(50),
        existingEntities: z.array(entitySchema).max(500),
      })
      .strict(),
    gold: previewAiProposalSetSchema,
  })
  .strict();

const casesFileSchema = z
  .object({
    version: z.literal(1),
    name: z.literal(BENCHMARK_DATASET_NAME),
    language: z.literal('en'),
    cases: z.array(caseSchema).length(BENCHMARK_CASE_COUNT),
  })
  .strict();

const sourceSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(200),
    url: z.string().min(1).max(2_000),
    license: z.string().min(1).max(200),
    licenseUrl: z.string().min(1).max(2_000),
    retrievedAt: z.string().min(1).max(64),
    attribution: z.string().min(1).max(2_000),
    excerpt: z.string().min(1).max(100_000),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    notes: z.string().max(2_000),
  })
  .strict();

const sourcesFileSchema = z
  .object({
    version: z.literal(1),
    sources: z.array(sourceSchema).min(1).max(50),
  })
  .strict();

export interface BenchmarkEntity {
  id: string;
  name: string;
  aliases: string[];
  type: NoteEntryType;
}

export interface BenchmarkSource {
  id: string;
  title: string;
  author: string;
  url: string;
  license: string;
  licenseUrl: string;
  retrievedAt: string;
  attribution: string;
  excerpt: string;
  sha256: string;
  notes: string;
}

export interface BenchmarkCaseInput {
  entry: { id: string | null; name: string; type: NoteEntryType | null };
  chunk: { id: string; fingerprint: string; text: string };
  context: { headingPath: string[]; before: string; after: string };
  knownEntities: BenchmarkEntity[];
  existingEntities: BenchmarkEntity[];
}

export interface BenchmarkCase {
  id: string;
  category: BenchmarkCategory;
  origin: BenchmarkOrigin;
  sourceIds: string[];
  derivation: string;
  input: BenchmarkCaseInput;
  gold: PreviewAiProposalSet;
  /** Exact engine input, already validated by `parseEvalManifest`. */
  source: EvaluationSource;
  payloadSha256: string;
}

export interface BenchmarkDataset {
  name: typeof BENCHMARK_DATASET_NAME;
  language: 'en';
  cases: BenchmarkCase[];
  sources: BenchmarkSource[];
  /** SHA-256 of the exact cases file text. */
  datasetSha256: string;
  /** SHA-256 of the exact sources file text. */
  sourcesSha256: string;
}

function parseJson(text: string, code: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BenchmarkDatasetError(code, 'Benchmark dataset file is not valid JSON');
  }
}

export function loadSources(text: string): { sources: BenchmarkSource[]; sourcesSha256: string } {
  const result = sourcesFileSchema.safeParse(parseJson(text, 'sources_invalid'));
  if (!result.success) {
    throw new BenchmarkDatasetError('sources_invalid', 'Benchmark sources file does not match the expected shape');
  }
  const ids = new Set<string>();
  for (const source of result.data.sources) {
    if (ids.has(source.id)) {
      throw new BenchmarkDatasetError('source_id_duplicate', 'Benchmark source ids must be unique');
    }
    ids.add(source.id);
    if (sha256Utf8(source.excerpt) !== source.sha256) {
      throw new BenchmarkDatasetError(
        'source_hash_mismatch',
        `Benchmark source ${source.id} excerpt does not match its sha256`,
      );
    }
  }
  return { sources: result.data.sources, sourcesSha256: sha256Utf8(text) };
}

function assertEntityList(list: readonly BenchmarkEntity[], label: string): void {
  const ids = new Set<string>();
  const surfaces = new Map<string, string>();
  for (const entity of list) {
    if (ids.has(entity.id)) {
      throw new BenchmarkDatasetError('known_ids_inconsistent', `${label} ids must be unique`);
    }
    ids.add(entity.id);
    for (const surface of [entity.name, ...entity.aliases]) {
      const normalized = normalizeEntityTerm(surface);
      if (!normalized) {
        throw new BenchmarkDatasetError('case_input_invalid', `${label} contains an empty surface`);
      }
      const owner = surfaces.get(normalized);
      if (owner !== undefined && owner !== entity.id) {
        throw new BenchmarkDatasetError('known_ids_inconsistent', `${label} surfaces must be unambiguous`);
      }
      surfaces.set(normalized, entity.id);
    }
  }
}

export function goldRelationEndpointKey(
  ref: PreviewAiEntityRef,
  sourceEntryId: string | null,
): string | null {
  switch (ref.ref) {
    case 'source':
      return sourceEntryId === null ? null : `id:${sourceEntryId}`;
    case 'existing':
      return `id:${ref.id}`;
    case 'new':
      return `gold:${ref.tempId}`;
    default:
      return assertNeverEntityRef(ref);
  }
}

export function relationIdentityKey(from: string, to: string, kind: string): string {
  const [left, right] = SYMMETRIC_RELATION_KINDS.has(kind) ? [from, to].sort() : [from, to];
  return `${left}\u0000${right}\u0000${kind}`;
}

function assertGoldRelationsUnique(caseId: string, gold: PreviewAiProposalSet, entryId: string | null): void {
  const seen = new Set<string>();
  for (const relation of gold.relations) {
    const from = goldRelationEndpointKey(relation.from, entryId);
    const to = goldRelationEndpointKey(relation.to, entryId);
    if (from === null || to === null) {
      throw new BenchmarkDatasetError('gold_relation_invalid', `Benchmark case ${caseId} has an unresolved gold relation`);
    }
    const key = relationIdentityKey(from, to, relation.kind);
    if (seen.has(key)) {
      throw new BenchmarkDatasetError(
        'gold_relation_duplicate',
        `Benchmark case ${caseId} repeats the same canonical gold relation`,
      );
    }
    seen.add(key);
  }
}

export function loadCases(
  text: string,
  sources: readonly BenchmarkSource[],
): { cases: BenchmarkCase[]; datasetSha256: string } {
  const result = casesFileSchema.safeParse(parseJson(text, 'cases_invalid'));
  if (!result.success) {
    throw new BenchmarkDatasetError('cases_invalid', 'Benchmark cases file does not match the expected shape');
  }
  const sourceIds = new Set(sources.map((source) => source.id));
  const caseIds = new Set<string>();
  const payloadHashes = new Map<string, string>();
  const cases: BenchmarkCase[] = [];

  for (const parsed of result.data.cases) {
    if (caseIds.has(parsed.id)) {
      throw new BenchmarkDatasetError('case_id_duplicate', 'Benchmark case ids must be unique');
    }
    caseIds.add(parsed.id);

    for (const sourceId of parsed.sourceIds) {
      if (!sourceIds.has(sourceId)) {
        throw new BenchmarkDatasetError(
          'case_source_unknown',
          `Benchmark case ${parsed.id} references an unknown source`,
        );
      }
    }

    if (parsed.input.chunk.id !== deriveChunkId(parsed.id, parsed.input.chunk.text)) {
      throw new BenchmarkDatasetError(
        'case_chunk_id_mismatch',
        `Benchmark case ${parsed.id} chunk id is not derived from its id and text`,
      );
    }
    if (parsed.input.chunk.fingerprint !== sha256Utf8(parsed.input.chunk.text)) {
      throw new BenchmarkDatasetError(
        'case_fingerprint_mismatch',
        `Benchmark case ${parsed.id} chunk fingerprint is not the text sha256`,
      );
    }

    let source: EvaluationSource;
    try {
      const manifest = parseEvalManifest({
        version: 1,
        samples: [
          {
            id: parsed.id,
            entry: parsed.input.entry,
            chunk: parsed.input.chunk,
            context: parsed.input.context,
            knownEntities: parsed.input.knownEntities,
            existingEntities: parsed.input.existingEntities,
          },
        ],
      });
      const first = manifest[0];
      if (!first) throw new Error('missing sample');
      source = first;
    } catch {
      throw new BenchmarkDatasetError('case_input_invalid', `Benchmark case ${parsed.id} input is not valid`);
    }

    assertEntityList(parsed.input.knownEntities, `case ${parsed.id} knownEntities`);
    assertEntityList(parsed.input.existingEntities, `case ${parsed.id} existingEntities`);
    const existingById = new Map(parsed.input.existingEntities.map((entity) => [entity.id, entity]));
    const knownById = new Map(parsed.input.knownEntities.map((entity) => [entity.id, entity]));
    for (const known of parsed.input.knownEntities) {
      const existing = existingById.get(known.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(known)) {
        throw new BenchmarkDatasetError(
          'known_ids_inconsistent',
          `Benchmark case ${parsed.id} reuses an id with a different definition`,
        );
      }
    }

    const entryId = parsed.input.entry.id;
    if (entryId !== null) {
      const knownEntry = knownById.get(entryId);
      const existingEntry = existingById.get(entryId);
      if (!knownEntry || !existingEntry) {
        throw new BenchmarkDatasetError(
          'case_source_entry_missing',
          `Benchmark case ${parsed.id} source entry is not visible in both known and existing entities`,
        );
      }
      if (
        JSON.stringify(knownEntry) !== JSON.stringify(existingEntry) ||
        knownEntry.name !== parsed.input.entry.name ||
        (parsed.input.entry.type !== null && knownEntry.type !== parsed.input.entry.type)
      ) {
        throw new BenchmarkDatasetError(
          'case_source_entry_inconsistent',
          `Benchmark case ${parsed.id} source entry does not match its known/existing entity`,
        );
      }
    }

    try {
      validateProposalSet(parsed.gold, {
        chunkId: parsed.input.chunk.id,
        chunkText: parsed.input.chunk.text,
        sourceEntryId: parsed.input.entry.id,
        existingEntities: parsed.input.existingEntities,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'gold is invalid';
      throw new BenchmarkDatasetError('case_gold_invalid', `Benchmark case ${parsed.id} gold is invalid: ${detail}`);
    }

    assertGoldRelationsUnique(parsed.id, parsed.gold, parsed.input.entry.id);

    for (const relation of parsed.gold.relations) {
      for (const ref of [relation.from, relation.to]) {
        if (ref.ref === 'existing' && !knownById.has(ref.id)) {
          throw new BenchmarkDatasetError(
            'case_gold_unseen_reference',
            `Benchmark case ${parsed.id} gold references an existing entity the model is never shown`,
          );
        }
      }
    }

    const payloadSha256 = sha256Utf8(JSON.stringify(buildProviderPayload(source.payload)));
    const duplicate = payloadHashes.get(payloadSha256);
    if (duplicate !== undefined) {
      throw new BenchmarkDatasetError(
        'case_payload_duplicate',
        `Benchmark cases ${duplicate} and ${parsed.id} share an identical provider payload`,
      );
    }
    payloadHashes.set(payloadSha256, parsed.id);

    cases.push({
      id: parsed.id,
      category: parsed.category,
      origin: parsed.origin,
      sourceIds: parsed.sourceIds,
      derivation: parsed.derivation,
      input: parsed.input,
      gold: parsed.gold,
      source,
      payloadSha256,
    });
  }

  return { cases, datasetSha256: sha256Utf8(text) };
}

export function loadBenchmarkDataset(casesText: string, sourcesText: string): BenchmarkDataset {
  const { sources, sourcesSha256 } = loadSources(sourcesText);
  const { cases, datasetSha256 } = loadCases(casesText, sources);
  return {
    name: BENCHMARK_DATASET_NAME,
    language: 'en',
    cases,
    sources,
    datasetSha256,
    sourcesSha256,
  };
}
