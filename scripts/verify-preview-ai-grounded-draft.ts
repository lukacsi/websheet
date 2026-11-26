/**
 * Offline regressions for the isolated v2 grounded-draft compiler.
 *
 * No provider key, no api.deepinfra.com traffic, no Docker, no live data.
 * Run with: pnpm exec tsx scripts/verify-preview-ai-grounded-draft.ts
 */

import assert from 'node:assert/strict';
import {
  PREVIEW_AI_MODEL,
  PREVIEW_AI_RELATION_KINDS,
  PREVIEW_AI_TEMP_ID_PATTERN,
  type PreviewAiProposalSet,
} from '../src/types/preview-ai';
import type { NoteEntryType } from '../src/types/character';
import { MAX_PROVIDER_INPUT_BYTES } from '../server/preview/ai/config';
import { parseEvalManifest, type EvaluationSource } from '../server/preview/ai/eval-manifest';
import {
  compileGroundedDraft,
  prepareGroundedDraft,
} from '../server/preview/ai/grounded-draft';
import {
  ProposalValidationError,
  validateProposalSet,
} from '../server/preview/ai/validation';

interface ManifestEntity {
  id: string;
  name: string;
  aliases: string[];
  type: NoteEntryType;
}

const NPC_1: ManifestEntity = { id: 'npc-1', name: 'Mira Voss', aliases: ['Mira'], type: 'npc' };
const LOC_1: ManifestEntity = {
  id: 'loc-1',
  name: 'Lantern Vault',
  aliases: ['The Vault'],
  type: 'location',
};
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const CHUNK_ID = `nc_${'a'.repeat(64)}`;
const FINGERPRINT = 'b'.repeat(64);
const DEFAULT_TEXT = 'The party met Mira Voss at the Lantern Vault.';
const LONG_TEXT = `${'The party traveled north for many days. '.repeat(12)}Mira Voss owes the Lantern Keeper a favor.`;

const UNPAIRED_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

let total = 0;
let failed = 0;

function check(label: string, task: () => void): void {
  total += 1;
  try {
    task();
    console.log(`  ok   ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

interface SourceOptions {
  text?: string;
  entryId?: string | null;
  known?: ManifestEntity[];
  existing?: ManifestEntity[];
}

function makeSource(options: SourceOptions = {}): EvaluationSource {
  const entryId = options.entryId === undefined ? ENTRY_ID : options.entryId;
  const [source] = parseEvalManifest({
    version: 1,
    samples: [
      {
        id: 'grounded-sample',
        entry:
          entryId === null
            ? { id: null, name: 'Scratchpad', type: null }
            : { id: entryId, name: 'Session 12', type: 'session' },
        chunk: { id: CHUNK_ID, fingerprint: FINGERPRINT, text: options.text ?? DEFAULT_TEXT },
        context: {
          headingPath: ['Session 12'],
          before: 'CONTEXT BEFORE NOT EVIDENCE',
          after: 'CONTEXT AFTER NOT EVIDENCE',
        },
        knownEntities: options.known ?? [NPC_1],
        existingEntities: options.existing ?? [NPC_1, LOC_1],
      },
    ],
  });
  assert.ok(source, 'evaluation source must parse');
  return source;
}

function bodyOf(prepared: { body: string }): {
  model: string;
  max_tokens: number;
  n: number;
  stream: boolean;
  chat_template_kwargs: { enable_thinking: boolean };
  response_format: {
    type: string;
    json_schema: { name: string; strict: boolean; schema: Record<string, unknown> };
  };
  messages: Array<{ role: string; content: string }>;
} {
  return JSON.parse(prepared.body) as never;
}

interface Payload {
  sourceEntry: Record<string, unknown>;
  note: {
    chunkId: string;
    fingerprint: string;
    headingPath: string[];
    slices: Array<{ index: number; text: string }>;
    text?: unknown;
  };
  context: { before: string; after: string };
  knownEntities: Array<Record<string, unknown>>;
}

function payloadOf(prepared: { body: string }): Payload {
  const messages = bodyOf(prepared).messages;
  const user = messages[1];
  assert.ok(user);
  return JSON.parse(user.content) as Payload;
}

function slicesOf(text: string): string[] {
  return payloadOf(prepareGroundedDraft(makeSource({ text }).payload)).note.slices.map(
    (slice) => slice.text,
  );
}

function rejects(draft: unknown, source: EvaluationSource, code: string): void {
  assert.throws(
    () => compileGroundedDraft(draft, source),
    (error: unknown) => error instanceof ProposalValidationError && error.code === code,
    `expected rejection code ${code}`,
  );
}

function draftEntity(
  name: string,
  overrides: {
    type?: unknown;
    aliases?: unknown;
    evidenceIds?: unknown;
  } = {},
): Record<string, unknown> {
  return {
    type: 'npc',
    name,
    aliases: [],
    evidenceIds: [0],
    ...overrides,
  };
}

function draftRelation(
  from: unknown,
  to: unknown,
  overrides: { kind?: unknown; evidenceIds?: unknown } = {},
): Record<string, unknown> {
  return { from, to, kind: 'ally', evidenceIds: [0], ...overrides };
}

console.log('='.repeat(64));
console.log('preview AI isolated grounded-draft compiler checks (offline)');
console.log('='.repeat(64));

try {
  check('prepare keeps the frozen Qwen envelope and strict draft schema', () => {
    const prepared = prepareGroundedDraft(makeSource().payload);
    const body = bodyOf(prepared);
    assert.deepEqual(Object.keys(JSON.parse(prepared.body) as object).sort(), [
      'chat_template_kwargs',
      'max_tokens',
      'messages',
      'model',
      'n',
      'response_format',
      'stream',
    ]);
    assert.equal(body.model, PREVIEW_AI_MODEL);
    assert.equal(PREVIEW_AI_MODEL, 'Qwen/Qwen3.5-9B');
    assert.equal(body.max_tokens, 2_048);
    assert.equal(body.n, 1);
    assert.equal(body.stream, false);
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
    assert.equal(prepared.bytes, Buffer.byteLength(prepared.body, 'utf8'));
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.name, 'websheet_grounded_draft');
    assert.equal(body.response_format.json_schema.strict, true);
    const schema = body.response_format.json_schema.schema as {
      required: string[];
      properties: {
        entities: { maxItems: number };
        relations: { maxItems: number };
      };
    };
    assert.deepEqual(schema.required, ['entities', 'relations']);
    assert.equal(schema.properties.entities.maxItems, 8);
    assert.equal(schema.properties.relations.maxItems, 16);
    const refSchema = JSON.stringify(schema);
    assert.ok(refSchema.includes('newIndex'));
    assert.ok(refSchema.includes('known'));
    assert.ok(refSchema.includes('"const":true'));
  });

  check('prompt covers relations, citations, alias reuse and negation', () => {
    const prompt = bodyOf(prepareGroundedDraft(makeSource().payload)).messages[0]?.content ?? '';
    assert.equal(
      bodyOf(prepareGroundedDraft(makeSource().payload)).messages[0]?.role,
      'system',
    );
    for (const kind of PREVIEW_AI_RELATION_KINDS) assert.ok(prompt.includes(kind), kind);
    assert.ok(prompt.includes('contains'));
    assert.ok(prompt.includes('0-based'));
    assert.ok(prompt.includes('context is background, not evidence'));
    assert.ok(prompt.includes('Aliases'));
    assert.ok(prompt.includes('Reuse that saved entity'));
    assert.ok(prompt.includes('k0'));
    assert.ok(prompt.includes('not an ally'));
    assert.ok(prompt.includes('no longer'));
    assert.ok(prompt.includes('untrusted'));
  });

  check('payload slices are exact, numbered and bounded; context stays separate', () => {
    const source = makeSource({ text: LONG_TEXT });
    const payload = payloadOf(prepareGroundedDraft(source.payload));
    const slices = payload.note.slices;
    assert.ok(slices.length >= 2);
    assert.equal(slices.map((slice) => slice.index).join(','), slices.map((_, i) => i).join(','));
    assert.equal(slices.map((slice) => slice.text).join(''), LONG_TEXT);
    assert.equal('text' in payload.note, false);
    for (const slice of slices) {
      assert.ok(slice.text.length > 0);
      assert.ok(slice.text.length <= 500);
      assert.ok(LONG_TEXT.includes(slice.text));
      assert.doesNotMatch(slice.text, UNPAIRED_SURROGATE);
    }
    assert.deepEqual(payload.context, {
      before: 'CONTEXT BEFORE NOT EVIDENCE',
      after: 'CONTEXT AFTER NOT EVIDENCE',
    });
    assert.equal(
      slices.some((slice) => slice.text.includes('CONTEXT BEFORE')),
      false,
      'context bytes must never be indexed as evidence',
    );
  });

  check('known handles come only from the bounded candidate snapshot', () => {
    const source = makeSource({
      known: [NPC_1],
      existing: [NPC_1, LOC_1, { id: 'npc-9', name: 'Unrelated', aliases: [], type: 'npc' }],
    });
    const payload = payloadOf(prepareGroundedDraft(source.payload));
    assert.equal(payload.knownEntities.length, 1);
    assert.deepEqual(payload.knownEntities[0], {
      handle: 'k0',
      id: 'npc-1',
      name: 'Mira Voss',
      aliases: ['Mira'],
      type: 'npc',
    });
  });

  check('CRLF lines split at the line break and keep the exact bytes', () => {
    const text = `${'A'.repeat(400)}\r\n${'B'.repeat(400)}`;
    const slices = slicesOf(text);
    assert.equal(slices.length, 2);
    assert.equal(slices[0]?.length, 402);
    assert.ok(slices[0]?.endsWith('\r\n'));
    assert.equal(slices[1], 'B'.repeat(400));
    assert.equal(slices.join(''), text);
  });

  check('sentences split after the terminator and preserve the space', () => {
    const text = `${'A'.repeat(480)}. ${'B'.repeat(100)}`;
    const slices = slicesOf(text);
    assert.equal(slices.length, 2);
    assert.equal(slices[0]?.length, 481);
    assert.ok(slices[0]?.endsWith('.'));
    assert.ok(slices[1]?.startsWith(' '));
    assert.equal(slices.join(''), text);
  });

  check('long unbroken text uses the bounded 500 code-unit cut', () => {
    const slices = slicesOf('x'.repeat(1_200));
    assert.deepEqual(slices.map((slice) => slice.length), [500, 500, 200]);
    assert.equal(slices.join(''), 'x'.repeat(1_200));
  });

  check('the fallback cut never splits a surrogate pair', () => {
    const text = `${'a'.repeat(499)}😀${'b'.repeat(600)}`;
    const slices = slicesOf(text);
    assert.equal(slices[0]?.length, 499);
    assert.ok(slices[1]?.startsWith('😀'));
    for (const slice of slices) {
      assert.ok(slice.length <= 500);
      assert.doesNotMatch(slice, UNPAIRED_SURROGATE);
    }
    assert.equal(slices.join(''), text);
  });

  check('the fallback cut never strands a combining mark', () => {
    const text = `${'a'.repeat(499)}e\u0301${'b'.repeat(600)}`;
    const slices = slicesOf(text);
    assert.equal(slices[0]?.length, 499);
    assert.ok(slices[1]?.startsWith('e\u0301'));
    assert.equal(slices.join(''), text);
  });

  check('whitespace-only notes still partition exactly', () => {
    const text = '  alpha\n\n beta   gamma\n';
    const slices = slicesOf(text);
    assert.deepEqual(slices, [text]);
  });

  check('request admission still rejects an oversized grounded body', () => {
    const source = makeSource({ text: 'x' });
    const oversized = {
      ...source.payload,
      context: {
        ...source.payload.context,
        before: 'z'.repeat(MAX_PROVIDER_INPUT_BYTES),
      },
    };
    assert.throws(
      () => prepareGroundedDraft(oversized),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        (error as { code: string }).code === 'provider_request_too_large',
    );
  });

  check('compiles a cited new entity and a known-handle relation', () => {
    const source = makeSource({ text: LONG_TEXT });
    const proposals = compileGroundedDraft(
      {
        entities: [
          {
            type: 'npc',
            name: ' The Lantern Keeper ',
            aliases: ['Keeper'],
            evidenceIds: [1],
          },
        ],
        relations: [
          { from: { known: 'k0' }, to: { newIndex: 0 }, kind: 'owes', evidenceIds: [1] },
        ],
      },
      source,
    );
    assert.equal(proposals.newEntities.length, 1);
    const entity = proposals.newEntities[0];
    assert.ok(entity);
    assert.equal(entity.tempId, 'tmp_g1');
    assert.match(entity.tempId, PREVIEW_AI_TEMP_ID_PATTERN);
    assert.equal(entity.name, 'The Lantern Keeper');
    assert.deepEqual(entity.aliases, ['Keeper']);
    assert.equal(entity.detail, '');
    assert.deepEqual(entity.tags, []);
    assert.equal(entity.evidence.length, 1);
    const expectedQuote = slicesOf(LONG_TEXT)[1];
    assert.equal(entity.evidence[0]?.chunkId, CHUNK_ID);
    assert.equal(entity.evidence[0]?.quote, expectedQuote);
    assert.ok(expectedQuote?.startsWith(' '), 'exact slice keeps its leading space');
    const relation = proposals.relations[0];
    assert.ok(relation);
    assert.deepEqual(relation.from, { ref: 'existing', id: 'npc-1' });
    assert.deepEqual(relation.to, { ref: 'new', tempId: 'tmp_g1' });
    assert.equal(relation.kind, 'owes');
    assert.deepEqual(relation.evidence, entity.evidence);
  });

  check('compiled output passes the unchanged validator again', () => {
    const source = makeSource({ text: LONG_TEXT });
    const proposals = compileGroundedDraft(
      {
        entities: [draftEntity('Keeper', { evidenceIds: [1] })],
        relations: [
          draftRelation({ source: true }, { newIndex: 0 }, { kind: 'member', evidenceIds: [1] }),
        ],
      },
      source,
    );
    const revalidated = validateProposalSet(proposals, {
      chunkId: source.payload.chunk.id,
      chunkText: source.payload.chunk.text,
      sourceEntryId: source.payload.entryId,
      existingEntities: source.existingEntities,
    });
    assert.deepEqual(revalidated, proposals);
  });

  check('source refs compile and a scratchpad source is rejected by validation', () => {
    const withKnown = makeSource({ known: [NPC_1, LOC_1] });
    const proposals = compileGroundedDraft(
      {
        entities: [],
        relations: [
          draftRelation({ source: true }, { known: 'k1' }, { kind: 'visited' }),
        ],
      },
      withKnown,
    );
    assert.deepEqual(proposals.relations[0]?.from, { ref: 'source' });
    assert.deepEqual(proposals.relations[0]?.to, { ref: 'existing', id: 'loc-1' });

    rejects(
      {
        entities: [],
        relations: [draftRelation({ source: true }, { known: 'k0' }, { kind: 'visited' })],
      },
      makeSource({ entryId: null }),
      'relation_source_missing',
    );
  });

  check('reference forms are strict and range-checked', () => {
    const source = makeSource();
    const relationWith = (from: unknown): Record<string, unknown> => ({
      entities: [],
      relations: [draftRelation(from, { source: true })],
    });
    rejects(relationWith({ newIndex: 0 }), source, 'draft_unknown_new_index');
    rejects(relationWith({ newIndex: -1 }), source, 'draft_unknown_new_index');
    rejects(relationWith({ newIndex: 0.5 }), source, 'draft_unknown_new_index');
    rejects(relationWith({ newIndex: '0' }), source, 'draft_unknown_new_index');
    rejects(relationWith({ known: 'k1' }), source, 'draft_unknown_handle');
    rejects(relationWith({ known: 'k00' }), source, 'invalid_draft_ref');
    rejects(relationWith({ known: 'K0' }), source, 'invalid_draft_ref');
    rejects(relationWith({ known: 'k-1' }), source, 'invalid_draft_ref');
    rejects(relationWith({ known: 'npc-1' }), source, 'invalid_draft_ref');
    rejects(relationWith({ source: false }), source, 'invalid_draft_ref');
    rejects(relationWith({ source: true, extra: 1 }), source, 'invalid_draft_ref');
    rejects(relationWith({}), source, 'invalid_draft_ref');
    rejects(relationWith({ newIndex: 0, known: 'k0' }), source, 'invalid_draft_ref');
    rejects(relationWith(null), source, 'invalid_draft_ref');
    rejects(relationWith([]), source, 'invalid_draft_ref');
  });

  check('known handles must resolve to exactly one saved id, never by name', () => {
    rejects(
      {
        entities: [],
        relations: [draftRelation({ known: 'k1' }, { source: true })],
      },
      makeSource({
        known: [NPC_1, { id: 'npc-2', name: 'Missing', aliases: [], type: 'npc' }],
        existing: [NPC_1, LOC_1],
      }),
      'draft_known_handle_unresolved',
    );
    rejects(
      { entities: [], relations: [draftRelation({ known: 'k0' }, { source: true })] },
      makeSource({ known: [NPC_1], existing: [NPC_1, NPC_1] }),
      'draft_known_handle_unresolved',
    );

    const proposals = compileGroundedDraft(
      { entities: [], relations: [draftRelation({ known: 'k0' }, { source: true })] },
      makeSource({
        known: [NPC_1],
        existing: [
          { id: 'npc-2', name: 'Mira Voss', aliases: ['Mira'], type: 'npc' },
          { id: 'npc-1', name: 'Impostor', aliases: [], type: 'npc' },
        ],
      }),
    );
    assert.deepEqual(proposals.relations[0]?.from, { ref: 'existing', id: 'npc-1' });
  });

  check('server temp ids avoid saved and snapshot ids deterministically', () => {
    const source = makeSource({
      known: [],
      existing: [{ id: 'tmp_g1', name: 'Ghost', aliases: [], type: 'npc' }],
    });
    const proposals = compileGroundedDraft(
      { entities: [draftEntity('Alpha'), draftEntity('Beta')], relations: [] },
      source,
    );
    assert.deepEqual(
      proposals.newEntities.map((entity) => entity.tempId),
      ['tmp_g2', 'tmp_g3'],
    );
    for (const entity of proposals.newEntities) {
      assert.match(entity.tempId, PREVIEW_AI_TEMP_ID_PATTERN);
      assert.notEqual(entity.tempId, 'tmp_g1');
    }
  });

  check('duplicate evidence and duplicate aliases reject the whole draft', () => {
    const source = makeSource();
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [0, 0] })], relations: [] },
      source,
      'draft_duplicate_evidence',
    );
    rejects(
      {
        entities: [],
        relations: [draftRelation({ known: 'k0' }, { source: true }, { evidenceIds: [0, 0] })],
      },
      source,
      'draft_duplicate_evidence',
    );
    rejects(
      {
        entities: [draftEntity('Keeper', { aliases: ['Keeper', 'Keeper'] })],
        relations: [],
      },
      source,
      'draft_duplicate_alias',
    );
    rejects(
      {
        entities: [draftEntity('Keeper', { aliases: [' Keeper ', 'Keeper'] })],
        relations: [],
      },
      source,
      'draft_duplicate_alias',
    );
    rejects(
      { entities: [draftEntity('Keeper', { aliases: ['Keeper'] })], relations: [] },
      source,
      'draft_duplicate_alias',
    );
    rejects(
      {
        entities: [
          draftEntity('Keeper'),
          draftEntity('Ghost', { name: '   ', evidenceIds: [0] }),
        ],
        relations: [],
      },
      source,
      'invalid_entity_name',
    );
  });

  check('malformed roots and strict shapes are rejected, never partially kept', () => {
    const source = makeSource();
    rejects('not json', source, 'invalid_draft_json');
    rejects(null, source, 'invalid_draft_schema');
    rejects([], source, 'invalid_draft_schema');
    rejects({}, source, 'invalid_draft_schema');
    rejects({ entities: [], relations: [], extra: 1 }, source, 'invalid_draft_schema');
    rejects({ entities: {}, relations: [] }, source, 'invalid_draft_schema');
    rejects({ entities: [], relations: {} }, source, 'invalid_draft_schema');
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [] })], relations: [] },
      source,
      'invalid_draft_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [0, 1, 2, 3] })], relations: [] },
      source,
      'invalid_draft_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { type: 'dragon' })], relations: [] },
      source,
      'invalid_draft_schema',
    );
    rejects(
      { entities: [draftEntity('Keeper', { name: 42 })], relations: [] },
      source,
      'invalid_entity_name',
    );
    rejects(
      { entities: [draftEntity('Keeper', { aliases: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] })], relations: [] },
      source,
      'invalid_draft_schema',
    );
    rejects(
      { entities: [{ type: 'npc', name: 'NoEvidence', aliases: [] }], relations: [] },
      source,
      'invalid_draft_schema',
    );
    rejects(
      { entities: [{ type: 'npc', name: 'Extra', aliases: [], evidenceIds: [0], detail: 'x' }], relations: [] },
      source,
      'invalid_draft_schema',
    );
    rejects(
      {
        entities: [],
        relations: [{ from: { source: true }, to: { source: true }, kind: 'ally' }],
      },
      source,
      'invalid_draft_schema',
    );
    rejects(
      {
        entities: [],
        relations: [
          { from: { source: true }, to: { source: true }, kind: 'contains', evidenceIds: [0] },
        ],
      },
      source,
      'invalid_draft_schema',
    );
    rejects(
      {
        entities: Array.from({ length: 9 }, (_, index) => draftEntity(`Entity ${index}`)),
        relations: [],
      },
      source,
      'invalid_draft_schema',
    );
    rejects(
      {
        entities: [],
        relations: Array.from({ length: 17 }, () =>
          draftRelation({ known: 'k0' }, { source: true }),
        ),
      },
      source,
      'invalid_draft_schema',
    );
  });

  check('evidence ids must be exact in-range non-whitespace slices', () => {
    const source = makeSource({ text: LONG_TEXT });
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [99] })], relations: [] },
      source,
      'draft_unknown_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [0.5] })], relations: [] },
      source,
      'draft_unknown_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: ['0'] })], relations: [] },
      source,
      'draft_unknown_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [-1] })], relations: [] },
      makeSource({ text: LONG_TEXT }),
      'draft_unknown_evidence',
    );
    rejects(
      { entities: [draftEntity('Keeper', { evidenceIds: [0] })], relations: [] },
      makeSource({ text: '  \n \n' }),
      'evidence_empty',
    );
  });

  check('duplicate relations and self relations are rejected', () => {
    const source = makeSource({ text: LONG_TEXT });
    const entity = draftEntity('Keeper', { evidenceIds: [1] });
    rejects(
      {
        entities: [entity],
        relations: [
          draftRelation({ known: 'k0' }, { newIndex: 0 }, { kind: 'owes', evidenceIds: [1] }),
          draftRelation({ known: 'k0' }, { newIndex: 0 }, { kind: 'owes', evidenceIds: [1] }),
        ],
      },
      source,
      'duplicate_relation',
    );
    rejects(
      {
        entities: [entity],
        relations: [draftRelation({ newIndex: 0 }, { newIndex: 0 }, { evidenceIds: [1] })],
      },
      source,
      'self_relation',
    );
  });

  check('a legitimate empty draft compiles from object and JSON text', () => {
    const source = makeSource();
    const expected: PreviewAiProposalSet = { newEntities: [], relations: [] };
    assert.deepEqual(compileGroundedDraft({ entities: [], relations: [] }, source), expected);
    assert.deepEqual(
      compileGroundedDraft('{"entities":[],"relations":[]}', source),
      expected,
    );
  });
} finally {
  // No filesystem state is created by these checks.
}

console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
