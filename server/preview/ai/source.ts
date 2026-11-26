/**
 * Saved-source reconstruction for AI extraction.
 *
 * The browser supplies only saved character/entry/chunk identity plus the
 * expected chunk fingerprint. The server loads the current saved notes, rebuilds
 * chunks, context and relevant entities, and derives the scoped cache key.
 * Extraction source text is kept in memory only; it is never written to the
 * ledger, logs, or browser-visible error messages.
 */

import { normalizeNotes } from '../../../src/utils/notes-migration';
import { analysisCacheKey, selectRelevantEntities } from '../../../src/utils/notes-analysis/cache';
import { chunkAiDocument, type NoteChunk } from '../../../src/utils/notes-analysis/chunks';
import { buildEntityIndex, type AnalysisEntity } from '../../../src/utils/notes-analysis/entities';
import { canonicalJson, sha256Hex } from '../../../src/utils/notes-analysis/hash';
import type { NoteEntryType } from '../../../src/types/character';
import { PREVIEW_AI_APP_MODEL } from '../../../src/types/preview-ai';
import { EVAL_MAX_TOKENS, EVAL_REASONING_EFFORT } from './config';

export interface SavedSourceVersions {
  promptVersion: string;
  schemaVersion: string;
}

export interface SavedSource {
  characterId: string;
  entryId: string | null;
  kind: 'entry' | 'general';
  entryName: string;
  entryType: NoteEntryType | null;
  chunk: NoteChunk;
  /** Structured context used for the provider payload and the cache identity. */
  context: {
    headingPath: string[];
    before: string;
    after: string;
  };
  relevantEntities: AnalysisEntity[];
  /**
   * Detail excerpts of entities the chunk or its context mentions, so the
   * model can tell which facts about them are new. Unmentioned entries' prose
   * never leaves the server. Part of the cache key.
   */
  knownDetails: Record<string, string>;
  /** Every current saved entity, used only for reference/duplicate validation. */
  existingEntities: AnalysisEntity[];
  sourceFingerprint: string;
  cacheKey: string;
  /** Every current AI chunk id of this entry (chunk ids derive from text, so presence means unchanged). */
  entryChunkIds: string[];
}

const MAX_SOURCE_CHARS = 100_000;
/** Names/aliases/type only (~5 tokens each); 300 covers a large campaign Codex without retrieval. */
const MAX_RELEVANT_ENTITIES = 300;
/** Detail excerpts for at most 40 mentioned entities, 240 characters each: about 10 KB at most. */
const MAX_DETAIL_ENTITIES = 40;
const MAX_DETAIL_CHARS = 240;

/** A word-boundary excerpt with an ellipsis when cut. */
function excerpt(value: string, max: number): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export class SourceError extends Error {
  readonly code: 'source_not_found' | 'source_stale' | 'source_too_large';

  constructor(code: 'source_not_found' | 'source_stale' | 'source_too_large', message: string) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
  }
}

export type CharacterLoader = (characterId: string) => Promise<Record<string, unknown> | null>;

export interface LoadSavedSourceInput {
  characterId: string;
  entryId: string | null;
  chunkId: string;
  expectedFingerprint?: string;
  versions: SavedSourceVersions;
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export async function loadSavedSource(
  loadCharacter: CharacterLoader,
  input: LoadSavedSourceInput,
): Promise<SavedSource> {
  const record = await loadCharacter(input.characterId);
  if (!record) {
    throw new SourceError('source_not_found', 'Saved preview character no longer exists');
  }
  // A JSON notes field arrives as an object; legacy text records as a string.
  const notes = normalizeNotes(record.notes as Parameters<typeof normalizeNotes>[0]);
  let entryName: string;
  let entryType: NoteEntryType | null;
  let sourceText: string;
  if (input.entryId === null) {
    entryName = 'General scratchpad';
    entryType = null;
    sourceText = notes.general ?? '';
  } else {
    const entry = notes.entries.find((candidate) => candidate.id === input.entryId);
    if (!entry) {
      throw new SourceError('source_not_found', 'Saved note entry no longer exists');
    }
    entryName = entry.name;
    entryType = entry.type;
    sourceText = entry.detail ?? '';
  }
  if (!sourceText.trim()) {
    throw new SourceError('source_stale', 'Saved note source is empty');
  }

  const kind = input.entryId === null ? 'general' : 'entry';
  const chunks = await chunkAiDocument(sourceText, {
    characterId: input.characterId,
    entryId: input.entryId,
    kind,
  });
  const chunk = chunks.find((candidate) => candidate.id === input.chunkId);
  if (!chunk) {
    throw new SourceError('source_stale', 'Saved note chunk is no longer current');
  }
  if (input.expectedFingerprint !== undefined && chunk.fingerprint !== input.expectedFingerprint) {
    throw new SourceError('source_stale', 'Saved note content changed');
  }
  if (chunk.text.length > MAX_SOURCE_CHARS) {
    throw new SourceError('source_too_large', 'Saved note chunk exceeds the extraction size bound');
  }

  const context = {
    headingPath: chunk.headingPath,
    before: chunk.contextBefore,
    after: chunk.contextAfter,
  };
  const safeName = truncate(entryName, 200);
  const contextMaterial = [
    `entry:${input.entryId ?? 'general'}`,
    `name:${safeName}`,
    `type:${entryType ?? 'general'}`,
    `heading:${context.headingPath.join(' > ').slice(0, 500)}`,
    `before:${context.before}`,
    `after:${context.after}`,
  ].join('\n');

  const entityIndex = buildEntityIndex(notes.entries);
  // Mentioned entities first, then the rest of the Codex: a first name or title
  // ("Mira", "the captain") never matches a stored full name, and an unknown
  // known entity gets re-proposed as new.
  const codex = entityIndex.entities.filter((entity) => entity.type !== 'session' && entity.id !== input.entryId);
  const mentioned = selectRelevantEntities(`${chunk.text}\n${contextMaterial}`, codex);
  const relevantEntities = [...mentioned, ...codex.filter((entity) => !mentioned.includes(entity))]
    .slice(0, MAX_RELEVANT_ENTITIES);
  const detailById = new Map(notes.entries.map((entry) => [entry.id, entry.detail ?? '']));
  const knownDetails: Record<string, string> = {};
  for (const entity of mentioned.slice(0, MAX_DETAIL_ENTITIES)) {
    const detail = excerpt(detailById.get(entity.id) ?? '', MAX_DETAIL_CHARS);
    if (detail) knownDetails[entity.id] = detail;
  }

  const analysisKey = await analysisCacheKey({
    content: chunk.text,
    context: contextMaterial,
    entities: relevantEntities,
    model: PREVIEW_AI_APP_MODEL,
    settings: {
      maxTokens: EVAL_MAX_TOKENS,
      n: 1,
      stream: false,
      reasoningEffort: EVAL_REASONING_EFFORT,
      standardTier: true,
      responseFormat: 'json_schema.strict.compact',
    },
    promptVersion: input.versions.promptVersion,
    schemaVersion: input.versions.schemaVersion,
  });
  // analysisCacheKey intentionally has no character scope. The job/cache key
  // must add character, entry and chunk scope so suggestions never cross them.
  const cacheKey = await sha256Hex(
    canonicalJson({
      scope: {
        characterId: input.characterId,
        entryId: input.entryId,
        chunkId: chunk.id,
        chunkFingerprint: chunk.fingerprint,
        kind,
      },
      context: {
        headingPath: context.headingPath,
        before: context.before,
        after: context.after,
      },
      knownDetails,
      analysisKey,
    }),
  );

  return {
    characterId: input.characterId,
    entryId: input.entryId,
    kind,
    entryName: safeName,
    entryType,
    chunk,
    context,
    relevantEntities,
    knownDetails,
    existingEntities: entityIndex.entities,
    sourceFingerprint: chunk.fingerprint,
    cacheKey,
    entryChunkIds: chunks.map((candidate) => candidate.id),
  };
}
