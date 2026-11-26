/**
 * Four fresh, original synthetic pilot cases with separate gold.
 *
 * Authored for the paired Qwen pilot (frozen v1 builder vs the v2 grounded
 * draft compiler): alias, known-reuse plus relation, multiline negation, and a
 * true empty control. Text, entities and gold are synthetic; nothing here is
 * copied from a web source or from the frozen public benchmark.
 *
 * Chunk ids and fingerprints are derived from the case id and exact text so a
 * fixture edit can never leave stale provenance behind.
 */

import type { NoteEntryType } from '../../src/types/character';
import type { PreviewAiProposalSet } from '../../src/types/preview-ai';
import type { BenchmarkCategory } from '../../server/preview/ai/benchmark/schema';
import { deriveChunkId, sha256Utf8 } from '../../server/preview/ai/benchmark/schema';

export const GROUNDED_PILOT_FIXTURE_COUNT = 4 as const;

export interface GroundedPilotEntity {
  id: string;
  name: string;
  aliases: string[];
  type: NoteEntryType;
}

export interface GroundedPilotSample {
  id: string;
  entry: { id: string | null; name: string; type: NoteEntryType | null };
  chunk: { id: string; fingerprint: string; text: string };
  context: { headingPath: string[]; before: string; after: string };
  knownEntities: GroundedPilotEntity[];
  existingEntities: GroundedPilotEntity[];
}

export interface GroundedPilotFixture {
  id: string;
  category: BenchmarkCategory;
  derivation: string;
  sample: GroundedPilotSample;
  gold: PreviewAiProposalSet;
}

function chunk(caseId: string, text: string): GroundedPilotSample['chunk'] {
  return { id: deriveChunkId(caseId, text), fingerprint: sha256Utf8(text), text };
}

const ALIAS_ID = 'grounded-alias';
const ALIAS_TEXT =
  'The ferryman at Greyfen Crossing refused our coin again. He only answers to "Old Tide", though the toll ledger lists him as Corin Vale. Corin says the crossing is free for anyone carrying a lantern.';
const ALIAS_CHUNK = chunk(ALIAS_ID, ALIAS_TEXT);

const REUSE_ID = 'grounded-reuse-relations';
const REUSE_TEXT =
  'Captain Orla Venn still commands the watch at Saltwatch Keep. She has sworn a blood oath against the smuggler Rennick.';
const REUSE_CHUNK = chunk(REUSE_ID, REUSE_TEXT);

const NEGATION_ID = 'grounded-multiline-negation';
const NEGATION_TEXT = [
  'We searched the collapsed chapel for two days.',
  'No coin was found, and the altar held no relics.',
  'Bram did not meet the hermit everyone whispered about.',
  'We did recover a brass compass from the pews.',
].join('\n');
const NEGATION_CHUNK = chunk(NEGATION_ID, NEGATION_TEXT);

const EMPTY_ID = 'grounded-true-empty';
const EMPTY_TEXT =
  'The road south stayed quiet. We kept watch until dawn and spoke of nothing worth recording.';
const EMPTY_CHUNK = chunk(EMPTY_ID, EMPTY_TEXT);

const SALTWATCH: GroundedPilotEntity = {
  id: 'pilot-loc-saltwatch',
  name: 'Saltwatch Keep',
  aliases: [],
  type: 'location',
};
const ORLA: GroundedPilotEntity = {
  id: 'pilot-npc-orla',
  name: 'Orla Venn',
  aliases: ['Captain Venn'],
  type: 'npc',
};

function noteEntry(name: string): { id: null; name: string; type: NoteEntryType } {
  return { id: null, name, type: 'note' };
}

export const GROUNDED_PILOT_FIXTURES: readonly GroundedPilotFixture[] = [
  {
    id: ALIAS_ID,
    category: 'alias',
    derivation: 'synthetic: an innkeeper named by alias and by ledger name',
    sample: {
      id: ALIAS_ID,
      entry: noteEntry('Greyfen Crossing'),
      chunk: ALIAS_CHUNK,
      context: { headingPath: ['Travel', 'Greyfen Crossing'], before: '', after: '' },
      knownEntities: [],
      existingEntities: [],
    },
    gold: {
      newEntities: [
        {
          tempId: 'tmp_corin',
          type: 'npc',
          name: 'Corin Vale',
          aliases: ['Old Tide'],
          detail: '',
          tags: [],
          evidence: [
            { chunkId: ALIAS_CHUNK.id, quote: 'He only answers to "Old Tide"' },
            { chunkId: ALIAS_CHUNK.id, quote: 'the toll ledger lists him as Corin Vale' },
          ],
        },
      ],
      relations: [],
    },
  },
  {
    id: REUSE_ID,
    category: 'known-reuse',
    derivation: 'synthetic: one known NPC reused as a relation endpoint, one new smuggler',
    sample: {
      id: REUSE_ID,
      entry: { id: SALTWATCH.id, name: SALTWATCH.name, type: SALTWATCH.type },
      chunk: REUSE_CHUNK,
      context: { headingPath: ['Saltwatch Keep', 'Watch'], before: '', after: '' },
      knownEntities: [SALTWATCH, ORLA],
      existingEntities: [SALTWATCH, ORLA],
    },
    gold: {
      newEntities: [
        {
          tempId: 'tmp_rennick',
          type: 'npc',
          name: 'Rennick',
          aliases: [],
          detail: '',
          tags: [],
          evidence: [{ chunkId: REUSE_CHUNK.id, quote: 'the smuggler Rennick' }],
        },
      ],
      relations: [
        {
          from: { ref: 'existing', id: ORLA.id },
          to: { ref: 'new', tempId: 'tmp_rennick' },
          kind: 'enemy',
          evidence: [{ chunkId: REUSE_CHUNK.id, quote: 'sworn a blood oath against the smuggler Rennick' }],
        },
      ],
    },
  },
  {
    id: NEGATION_ID,
    category: 'negative',
    derivation: 'synthetic: three negated lines around one positive find',
    sample: {
      id: NEGATION_ID,
      entry: noteEntry('Chapel Search'),
      chunk: NEGATION_CHUNK,
      context: { headingPath: ['Session 4', 'Chapel'], before: 'We took the north stair.', after: '' },
      knownEntities: [],
      existingEntities: [],
    },
    gold: {
      newEntities: [
        {
          tempId: 'tmp_compass',
          type: 'loot',
          name: 'Brass Compass',
          aliases: [],
          detail: '',
          tags: [],
          evidence: [{ chunkId: NEGATION_CHUNK.id, quote: 'a brass compass' }],
        },
      ],
      relations: [],
    },
  },
  {
    id: EMPTY_ID,
    category: 'negative',
    derivation: 'synthetic: true empty control with no supported entity or relation',
    sample: {
      id: EMPTY_ID,
      entry: noteEntry('Road South'),
      chunk: EMPTY_CHUNK,
      context: { headingPath: ['Travel'], before: '', after: '' },
      knownEntities: [],
      existingEntities: [],
    },
    gold: { newEntities: [], relations: [] },
  },
];
