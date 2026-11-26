/**
 * Offline regressions for the deterministic public benchmark.
 *
 * No provider key, no network, no live ledger, no real dataset/approval files.
 * Every case, source, approval, state and accounting file is synthetic and
 * lives in a fresh temporary directory under the ignored `.preview-ai/` tree.
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEEPSEEK_EVAL_MODEL, MONTHLY_CAP_MICROS, RESERVATION_MICROS, ledgerPolicyDigest } from '../server/preview/ai/config';
import {
  BENCHMARK_CASE_COUNT,
  BenchmarkDatasetError,
  deriveChunkId,
  loadBenchmarkDataset,
  sha256Utf8,
  type BenchmarkDataset,
} from '../server/preview/ai/benchmark/schema';
import {
  buildPlan,
  pilotPairs,
  runPilot,
  runRemaining,
  scoreBenchmark,
} from '../server/preview/ai/benchmark/runner';
import { runBenchmarkCli, type BenchmarkCliDeps } from '../server/preview/ai/benchmark/cli';
import { scoreCase, scoreModel, type ScoreCase } from '../server/preview/ai/benchmark/score';
import {
  BENCHMARK_APPROVAL_FILE,
  BENCHMARK_LOCK_FILE,
  BENCHMARK_MAX_ATTEMPTS,
  BENCHMARK_MIN_INTERVAL_MS,
  BenchmarkStateError,
  benchmarkStatePath,
  readBenchmarkState,
} from '../server/preview/ai/benchmark/store';
import {
  BENCHMARK_MODELS,
  BENCHMARK_VARIANTS,
  benchmarkPromptSchemaHashes,
} from '../server/preview/ai/benchmark/variants';
import { PREVIEW_AI_MODEL, type PreviewAiProposalSet } from '../src/types/preview-ai';
import { QWEN_PROVIDER_PROFILE } from '../server/preview/ai/provider';
import type { NoteEntryType } from '../src/types/character';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_ROOT = path.join(
  ROOT,
  '.preview-ai',
  `verify-benchmark-${process.pid}-${randomBytes(4).toString('hex')}`,
);
mkdirSync(TEST_ROOT, { recursive: true, mode: 0o700 });

const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const SOURCE_ENTRY = { id: ENTRY_ID, name: 'Session 1', aliases: [], type: 'session' as const };
const EXISTING = { id: 'ex-entity-1', name: 'Borin Stone', aliases: ['Borin'], type: 'npc' as const };
const EXISTING_QUEST = { id: 'ex-entity-2', name: 'Find the Ember', aliases: [], type: 'quest' as const };
const SYNTHETIC_SOURCE_EXCERPT = 'Mira Voss met Kael at the Lantern Vault.';

let total = 0;
let failed = 0;

async function check(label: string, task: () => Promise<void> | void): Promise<void> {
  total += 1;
  try {
    await task();
    console.log(`  ok   ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

let dirCounter = 0;
function freshDir(label: string): string {
  dirCounter += 1;
  const dir = path.join(TEST_ROOT, `${label}-${dirCounter}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const SCORE_CHUNK = `nc_${'a'.repeat(64)}`;
const SCORE_EVIDENCE = [{ chunkId: SCORE_CHUNK, quote: 'x' }];

interface EntitySpec {
  tempId: string;
  name: string;
  aliases?: string[];
  type?: NoteEntryType;
}

function proposal(
  entities: readonly EntitySpec[],
  relations: PreviewAiProposalSet['relations'] = [],
): PreviewAiProposalSet {
  return {
    newEntities: entities.map((entity) => ({
      tempId: entity.tempId,
      type: entity.type ?? 'npc',
      name: entity.name,
      aliases: entity.aliases ?? [],
      detail: '',
      tags: [],
      evidence: SCORE_EVIDENCE,
    })),
    relations,
  };
}

function scoreInput(gold: PreviewAiProposalSet, category: ScoreCase['category'] = 'entity'): ScoreCase {
  return { caseId: 'case-1', category, entryId: ENTRY_ID, gold };
}

// ---------------------------------------------------------------------------
// Synthetic dataset (12 cases, distinct payloads, one non-empty first case).
// ---------------------------------------------------------------------------

interface GoldSpec {
  entities: EntitySpec[];
  relations?: PreviewAiProposalSet['relations'];
}

interface CaseSpec {
  id: string;
  category: 'entity' | 'alias' | 'known-reuse' | 'relation' | 'negative' | 'renamed';
  origin?: 'verbatim' | 'adapted-facts' | 'authored-control' | 'renamed-control';
  text: string;
  gold?: GoldSpec;
  defaultExisting?: boolean;
}

const CASE_SPECS: readonly CaseSpec[] = [
  {
    id: 'case-entity-1',
    category: 'entity',
    text: 'Mira Voss met Kael at the Lantern Vault during the storm.',
    gold: {
      entities: [
        { tempId: 'tmp_mira', name: 'Mira Voss', aliases: ['Mira'], type: 'npc' },
        { tempId: 'tmp_kael', name: 'Kael', aliases: [], type: 'npc' },
      ],
      relations: [
        { from: { ref: 'new', tempId: 'tmp_mira' }, to: { ref: 'new', tempId: 'tmp_kael' }, kind: 'ally', evidence: [] },
      ],
    },
  },
  {
    id: 'case-alias-1',
    category: 'alias',
    text: 'Sela the Gray guards the eastern gate at dawn.',
    gold: { entities: [{ tempId: 'tmp_sela', name: 'Sela', aliases: ['The Gray'], type: 'npc' }] },
  },
  {
    id: 'case-known-1',
    category: 'known-reuse',
    text: 'Borin Stone returned to the Lantern Vault with a broken shield.',
    gold: {
      entities: [{ tempId: 'tmp_vault', name: 'Lantern Vault', aliases: [], type: 'location' }],
      relations: [
        { from: { ref: 'existing', id: EXISTING.id }, to: { ref: 'new', tempId: 'tmp_vault' }, kind: 'visited', evidence: [] },
      ],
    },
  },
  {
    id: 'case-relation-1',
    category: 'relation',
    text: 'Kael swore an oath to Mira Voss beneath the old oak.',
    gold: {
      entities: [{ tempId: 'tmp_kael2', name: 'Kael', aliases: [], type: 'npc' }],
      relations: [
        { from: { ref: 'new', tempId: 'tmp_kael2' }, to: { ref: 'existing', id: EXISTING.id }, kind: 'owes', evidence: [] },
      ],
    },
  },
  {
    id: 'case-negative-1',
    category: 'negative',
    text: 'The weather turned cold and the road was quiet all afternoon.',
  },
  {
    id: 'case-renamed-1',
    category: 'renamed',
    text: 'Wren Hallow bargained with the ferryman at the river crossing.',
    gold: { entities: [{ tempId: 'tmp_wren', name: 'Wren Hallow', aliases: ['Wren'], type: 'npc' }] },
  },
  {
    id: 'case-entity-2',
    category: 'entity',
    text: 'A hooded stranger named Orin watched the plaza from the roof.',
    gold: { entities: [{ tempId: 'tmp_orin', name: 'Orin', aliases: [], type: 'npc' }] },
  },
  {
    id: 'case-relation-2',
    category: 'relation',
    text: 'Tamsin and Orin share a family bond from the northern clan.',
    gold: {
      entities: [
        { tempId: 'tmp_tamsin', name: 'Tamsin', aliases: [], type: 'npc' },
        { tempId: 'tmp_orin2', name: 'Orin', aliases: [], type: 'npc' },
      ],
      relations: [
        { from: { ref: 'new', tempId: 'tmp_tamsin' }, to: { ref: 'new', tempId: 'tmp_orin2' }, kind: 'family', evidence: [] },
      ],
    },
  },
  {
    id: 'case-alias-2',
    category: 'alias',
    text: 'The Ember Key unlocks the sealed archive beneath the abbey.',
    gold: { entities: [{ tempId: 'tmp_key', name: 'Ember Key', aliases: ['The Key'], type: 'loot' }] },
  },
  {
    id: 'case-negative-2',
    category: 'negative',
    text: 'Pages of inventory counts and dry ledger numbers fill the margin.',
  },
  {
    id: 'case-entity-3',
    category: 'entity',
    text: 'A courier named Pell delivered a sealed letter at midnight.',
    gold: { entities: [{ tempId: 'tmp_pell', name: 'Pell', aliases: [], type: 'npc' }] },
  },
  {
    id: 'case-relation-3',
    category: 'relation',
    text: 'Pell visited the Lantern Vault before the gates were closed.',
    gold: {
      entities: [{ tempId: 'tmp_pell2', name: 'Pell', aliases: [], type: 'npc' }],
      relations: [
        { from: { ref: 'new', tempId: 'tmp_pell2' }, to: { ref: 'source' }, kind: 'visited', evidence: [] },
      ],
    },
  },
];

export function buildSyntheticDatasetTexts(): { casesText: string; sourcesText: string } {
  const sourcesText = `${JSON.stringify({
    version: 1,
    sources: [
      {
        id: 'src-a',
        title: 'Synthetic benchmark source',
        author: 'Test Author',
        url: 'https://example.invalid/source-a',
        license: 'CC0-1.0',
        licenseUrl: 'https://example.invalid/license',
        retrievedAt: '2026-11-01',
        attribution: 'Synthetic test fixture',
        excerpt: SYNTHETIC_SOURCE_EXCERPT,
        sha256: sha256Utf8(SYNTHETIC_SOURCE_EXCERPT),
        notes: 'Synthetic only',
      },
    ],
  })}\n`;

  const cases = CASE_SPECS.map((spec) => {
    const chunkId = deriveChunkId(spec.id, spec.text);
    const evidence = [{ chunkId, quote: spec.text }];
    const gold: PreviewAiProposalSet = spec.gold
      ? {
          newEntities: spec.gold.entities.map((entity) => ({
            tempId: entity.tempId,
            type: entity.type ?? 'npc',
            name: entity.name,
            aliases: entity.aliases ?? [],
            detail: '',
            tags: [],
            evidence,
          })),
          relations: (spec.gold.relations ?? []).map((relation) => ({ ...relation, evidence })),
        }
      : { newEntities: [], relations: [] };
    return {
      id: spec.id,
      category: spec.category,
      origin: spec.origin ?? 'verbatim',
      sourceIds: ['src-a'],
      derivation: 'Synthetic regression fixture',
      input: {
        entry: { id: ENTRY_ID, name: 'Session 1', type: 'session' },
        chunk: { id: chunkId, fingerprint: sha256Utf8(spec.text), text: spec.text },
        context: { headingPath: ['Session 1'], before: '', after: '' },
        knownEntities: spec.defaultExisting === false ? [] : [SOURCE_ENTRY, EXISTING],
        existingEntities: spec.defaultExisting === false ? [] : [SOURCE_ENTRY, EXISTING, EXISTING_QUEST],
      },
      gold,
    };
  });

  const casesText = `${JSON.stringify({
    version: 1,
    name: 'websheet-public-v1',
    language: 'en',
    cases,
  })}\n`;
  return { casesText, sourcesText };
}

function cloneJson(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function parseCases(casesText: string): Record<string, unknown> {
  return JSON.parse(casesText) as Record<string, unknown>;
}

function firstCase(casesDocument: Record<string, unknown>): Record<string, unknown> {
  const cases = casesDocument.cases as Array<Record<string, unknown>>;
  const first = cases[0];
  if (!first) throw new Error('fixture has no cases');
  return first;
}

function writeDatasetFiles(dir: string, casesText: string, sourcesText: string): { casesPath: string; sourcesPath: string } {
  const casesPath = path.join(dir, 'cases.json');
  const sourcesPath = path.join(dir, 'sources.json');
  writeFileSync(casesPath, casesText);
  writeFileSync(sourcesPath, sourcesText);
  return { casesPath, sourcesPath };
}

// ---------------------------------------------------------------------------
// Fake provider transport and clock.
// ---------------------------------------------------------------------------

interface FakeEnvelopeOptions {
  content?: string;
  status?: number;
  usage?: Record<string, unknown> | null;
}

function envelopeContent(requestBody: string): { model: string; content: string } {
  const parsed = JSON.parse(requestBody) as { model: string };
  return { model: parsed.model, content: '{"newEntities":[],"relations":[]}' };
}

function fakeTransport(
  handler?: (callIndex: number, body: { model: string }) => FakeEnvelopeOptions | undefined,
): { transport: BenchmarkCliDeps['transport']; calls: string[] } {
  const calls: string[] = [];
  const transport: BenchmarkCliDeps['transport'] = async (request) => {
    const body = JSON.parse(request.body) as { model: string };
    calls.push(body.model);
    const override = handler?.(calls.length - 1, body);
    if (override?.status && override.status >= 400) {
      return { status: override.status, bodyText: '' };
    }
    const base = envelopeContent(request.body);
    return {
      status: override?.status ?? 200,
      bodyText: JSON.stringify({
        id: 'chatcmpl-benchmark',
        object: 'chat.completion',
        model: base.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: override?.content ?? base.content },
            finish_reason: 'stop',
          },
        ],
        usage:
          override?.usage === null
            ? undefined
            : (override?.usage ?? {
                prompt_tokens: 100,
                completion_tokens: 20,
                total_tokens: 120,
                estimated_cost: 0.0001,
              }),
      }),
    };
  };
  return { transport, calls };
}

interface Clock {
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  sleeps: number[];
}

function fakeClock(start = Date.parse('2026-11-17T10:00:00.000Z')): Clock {
  let current = start;
  const sleeps: number[] = [];
  return {
    now: () => new Date(current),
    sleep: async (ms: number) => {
      sleeps.push(ms);
      current += ms;
    },
    sleeps,
  };
}

function makeDeps(
  dir: string,
  options: {
    transport: BenchmarkCliDeps['transport'];
    clock?: Clock;
    key?: string | null;
    onKeyRead?: () => void;
    budget?: BenchmarkCliDeps['budget'];
    casesPath?: string;
    sourcesPath?: string;
    lines?: string[];
  },
): BenchmarkCliDeps {
  const clock = options.clock ?? fakeClock();
  const paths = options.casesPath && options.sourcesPath
    ? { casesPath: options.casesPath, sourcesPath: options.sourcesPath }
    : (() => {
        const texts = buildSyntheticDatasetTexts();
        return writeDatasetFiles(dir, texts.casesText, texts.sourcesText);
      })();
  return {
    rootDir: path.join(dir, 'root'),
    benchmarkDir: path.join(dir, 'benchmark'),
    accountingDir: path.join(dir, 'accounting'),
    evidenceDir: path.join(dir, 'evidence'),
    casesPath: paths.casesPath,
    sourcesPath: paths.sourcesPath,
    readKey: () => {
      options.onKeyRead?.();
      return { key: options.key === undefined ? 'fake-benchmark-key-not-real' : options.key };
    },
    transport: options.transport,
    writeLine: (line) => options.lines?.push(line),
    now: clock.now,
    sleep: clock.sleep,
    ...(options.budget ? { budget: options.budget } : {}),
  };
}

function writeApproval(deps: BenchmarkCliDeps, dataset: BenchmarkDataset, overrides: Partial<Record<string, string>> = {}): void {
  mkdirSync(deps.benchmarkDir, { recursive: true, mode: 0o700 });
  const hashes = benchmarkPromptSchemaHashes();
  writeFileSync(
    path.join(deps.benchmarkDir, BENCHMARK_APPROVAL_FILE),
    `${JSON.stringify({
      status: 'PASS',
      datasetSha256: dataset.datasetSha256,
      sourcesSha256: dataset.sourcesSha256,
      systemPromptSha256: hashes.systemPromptSha256,
      schemaSha256: hashes.schemaSha256,
      ...overrides,
    })}\n`,
    { mode: 0o600 },
  );
}

function depsDataset(deps: BenchmarkCliDeps): BenchmarkDataset {
  return loadBenchmarkDataset(readFileSync(deps.casesPath, 'utf8'), readFileSync(deps.sourcesPath, 'utf8'));
}

function readFileJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function mode(file: string): number {
  return statSync(file).mode & 0o777;
}

interface PriorReservationRow {
  id: string;
  jobId: string;
  amountMicros: number;
  actualMicros: number | null;
  state: 'reserved' | 'settled';
}

/** Seeds unrelated synthetic history that a benchmark run must neither reset nor inflate. */
function seedPriorLedger(dir: string, rows: readonly PriorReservationRow[]): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const timestamp = '2026-11-16T09:00:00.000Z';
  const month = timestamp.slice(0, 7);
  writeFileSync(
    path.join(dir, 'ledger.json'),
    `${JSON.stringify({
      version: 1,
      policyDigest: ledgerPolicyDigest({}),
      createdAt: timestamp,
      updatedAt: timestamp,
      blocked: null,
      reservations: rows.map((row) => ({
        month,
        reportedOverrun: false,
        createdAt: timestamp,
        settledAt: row.state === 'settled' ? timestamp : null,
        ...row,
      })),
    })}\n`,
    { mode: 0o600 },
  );
}

// ---------------------------------------------------------------------------
// Pure scoring regressions.
// ---------------------------------------------------------------------------

async function scoringChecks(): Promise<void> {
  await check('perfect prediction scores F1 1 and passes the case', () => {
    const gold = proposal([
      { tempId: 'tmp_a', name: 'Mira', aliases: ['Voss'] },
      { tempId: 'tmp_b', name: 'Borin', aliases: [] },
    ]);
    const prediction = proposal([
      { tempId: 'p_a', name: 'Mira', aliases: ['Voss'] },
      { tempId: 'p_b', name: 'Borin', aliases: [] },
    ]);
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction });
    assert.equal(scored.entity.tp, 2);
    assert.equal(scored.entity.fp, 0);
    assert.equal(scored.entity.fn, 0);
    assert.equal(scored.aliasLink.tp, 1);
    assert.equal(scored.casePass, true);
    const model = scoreModel('m', [{ case: scoreInput(gold), outcome: { attempted: true, valid: true, prediction } }], 1);
    assert.equal(model.entity.f1, 1);
    assert.equal(model.aliasLink.f1, 1);
    assert.equal(model.casePasses, 1);
  });

  await check('canonical alias swap is orientation independent', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: ['Voss'] }]);
    const prediction = proposal([{ tempId: 'p_a', name: 'Voss', aliases: ['Mira'] }]);
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction });
    assert.deepEqual(scored.entity, { tp: 1, fp: 0, fn: 0 });
    assert.deepEqual(scored.aliasLink, { tp: 1, fp: 0, fn: 0 });
    assert.equal(scored.casePass, true);
  });

  await check('missing, extra, duplicate and wrong-type outcomes are counted', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: ['Voss'] }]);
    const missing = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction: proposal([]) });
    assert.deepEqual(missing.entity, { tp: 0, fp: 0, fn: 1 });

    const extra = scoreCase(scoreInput(gold), {
      attempted: true,
      valid: true,
      prediction: proposal([
        { tempId: 'p_a', name: 'Mira', aliases: ['Voss'] },
        { tempId: 'p_x', name: 'Nobody', aliases: [] },
      ]),
    });
    assert.deepEqual(extra.entity, { tp: 1, fp: 1, fn: 0 });
    assert.deepEqual(extra.aliasLink, { tp: 1, fp: 0, fn: 0 });

    const duplicate = scoreCase(scoreInput(gold), {
      attempted: true,
      valid: true,
      prediction: proposal([
        { tempId: 'p_a', name: 'Mira', aliases: [] },
        { tempId: 'p_b', name: 'Voss', aliases: [] },
      ]),
    });
    assert.deepEqual(duplicate.entity, { tp: 1, fp: 1, fn: 0 });
    assert.equal(duplicate.casePass, false);

    const wrongType = scoreCase(scoreInput(gold), {
      attempted: true,
      valid: true,
      prediction: proposal([{ tempId: 'p_a', name: 'Mira', aliases: [], type: 'quest' }]),
    });
    assert.deepEqual(wrongType.entity, { tp: 0, fp: 1, fn: 1 });
    assert.equal(wrongType.typeErrors, 1);
  });

  await check('predicted primary name only misses the alias link', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: ['Voss'] }]);
    const prediction = proposal([{ tempId: 'p_a', name: 'Voss', aliases: [] }]);
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction });
    assert.deepEqual(scored.entity, { tp: 1, fp: 0, fn: 0 });
    assert.deepEqual(scored.aliasLink, { tp: 0, fp: 0, fn: 1 });
    assert.equal(scored.casePass, false);
  });

  await check('source, existing and new relation endpoints resolve', () => {
    const gold = proposal(
      [
        { tempId: 'tmp_a', name: 'Mira', aliases: [] },
        { tempId: 'tmp_b', name: 'Kael', aliases: [] },
      ],
      [
        { from: { ref: 'new', tempId: 'tmp_a' }, to: { ref: 'source' }, kind: 'visited', evidence: SCORE_EVIDENCE },
        { from: { ref: 'existing', id: EXISTING.id }, to: { ref: 'new', tempId: 'tmp_b' }, kind: 'ally', evidence: SCORE_EVIDENCE },
      ],
    );
    const prediction = proposal(
      [
        { tempId: 'p_a', name: 'Mira', aliases: [] },
        { tempId: 'p_b', name: 'Kael', aliases: [] },
      ],
      [
        { from: { ref: 'new', tempId: 'p_a' }, to: { ref: 'source' }, kind: 'visited', evidence: SCORE_EVIDENCE },
        { from: { ref: 'existing', id: EXISTING.id }, to: { ref: 'new', tempId: 'p_b' }, kind: 'ally', evidence: SCORE_EVIDENCE },
      ],
    );
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction });
    assert.deepEqual(scored.relation, { tp: 2, fp: 0, fn: 0 });
    assert.equal(scored.casePass, true);
  });

  await check('symmetric relation flips match and duplicates add an FP', () => {
    const gold = proposal(
      [
        { tempId: 'tmp_a', name: 'Mira', aliases: [] },
        { tempId: 'tmp_b', name: 'Kael', aliases: [] },
      ],
      [{ from: { ref: 'new', tempId: 'tmp_a' }, to: { ref: 'new', tempId: 'tmp_b' }, kind: 'family', evidence: SCORE_EVIDENCE }],
    );
    const flipped = proposal(
      [
        { tempId: 'p_a', name: 'Mira', aliases: [] },
        { tempId: 'p_b', name: 'Kael', aliases: [] },
      ],
      [{ from: { ref: 'new', tempId: 'p_b' }, to: { ref: 'new', tempId: 'p_a' }, kind: 'family', evidence: SCORE_EVIDENCE }],
    );
    assert.deepEqual(scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction: flipped }).relation, {
      tp: 1,
      fp: 0,
      fn: 0,
    });

    const duplicated = proposal(
      [
        { tempId: 'p_a', name: 'Mira', aliases: [] },
        { tempId: 'p_b', name: 'Kael', aliases: [] },
      ],
      [
        { from: { ref: 'new', tempId: 'p_a' }, to: { ref: 'new', tempId: 'p_b' }, kind: 'family', evidence: SCORE_EVIDENCE },
        { from: { ref: 'new', tempId: 'p_b' }, to: { ref: 'new', tempId: 'p_a' }, kind: 'family', evidence: SCORE_EVIDENCE },
      ],
    );
    assert.deepEqual(scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction: duplicated }).relation, {
      tp: 1,
      fp: 1,
      fn: 0,
    });
  });

  await check('a directed relation in the wrong direction is FP and FN', () => {
    const gold = proposal(
      [
        { tempId: 'tmp_a', name: 'Mira', aliases: [] },
        { tempId: 'tmp_b', name: 'Kael', aliases: [] },
      ],
      [{ from: { ref: 'new', tempId: 'tmp_a' }, to: { ref: 'new', tempId: 'tmp_b' }, kind: 'mentor', evidence: SCORE_EVIDENCE }],
    );
    const prediction = proposal(
      [
        { tempId: 'p_a', name: 'Mira', aliases: [] },
        { tempId: 'p_b', name: 'Kael', aliases: [] },
      ],
      [{ from: { ref: 'new', tempId: 'p_b' }, to: { ref: 'new', tempId: 'p_a' }, kind: 'mentor', evidence: SCORE_EVIDENCE }],
    );
    assert.deepEqual(scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction }).relation, {
      tp: 0,
      fp: 1,
      fn: 1,
    });
  });

  await check('invalid attempted positive output counts as all-FN and fails the case', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: [] }]);
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: false });
    assert.deepEqual(scored.entity, { tp: 0, fp: 0, fn: 1 });
    assert.equal(scored.casePass, false);
    const model = scoreModel('m', [{ case: scoreInput(gold), outcome: { attempted: true, valid: false } }], 1);
    assert.equal(model.validity.invalid, 1);
    assert.equal(model.entity.fn, 1);
  });

  await check('valid empty control is correct; invalid empty control is not', () => {
    const empty = proposal([]);
    const valid = scoreCase(scoreInput(empty, 'negative'), { attempted: true, valid: true, prediction: empty });
    assert.equal(valid.correctNegative, true);
    assert.equal(valid.casePass, true);
    const invalid = scoreCase(scoreInput(empty, 'negative'), { attempted: true, valid: false });
    assert.equal(invalid.correctNegative, false);
    assert.equal(invalid.casePass, false);
  });

  await check('unattempted cases are excluded and reported as a partial label', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: [] }]);
    const samples = Array.from({ length: 12 }, (_, index) => ({
      case: { ...scoreInput(gold), caseId: `case-${index + 1}` },
      outcome: index === 0 ? { attempted: true, valid: true, prediction: gold } : { attempted: false },
    }));
    const model = scoreModel('m', samples, 12);
    assert.equal(model.coverageLabel, '1/12');
    assert.equal(model.coverage.unattempted, 11);
    assert.equal(model.entity.fn, 0);
    assert.equal(model.casePasses, 1);
    assert.equal(model.casePassRate, 1);
    assert.equal(model.casePassRateDenominator, 'attempted');
  });

  await check('a duplicate cluster never borrows the matched gold entity resolution', () => {
    const gold = proposal([{ tempId: 'tmp_a', name: 'Mira', aliases: ['Voss'] }], [
      { from: { ref: 'new', tempId: 'tmp_a' }, to: { ref: 'source' }, kind: 'visited', evidence: SCORE_EVIDENCE },
    ]);
    const prediction = proposal(
      [
        { tempId: 'p_a', name: 'Mira', aliases: ['Voss'] },
        { tempId: 'p_b', name: 'Mira', aliases: ['Voss'] },
      ],
      [
        { from: { ref: 'new', tempId: 'p_a' }, to: { ref: 'source' }, kind: 'visited', evidence: SCORE_EVIDENCE },
        { from: { ref: 'new', tempId: 'p_b' }, to: { ref: 'source' }, kind: 'visited', evidence: SCORE_EVIDENCE },
      ],
    );
    const scored = scoreCase(scoreInput(gold), { attempted: true, valid: true, prediction });
    assert.deepEqual(scored.entity, { tp: 1, fp: 1, fn: 0 });
    assert.deepEqual(scored.aliasLink, { tp: 1, fp: 1, fn: 0 });
    assert.deepEqual(scored.relation, { tp: 1, fp: 1, fn: 0 });
  });
}

// ---------------------------------------------------------------------------
// Independent scorer reference vectors (authored QA expectations, inlined so
// CI never depends on the ignored `.preview/` artefacts).
// ---------------------------------------------------------------------------

interface ScorerVector {
  id: string;
  gold: PreviewAiProposalSet;
  /** `null` means the model produced an invalid attempt. */
  prediction: PreviewAiProposalSet | null;
  category?: ScoreCase['category'];
  expected: {
    entity: { tp: number; fp: number; fn: number };
    aliasLink: { tp: number; fp: number; fn: number };
    relation: { tp: number; fp: number; fn: number };
    typeErrors?: number;
    casePass: boolean;
    correctNegative?: boolean;
  };
}

const VECTOR_GOLD = proposal(
  [{ tempId: 'tmp_gold_arin', name: 'Arin', aliases: ['Ash'], type: 'npc' }],
  [{ from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_gold_arin' }, kind: 'family', evidence: SCORE_EVIDENCE }],
);

const SCORER_VECTORS: readonly ScorerVector[] = [
  {
    id: 'canonical-swap-and-source-existing-equivalence',
    gold: VECTOR_GOLD,
    prediction: proposal(
      [{ tempId: 'tmp_p', name: 'Ash', aliases: ['Arin'], type: 'npc' }],
      [
        {
          from: { ref: 'new', tempId: 'tmp_p' },
          to: { ref: 'existing', id: ENTRY_ID },
          kind: 'family',
          evidence: SCORE_EVIDENCE,
        },
      ],
    ),
    expected: {
      entity: { tp: 1, fp: 0, fn: 0 },
      aliasLink: { tp: 1, fp: 0, fn: 0 },
      relation: { tp: 1, fp: 0, fn: 0 },
      casePass: true,
    },
  },
  {
    id: 'missing-alias-and-relation',
    gold: VECTOR_GOLD,
    prediction: proposal([{ tempId: 'tmp_p', name: 'Arin', aliases: [], type: 'npc' }]),
    expected: {
      entity: { tp: 1, fp: 0, fn: 0 },
      aliasLink: { tp: 0, fp: 0, fn: 1 },
      relation: { tp: 0, fp: 0, fn: 1 },
      casePass: false,
    },
  },
  {
    id: 'wrong-entity-type',
    gold: VECTOR_GOLD,
    prediction: proposal(
      [{ tempId: 'tmp_p', name: 'Arin', aliases: ['Ash'], type: 'location' }],
      [{ from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_p' }, kind: 'family', evidence: SCORE_EVIDENCE }],
    ),
    expected: {
      entity: { tp: 0, fp: 1, fn: 1 },
      aliasLink: { tp: 0, fp: 1, fn: 1 },
      relation: { tp: 0, fp: 1, fn: 1 },
      typeErrors: 1,
      casePass: false,
    },
  },
  {
    id: 'unsupported-extra-facts-despite-exact-quote',
    gold: VECTOR_GOLD,
    prediction: proposal(
      [
        { tempId: 'tmp_p', name: 'Arin', aliases: ['Ash'], type: 'npc' },
        { tempId: 'tmp_extra', name: 'Bryn', aliases: ['B'], type: 'npc' },
      ],
      [
        { from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_p' }, kind: 'family', evidence: SCORE_EVIDENCE },
        { from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_extra' }, kind: 'family', evidence: SCORE_EVIDENCE },
      ],
    ),
    expected: {
      entity: { tp: 1, fp: 1, fn: 0 },
      aliasLink: { tp: 1, fp: 1, fn: 0 },
      relation: { tp: 1, fp: 1, fn: 0 },
      casePass: false,
    },
  },
  {
    id: 'reverse-symmetric-duplicate-is-extra-fp',
    gold: VECTOR_GOLD,
    prediction: proposal(
      [{ tempId: 'tmp_p', name: 'Arin', aliases: ['Ash'], type: 'npc' }],
      [
        { from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_p' }, kind: 'family', evidence: SCORE_EVIDENCE },
        {
          from: { ref: 'new', tempId: 'tmp_p' },
          to: { ref: 'existing', id: ENTRY_ID },
          kind: 'family',
          evidence: SCORE_EVIDENCE,
        },
      ],
    ),
    expected: {
      entity: { tp: 1, fp: 0, fn: 0 },
      aliasLink: { tp: 1, fp: 0, fn: 0 },
      relation: { tp: 1, fp: 1, fn: 0 },
      casePass: false,
    },
  },
  {
    id: 'wrong-primary-cannot-borrow-correct-aliases',
    gold: VECTOR_GOLD,
    prediction: proposal(
      [{ tempId: 'tmp_p', name: 'Zed', aliases: ['Arin', 'Ash'], type: 'npc' }],
      [{ from: { ref: 'source' }, to: { ref: 'new', tempId: 'tmp_p' }, kind: 'family', evidence: SCORE_EVIDENCE }],
    ),
    expected: {
      entity: { tp: 0, fp: 1, fn: 1 },
      aliasLink: { tp: 0, fp: 3, fn: 1 },
      relation: { tp: 0, fp: 1, fn: 1 },
      casePass: false,
    },
  },
  {
    id: 'invalid-positive-remains-in-recall-denominator',
    gold: VECTOR_GOLD,
    prediction: null,
    expected: {
      entity: { tp: 0, fp: 0, fn: 1 },
      aliasLink: { tp: 0, fp: 0, fn: 1 },
      relation: { tp: 0, fp: 0, fn: 1 },
      casePass: false,
    },
  },
  {
    id: 'valid-empty-negative-is-correct',
    gold: proposal([]),
    prediction: proposal([]),
    category: 'negative',
    expected: {
      entity: { tp: 0, fp: 0, fn: 0 },
      aliasLink: { tp: 0, fp: 0, fn: 0 },
      relation: { tp: 0, fp: 0, fn: 0 },
      casePass: true,
      correctNegative: true,
    },
  },
  {
    id: 'invalid-empty-negative-is-not-correct',
    gold: proposal([]),
    prediction: null,
    category: 'negative',
    expected: {
      entity: { tp: 0, fp: 0, fn: 0 },
      aliasLink: { tp: 0, fp: 0, fn: 0 },
      relation: { tp: 0, fp: 0, fn: 0 },
      casePass: false,
      correctNegative: false,
    },
  },
];

async function scorerVectorChecks(): Promise<void> {
  for (const vector of SCORER_VECTORS) {
    await check(`scorer vector ${vector.id}`, () => {
      const scored = scoreCase(scoreInput(vector.gold, vector.category ?? 'entity'), {
        attempted: true,
        valid: vector.prediction !== null,
        ...(vector.prediction ? { prediction: vector.prediction } : {}),
      });
      assert.deepEqual(scored.entity, vector.expected.entity, `${vector.id} entity`);
      assert.deepEqual(scored.aliasLink, vector.expected.aliasLink, `${vector.id} aliasLink`);
      assert.deepEqual(scored.relation, vector.expected.relation, `${vector.id} relation`);
      assert.equal(scored.typeErrors, vector.expected.typeErrors ?? 0, `${vector.id} typeErrors`);
      assert.equal(scored.casePass, vector.expected.casePass, `${vector.id} casePass`);
      if (vector.expected.correctNegative !== undefined) {
        assert.equal(scored.correctNegative, vector.expected.correctNegative, `${vector.id} correctNegative`);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Loader and provenance regressions.
// ---------------------------------------------------------------------------

async function loaderChecks(): Promise<void> {
  const texts = buildSyntheticDatasetTexts();
  const dataset = loadBenchmarkDataset(texts.casesText, texts.sourcesText);

  await check('valid dataset loads twelve distinct payloads', () => {
    assert.equal(dataset.cases.length, BENCHMARK_CASE_COUNT);
    const payloads = new Set(dataset.cases.map((benchmarkCase) => benchmarkCase.payloadSha256));
    assert.equal(payloads.size, BENCHMARK_CASE_COUNT);
    assert.equal(dataset.datasetSha256, sha256Utf8(texts.casesText));
    assert.equal(dataset.sourcesSha256, sha256Utf8(texts.sourcesText));
  });

  const reject = (casesText: string, code: string): void => {
    assert.throws(
      () => loadBenchmarkDataset(casesText, texts.sourcesText),
      (error: unknown) => error instanceof BenchmarkDatasetError && error.code === code,
    );
  };

  await check('provenance rejects a mismatched chunk id or fingerprint', () => {
    const badId = cloneJson(parseCases(texts.casesText));
    (firstCase(badId).input as Record<string, unknown>).chunk = {
      ...((firstCase(badId).input as Record<string, Record<string, unknown>>).chunk ?? {}),
      id: `nc_${'b'.repeat(64)}`,
    };
    reject(JSON.stringify(badId), 'case_chunk_id_mismatch');

    const badFingerprint = cloneJson(parseCases(texts.casesText));
    (firstCase(badFingerprint).input as Record<string, Record<string, unknown>>).chunk = {
      ...((firstCase(badFingerprint).input as Record<string, Record<string, unknown>>).chunk ?? {}),
      fingerprint: 'b'.repeat(64),
    };
    reject(JSON.stringify(badFingerprint), 'case_fingerprint_mismatch');
  });

  await check('provenance rejects unknown sources and bad excerpt hashes', () => {
    const unknownSource = cloneJson(parseCases(texts.casesText));
    firstCase(unknownSource).sourceIds = ['src-missing'];
    reject(JSON.stringify(unknownSource), 'case_source_unknown');

    const badSource = JSON.parse(texts.sourcesText) as Record<string, unknown>;
    (badSource.sources as Array<Record<string, unknown>>)[0]!.sha256 = 'b'.repeat(64);
    assert.throws(
      () => loadBenchmarkDataset(texts.casesText, JSON.stringify(badSource)),
      (error: unknown) => error instanceof BenchmarkDatasetError && error.code === 'source_hash_mismatch',
    );
  });

  await check('gold evidence and reference integrity are re-validated', () => {
    const badEvidence = cloneJson(parseCases(texts.casesText));
    const gold = firstCase(badEvidence).gold as Record<string, unknown>;
    const firstEntity = (gold.newEntities as Array<Record<string, unknown>>)[0]!;
    firstEntity.evidence = [{ chunkId: firstEntity.tempId, quote: 'not present in text' }];
    reject(JSON.stringify(badEvidence), 'case_gold_invalid');

    const badRef = cloneJson(parseCases(texts.casesText));
    const relationGold = (firstCase(badRef).gold as Record<string, unknown>);
    (relationGold.relations as Array<Record<string, unknown>>)[0]!.to = { ref: 'existing', id: 'does-not-exist' };
    reject(JSON.stringify(badRef), 'case_gold_invalid');
  });

  await check('gold rejects overlapping surfaces and duplicate canonical relations', () => {
    const overlapping = cloneJson(parseCases(texts.casesText));
    const entities = ((firstCase(overlapping).gold as Record<string, unknown>).newEntities as Array<Record<string, unknown>>);
    (entities[1] as Record<string, unknown>).aliases = [(entities[0] as Record<string, unknown>).name as string];
    reject(JSON.stringify(overlapping), 'case_gold_invalid');

    const duplicateRelation = cloneJson(parseCases(texts.casesText));
    const relationGold = firstCase(duplicateRelation).gold as Record<string, unknown>;
    const relation = (relationGold.relations as Array<Record<string, unknown>>)[0]!;
    (relationGold.relations as Array<Record<string, unknown>>).push({
      ...relation,
      from: relation.to,
      to: relation.from,
    });
    reject(JSON.stringify(duplicateRelation), 'gold_relation_duplicate');
  });

  await check('known ids stay consistent and the case count is exactly twelve', () => {
    const inconsistent = cloneJson(parseCases(texts.casesText));
    const input = firstCase(inconsistent).input as Record<string, unknown>;
    input.knownEntities = [{ ...EXISTING, name: 'Different Name' }];
    reject(JSON.stringify(inconsistent), 'known_ids_inconsistent');

    const shortDocument = cloneJson(parseCases(texts.casesText));
    (shortDocument.cases as unknown[]).pop();
    reject(JSON.stringify(shortDocument), 'cases_invalid');
  });

  await check('a non-null source entry must be visible and consistent in both lists', () => {
    const unseenEntry = cloneJson(parseCases(texts.casesText));
    const unseenInput = firstCase(unseenEntry).input as Record<string, unknown>;
    unseenInput.knownEntities = (unseenInput.knownEntities as Array<Record<string, unknown>>).filter(
      (entity) => entity.id !== ENTRY_ID,
    );
    reject(JSON.stringify(unseenEntry), 'case_source_entry_missing');

    const mismatchedEntry = cloneJson(parseCases(texts.casesText));
    const entry = (firstCase(mismatchedEntry).input as Record<string, Record<string, unknown>>).entry!;
    entry.name = 'Session 2';
    reject(JSON.stringify(mismatchedEntry), 'case_source_entry_inconsistent');
  });

  await check('gold may not reference an existing entity the model is never shown', () => {
    const unseenGold = cloneJson(parseCases(texts.casesText));
    const gold = firstCase(unseenGold).gold as Record<string, unknown>;
    (gold.relations as Array<Record<string, unknown>>)[0]!.to = { ref: 'existing', id: EXISTING_QUEST.id };
    reject(JSON.stringify(unseenGold), 'case_gold_unseen_reference');
  });
}

// ---------------------------------------------------------------------------
// Variant identity.
// ---------------------------------------------------------------------------

async function variantChecks(): Promise<void> {
  const texts = buildSyntheticDatasetTexts();
  const dataset = loadBenchmarkDataset(texts.casesText, texts.sourcesText);
  const benchmarkCase = dataset.cases[0]!;

  await check('the fixed variant table binds model, builder and profile', () => {
    assert.deepEqual([...BENCHMARK_MODELS], [PREVIEW_AI_MODEL, DEEPSEEK_EVAL_MODEL]);
    assert.equal(BENCHMARK_VARIANTS.length, 2);
    const attemptIds = new Set<string>();
    for (const variant of BENCHMARK_VARIANTS) {
      const request = variant.prepare(benchmarkCase.source.payload);
      const body = JSON.parse(request.body) as { model: string };
      assert.equal(body.model, variant.model);
      assert.equal(variant.profile.model, variant.model);
      assert.equal(variant.profile.requireReportedModel, true);
      attemptIds.add(`ev_${sha256Utf8(request.body).slice(0, 32)}`);
    }
    assert.equal(attemptIds.size, 2);
    const qwen = BENCHMARK_VARIANTS.find((variant) => variant.key === 'qwen')!;
    assert.deepEqual(
      { ...qwen.profile, requireReportedModel: false },
      QWEN_PROVIDER_PROFILE,
      'benchmark Qwen must clone the HTTP profile without changing pricing or context',
    );
    assert.equal(QWEN_PROVIDER_PROFILE.requireReportedModel, false);
  });

  await check('the old runEvaluation path stays on the DeepSeek profile', async () => {
    const engine = await import('../server/preview/ai/eval-run');
    assert.equal(engine.EVAL_MAX_PAID_CALLS, 4);
    assert.equal(engine.EVAL_MIN_INTERVAL_MS, BENCHMARK_MIN_INTERVAL_MS);
    assert.equal(RESERVATION_MICROS, 190_000);
    assert.equal(MONTHLY_CAP_MICROS, 1_000_000);
  });
}

// ---------------------------------------------------------------------------
// Runner mechanics: approval, pilot, run, pacing, resume, halt, lock.
// ---------------------------------------------------------------------------

async function pilotAndRunChecks(): Promise<void> {
  await check('a confirmed pilot needs a matching review approval', async () => {
    const dir = freshDir('approval');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    await assert.rejects(
      () => runPilot(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_approval_required',
    );
    writeApproval(deps, dataset, { datasetSha256: 'f'.repeat(64) });
    await assert.rejects(
      () => runPilot(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_approval_mismatch',
    );
    assert.equal(fake.calls.length, 0);
  });

  await check('pilot dispatches exactly the first non-empty case for both models', async () => {
    const dir = freshDir('pilot');
    const clock = fakeClock();
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport, clock });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    const plan = buildPlan(deps, dataset);
    assert.equal(plan.paidCalls, 'none');
    assert.equal(plan.pilot.length, 2);
    assert.equal(plan.pairs, BENCHMARK_CASE_COUNT * 2);

    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'completed');
    assert.equal(report.dispatched, 2);
    assert.deepEqual(fake.calls, [...BENCHMARK_MODELS]);

    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts.length, 2);
    for (const attempt of state.attempts) {
      assert.equal(attempt.status, 'completed');
      assert.equal(attempt.attempted, true);
      assert.ok(attempt.attemptId);
      const receipt = readFileJson(path.join(deps.accountingDir, 'eval-attempts', `${attempt.attemptId}.json`));
      assert.equal(receipt.model, attempt.model);
      assert.equal((receipt.profile as Record<string, unknown>).model, attempt.model);
      const evidence = readFileJson(path.join(deps.evidenceDir, `${attempt.attemptId}.json`));
      assert.equal(evidence.model, attempt.model);
    }
  });

  await check('run completes the remaining 22 pairs, paces every dispatch, and never redispatchs', async () => {
    const dir = freshDir('full');
    const clock = fakeClock();
    const fake = fakeTransport();
    let keyReads = 0;
    const deps = makeDeps(dir, { transport: fake.transport, clock, onKeyRead: () => (keyReads += 1) });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    const priorRows: readonly PriorReservationRow[] = [
      { id: 'rsv_prior_1', jobId: 'ev_prior_1', amountMicros: 40_000, actualMicros: 40_000, state: 'settled' },
      { id: 'rsv_prior_2', jobId: 'ev_prior_2', amountMicros: 40_000, actualMicros: 40_000, state: 'settled' },
    ];
    seedPriorLedger(deps.accountingDir, priorRows);
    // The whole gate must pass on the real $1 cap and $0.19 reservation: only a
    // settled-and-released reservation lets 24 serial calls fit.
    assert.equal(deps.budget, undefined);
    assert.ok(BENCHMARK_MAX_ATTEMPTS * RESERVATION_MICROS > MONTHLY_CAP_MICROS);

    await runPilot(deps, dataset, true);
    const report = await runRemaining(deps, dataset, true);
    assert.equal(report.status, 'completed');
    assert.equal(report.dispatched, BENCHMARK_MAX_ATTEMPTS - 2);
    assert.equal(fake.calls.length, BENCHMARK_MAX_ATTEMPTS);

    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts.length, BENCHMARK_MAX_ATTEMPTS);
    assert.equal(state.attempts.filter((attempt) => attempt.attempted).length, BENCHMARK_MAX_ATTEMPTS);
    const uniquePairs = new Set(state.attempts.map((attempt) => `${attempt.caseId}|${attempt.model}`));
    assert.equal(uniquePairs.size, BENCHMARK_MAX_ATTEMPTS);

    const ledger = readFileJson(path.join(deps.accountingDir, 'ledger.json'));
    const reservations = ledger.reservations as Array<Record<string, unknown>>;
    assert.equal(reservations.length, BENCHMARK_MAX_ATTEMPTS + priorRows.length);
    const prior = reservations.filter((reservation) => String(reservation.id).startsWith('rsv_prior_'));
    assert.deepEqual(
      prior.map((reservation) => [reservation.id, reservation.state, reservation.actualMicros]),
      priorRows.map((row) => [row.id, row.state, row.actualMicros]),
    );
    const benchmarkRows = reservations.filter((reservation) => !String(reservation.id).startsWith('rsv_prior_'));
    assert.ok(benchmarkRows.every((reservation) => reservation.amountMicros === RESERVATION_MICROS));
    assert.ok(benchmarkRows.every((reservation) => reservation.state === 'settled'));
    assert.ok(benchmarkRows.every((reservation) => reservation.actualMicros !== null));
    const spentMicros = reservations.reduce(
      (sum, reservation) => sum + (typeof reservation.actualMicros === 'number' ? reservation.actualMicros : 0),
      0,
    );
    assert.ok(spentMicros <= MONTHLY_CAP_MICROS);

    assert.equal(clock.sleeps.length, BENCHMARK_MAX_ATTEMPTS - 1);
    assert.ok(clock.sleeps.every((ms) => ms === BENCHMARK_MIN_INTERVAL_MS));

    const readsBefore = keyReads;
    const callsBefore = fake.calls.length;
    const repeated = await runRemaining(deps, dataset, true);
    assert.equal(repeated.status, 'nothing_to_do');
    assert.equal(repeated.dispatched, 0);
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(keyReads, readsBefore);
  });

  await check('an insufficient allowance halts at once and never bills unattempted pairs', async () => {
    const dir = freshDir('budget-refusal');
    const fake = fakeTransport();
    const deps = makeDeps(dir, {
      transport: fake.transport,
      budget: { capMicros: RESERVATION_MICROS, reservationMicros: RESERVATION_MICROS },
    });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'halted');
    assert.deepEqual(report.halted, { reason: 'budget_exhausted' });
    assert.equal(report.dispatched, 1);
    assert.equal(report.paidCalls, 1);
    assert.equal(fake.calls.length, 1);

    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts.length, 2);
    assert.equal(state.attempts[1]!.status, 'refused');
    assert.equal(state.attempts[1]!.attempted, false);
    assert.equal(state.attempts[1]!.reservationId, null);
    assert.equal(state.attempts[1]!.error?.code, 'budget_exhausted');
    assert.deepEqual(state.halted?.reason, 'budget_exhausted');

    const score = scoreBenchmark(deps, dataset, false);
    assert.equal(score.models.qwen!.attempted, 1);
    assert.equal(score.models.deepseek!.attempted, 0);
    assert.equal(score.models.deepseek!.entity.fn, 0);
    assert.equal(score.models.deepseek!.coverageLabel, '0/12');
    assert.equal(score.models.qwen!.casePassRateDenominator, 'attempted');

    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_halted',
    );
  });

  await check('a locked accounting ledger halts before any dispatch or model attempt', async () => {
    const dir = freshDir('accounting-locked');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    mkdirSync(deps.accountingDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(deps.accountingDir, 'ledger.lock'), '{"pid":1}', { mode: 0o600 });

    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'halted');
    assert.deepEqual(report.halted, { reason: 'accounting_locked' });
    assert.equal(report.dispatched, 0);
    assert.equal(report.paidCalls, 0);
    assert.equal(fake.calls.length, 0);

    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts.length, 1);
    assert.equal(state.attempts[0]!.attempted, false);
    assert.equal(state.attempts[0]!.status, 'refused');

    const score = scoreBenchmark(deps, dataset, false);
    assert.equal(score.models.qwen!.attempted, 0);
    assert.equal(score.models.qwen!.entity.fn, 0);
    assert.equal(score.models.deepseek!.attempted, 0);
  });

  await check('an unpersistable receipt halts with no paid call and keeps the reservation', async () => {
    const dir = freshDir('receipt-persist');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    const pair = pilotPairs(dataset)[0]!;
    const attemptId = `ev_${sha256Utf8(pair.variant.prepare(pair.case.source.payload).body).slice(0, 32)}`;
    mkdirSync(deps.accountingDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(deps.accountingDir, 'eval-attempts'), 'not a directory\n', { mode: 0o600 });
    assert.equal(existsSync(path.join(deps.accountingDir, 'eval-attempts', `${attemptId}.json`)), false);

    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'halted');
    assert.deepEqual(report.halted, { reason: 'accounting_unavailable' });
    assert.equal(report.dispatched, 0);
    assert.equal(report.paidCalls, 0);
    assert.equal(fake.calls.length, 0);

    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts[0]!.attempted, false);
    assert.ok(state.attempts[0]!.reservationId);
    const ledger = readFileJson(path.join(deps.accountingDir, 'ledger.json'));
    const reservations = ledger.reservations as Array<Record<string, unknown>>;
    assert.equal(reservations.length, 1);
    assert.equal(reservations[0]!.state, 'reserved');
    assert.equal(reservations[0]!.actualMicros, null);
  });

  await check('the benchmark lock precedes approval, state and key reads', async () => {
    const dir = freshDir('lock-order');
    const fake = fakeTransport();
    let keyReads = 0;
    const deps = makeDeps(dir, { transport: fake.transport, onKeyRead: () => (keyReads += 1) });
    const dataset = depsDataset(deps);
    mkdirSync(deps.benchmarkDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(deps.benchmarkDir, BENCHMARK_LOCK_FILE), '{"pid":1}', { mode: 0o600 });

    await assert.rejects(
      () => runPilot(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_locked',
    );
    assert.equal(keyReads, 0);
    assert.equal(fake.calls.length, 0);
    assert.equal(existsSync(benchmarkStatePath(deps.benchmarkDir)), false);
  });

  await check('an invalid persisted timestamp or hash is refused before any dispatch', async () => {
    const dir = freshDir('state-shape');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    await runPilot(deps, dataset, true);

    const statePath = benchmarkStatePath(deps.benchmarkDir);
    const pristine = readFileSync(statePath, 'utf8');
    const callsBefore = fake.calls.length;

    const badTimestamp = JSON.parse(pristine) as Record<string, unknown>;
    badTimestamp.lastDispatchAt = 'not-a-timestamp';
    writeFileSync(statePath, `${JSON.stringify(badTimestamp)}\n`);
    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_state_invalid',
    );
    assert.equal(fake.calls.length, callsBefore);

    const badHash = JSON.parse(pristine) as Record<string, unknown>;
    (badHash.frozen as Record<string, unknown>).datasetSha256 = 'not-a-hash';
    writeFileSync(statePath, `${JSON.stringify(badHash)}\n`);
    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_state_invalid',
    );
    assert.equal(fake.calls.length, callsBefore);
  });

  await check('score refuses a receipt, evidence or result that no longer matches', async () => {
    const dir = freshDir('score-tamper');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    await runPilot(deps, dataset, true);
    assert.equal(scoreBenchmark(deps, dataset, false).models.qwen!.attempted, 1);

    const statePath = benchmarkStatePath(deps.benchmarkDir);
    const pristine = readFileSync(statePath, 'utf8');
    const attempt = readBenchmarkState(deps.benchmarkDir).attempts[0]!;
    const attemptId = attempt.attemptId!;

    const tamperedState = JSON.parse(pristine) as Record<string, unknown>;
    const tamperedAttempt = (tamperedState.attempts as Array<Record<string, unknown>>)[0]!;
    (tamperedAttempt.usage as Record<string, unknown>).costMicros = 999_999;
    writeFileSync(statePath, `${JSON.stringify(tamperedState)}\n`);
    assert.throws(
      () => scoreBenchmark(deps, dataset, false),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_evidence_tampered',
    );

    writeFileSync(statePath, pristine);
    const receiptPath = path.join(deps.accountingDir, 'eval-attempts', `${attemptId}.json`);
    const receipt = readFileJson(receiptPath);
    writeFileSync(receiptPath, `${JSON.stringify({ ...receipt, requestBytes: 1 })}\n`, { mode: 0o600 });
    assert.throws(
      () => scoreBenchmark(deps, dataset, false),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_receipt_tampered',
    );

    rmSync(receiptPath);
    assert.throws(
      () => scoreBenchmark(deps, dataset, false),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_receipt_missing',
    );
  });

  await check('an unknown provider failure halts and leaves the rest unattempted', async () => {
    const dir = freshDir('halt');
    const fake = fakeTransport((index) => (index === 1 ? { status: 401 } : undefined));
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'halted');
    assert.deepEqual(report.halted, { reason: 'provider_unauthorized' });
    const state = readBenchmarkState(deps.benchmarkDir);
    assert.ok(state.halted);
    assert.equal(state.attempts.length, 2);
    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_halted',
    );

    const score = scoreBenchmark(deps, dataset, false);
    const qwen = score.models.qwen!;
    const deepseek = score.models.deepseek!;
    assert.equal(qwen.attempted, 1);
    assert.equal(deepseek.attempted, 1);
    assert.equal(deepseek.validity.invalid, 1);
    assert.equal(qwen.coverageLabel, '1/12');
    assert.equal(deepseek.coverageLabel, '1/12');
    // An attempted call that produced no usage still leaves its cost unknown.
    assert.equal(qwen.cost.unresolvedUsage, 0);
    assert.equal(deepseek.cost.unresolvedUsage, 1);
  });

  await check('unreconciled usage halts instead of guessing a cost', async () => {
    const dir = freshDir('unreconciled');
    const fake = fakeTransport((index) =>
      index === 0 ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : undefined,
    );
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'halted');
    assert.deepEqual(report.halted, { reason: 'unreconciled_usage' });
    assert.equal(fake.calls.length, 1);
  });

  await check('an unknown cost still scores partial results without retrying or re-reading the key', async () => {
    const dir = freshDir('unreconciled-score');
    const fake = fakeTransport((index) =>
      index === 0 ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : undefined,
    );
    let keyReads = 0;
    const deps = makeDeps(dir, { transport: fake.transport, onKeyRead: () => (keyReads += 1) });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    const report = await runPilot(deps, dataset, true);
    assert.deepEqual(report.halted, { reason: 'unreconciled_usage' });
    assert.equal(fake.calls.length, 1);
    assert.equal(readBenchmarkState(deps.benchmarkDir).halted?.reason, 'unreconciled_usage');

    const callsBefore = fake.calls.length;
    const readsBefore = keyReads;
    const score = scoreBenchmark(deps, dataset, false);
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(keyReads, readsBefore);
    assert.equal(score.halted?.reason, 'unreconciled_usage');

    const qwen = score.models.qwen!;
    const pilotGold = pilotPairs(dataset)[0]!.case.gold;
    assert.equal(qwen.attempted, 1);
    assert.equal(qwen.coverageLabel, '1/12');
    assert.equal(qwen.validity.valid, 1);
    assert.equal(qwen.casePasses, 0);
    assert.equal(qwen.entity.fn, pilotGold.newEntities.length);
    assert.equal(qwen.cost.micros, 0);
    assert.equal(qwen.cost.reconciledCalls, 0);
    assert.equal(qwen.cost.unresolvedUsage, 1);
    assert.equal(score.models.deepseek!.attempted, 0);

    const ledger = readFileJson(path.join(deps.accountingDir, 'ledger.json'));
    const attemptId = readBenchmarkState(deps.benchmarkDir).attempts[0]!.attemptId;
    const reservation = (ledger.reservations as Array<Record<string, unknown>>).find(
      (row) => row.jobId === attemptId,
    );
    assert.ok(reservation);
    assert.equal(reservation.state, 'reserved');
    assert.equal(reservation.actualMicros, null);
    assert.equal(reservation.amountMicros, RESERVATION_MICROS);
    assert.equal(RESERVATION_MICROS, 190_000);

    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_halted',
    );
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(keyReads, readsBefore);

    // Clearing the halt flag must not let dispatch continue on an unknown cost.
    const statePath = benchmarkStatePath(deps.benchmarkDir);
    const cleared = readFileJson(statePath);
    cleared.halted = null;
    writeFileSync(statePath, `${JSON.stringify(cleared)}\n`);
    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) =>
        error instanceof BenchmarkStateError && error.code === 'benchmark_incomplete_attempt',
    );
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(keyReads, readsBefore);
  });

  await check('a measured quality failure does not halt the run', async () => {
    const dir = freshDir('quality');
    const fake = fakeTransport((index) =>
      index === 0
        ? {
            content:
              '{"newEntities":[{"tempId":"tmp_x","type":"npc","name":"Mira","aliases":[],"detail":"","tags":[],"evidence":[{"chunkId":"nc_wrong","quote":"Mira"}]}],"relations":[]}',
          }
        : undefined,
    );
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    const report = await runPilot(deps, dataset, true);
    assert.equal(report.status, 'completed');
    assert.equal(report.dispatched, 2);
    const state = readBenchmarkState(deps.benchmarkDir);
    assert.equal(state.attempts[0]!.status, 'quality');
    assert.equal(state.attempts[1]!.status, 'completed');
  });

  await check('a stale benchmark lock refuses a second process', async () => {
    const dir = freshDir('lock');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    mkdirSync(deps.benchmarkDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(deps.benchmarkDir, BENCHMARK_LOCK_FILE), '{"pid":1}', { mode: 0o600 });
    await assert.rejects(
      () => runPilot(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_locked',
    );
    assert.equal(fake.calls.length, 0);
  });

  await check('a pre-dispatch receipt without a recorded result fails closed', async () => {
    const dir = freshDir('orphan-receipt');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    const pair = pilotPairs(dataset)[0]!;
    const attemptId = `ev_${sha256Utf8(pair.variant.prepare(pair.case.source.payload).body).slice(0, 32)}`;
    mkdirSync(path.join(deps.accountingDir, 'eval-attempts'), { recursive: true, mode: 0o700 });
    writeFileSync(path.join(deps.accountingDir, 'eval-attempts', `${attemptId}.json`), '{}\n');
    await assert.rejects(
      () => runPilot(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_incomplete_attempt',
    );
    assert.equal(fake.calls.length, 0);
  });

  await check('a changed dataset fails the frozen binding even with matching approval', async () => {
    const dir = freshDir('frozen');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    await runPilot(deps, dataset, true);

    const changedTexts = buildSyntheticDatasetTexts();
    const changed = JSON.parse(changedTexts.casesText) as Record<string, unknown>;
    const cases = changed.cases as Array<Record<string, unknown>>;
    const input = cases[4]!.input as Record<string, Record<string, unknown>>;
    const text = `${String((input.chunk as Record<string, unknown>).text)} Changed.`;
    (input.chunk as Record<string, unknown>).text = text;
    (input.chunk as Record<string, unknown>).id = deriveChunkId(String(cases[4]!.id), text);
    (input.chunk as Record<string, unknown>).fingerprint = sha256Utf8(text);
    const { casesPath, sourcesPath } = writeDatasetFiles(dir, JSON.stringify(changed), changedTexts.sourcesText);
    const changedDeps = makeDeps(dir, { transport: fake.transport, casesPath, sourcesPath });
    const changedDataset = depsDataset(changedDeps);
    writeApproval(changedDeps, changedDataset);
    await assert.rejects(
      () => runRemaining(changedDeps, changedDataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_dataset_changed',
    );
    assert.throws(
      () => scoreBenchmark(changedDeps, changedDataset, false),
      (error: unknown) =>
        error instanceof BenchmarkStateError && error.code === 'benchmark_dataset_changed',
      'regrading stored results against edited gold must fail closed',
    );
  });

  await check('tampered attempt identity is rejected before any dispatch', async () => {
    const dir = freshDir('tamper');
    const fake = fakeTransport();
    const deps = makeDeps(dir, { transport: fake.transport });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    await runPilot(deps, dataset, true);
    const statePath = benchmarkStatePath(deps.benchmarkDir);
    const tampered = readFileJson(statePath);
    (tampered.attempts as Array<Record<string, unknown>>)[0]!.attemptId = `ev_${'f'.repeat(32)}`;
    writeFileSync(statePath, `${JSON.stringify(tampered)}\n`);
    const before = fake.calls.length;
    await assert.rejects(
      () => runRemaining(deps, dataset, true),
      (error: unknown) => error instanceof BenchmarkStateError && error.code === 'benchmark_state_tampered',
    );
    assert.equal(fake.calls.length, before);
  });

  await check('plan and score never look up a key or dispatch', async () => {
    const dir = freshDir('readonly');
    const clock = fakeClock();
    const fake = fakeTransport();
    let keyReads = 0;
    const lines: string[] = [];
    const deps = makeDeps(dir, {
      transport: fake.transport,
      clock,
      onKeyRead: () => (keyReads += 1),
      lines,
    });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);

    assert.equal(await runBenchmarkCli(['plan'], deps), 0);
    assert.equal(keyReads, 0);
    assert.equal(fake.calls.length, 0);

    await runPilot(deps, dataset, true);
    const callsBefore = fake.calls.length;
    const readsBefore = keyReads;
    assert.equal(await runBenchmarkCli(['score'], deps), 0);
    assert.equal(fake.calls.length, callsBefore);
    assert.equal(keyReads, readsBefore);

    const scorePath = path.join(deps.benchmarkDir, 'score.json');
    assert.equal(existsSync(scorePath), true);
    assert.equal(mode(scorePath), 0o600);
    const parent = readFileJson(benchmarkStatePath(deps.benchmarkDir));
    assert.equal((parent.attempts as unknown[]).length, 2);
  });
}

// ---------------------------------------------------------------------------
// CLI surface.
// ---------------------------------------------------------------------------

async function cliChecks(): Promise<void> {
  await check('CLI plan is metadata only and never leaks key or prose', async () => {
    const dir = freshDir('cli-plan');
    const fake = fakeTransport();
    const lines: string[] = [];
    const deps = makeDeps(dir, { transport: fake.transport, key: 'super-secret-key', lines });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    assert.equal(await runBenchmarkCli([], deps), 0);
    const output = lines.join('\n');
    assert.equal(output.includes('super-secret-key'), false);
    assert.equal(output.includes('Mira Voss met Kael'), false);
    const parsed = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    assert.equal(parsed.command, 'plan');
    assert.equal(parsed.paidCalls, 'none');
    assert.equal(parsed.pairs, BENCHMARK_CASE_COUNT * 2);
  });

  await check('CLI refuses unknown flags and missing confirmation', async () => {
    const dir = freshDir('cli-flags');
    const fake = fakeTransport();
    const lines: string[] = [];
    const deps = makeDeps(dir, { transport: fake.transport, key: null, lines });
    assert.equal(await runBenchmarkCli(['plan', '--model', 'x'], deps), 1);
    assert.equal(fake.calls.length, 0);
    const parsed = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    assert.equal(parsed.code, 'benchmark_usage');
  });

  await check('CLI pilot without --confirm stays a dry run with no key lookup', async () => {
    const dir = freshDir('cli-dry');
    const fake = fakeTransport();
    let keyReads = 0;
    const lines: string[] = [];
    const deps = makeDeps(dir, { transport: fake.transport, key: null, onKeyRead: () => (keyReads += 1), lines });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    assert.equal(await runBenchmarkCli(['pilot'], deps), 0);
    const parsed = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    assert.equal(parsed.status, 'dry_run');
    assert.equal(parsed.paidCalls, 'none');
    assert.equal(keyReads, 0);
    assert.equal(fake.calls.length, 0);
  });

  await check('CLI pilot exits nonzero when the run halts and keeps its JSON status', async () => {
    const dir = freshDir('cli-pilot-halt');
    const fake = fakeTransport((index) => (index === 0 ? { status: 401 } : undefined));
    const lines: string[] = [];
    const deps = makeDeps(dir, { transport: fake.transport, lines });
    const dataset = depsDataset(deps);
    writeApproval(deps, dataset);
    assert.equal(await runBenchmarkCli(['pilot', '--confirm'], deps), 1);
    const parsed = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    assert.equal(parsed.status, 'halted');
    assert.equal(fake.calls.length, 1);
  });

  await check('CLI refuses a dataset that cannot be loaded', async () => {
    const dir = freshDir('cli-bad-dataset');
    const fake = fakeTransport();
    const lines: string[] = [];
    const texts = buildSyntheticDatasetTexts();
    const { casesPath, sourcesPath } = writeDatasetFiles(dir, '{"version":1}', texts.sourcesText);
    const deps = makeDeps(dir, { transport: fake.transport, lines, casesPath, sourcesPath });
    assert.equal(await runBenchmarkCli(['plan'], deps), 1);
    const parsed = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    assert.equal(parsed.code, 'cases_invalid');
    assert.equal(fake.calls.length, 0);
  });
}

// ---------------------------------------------------------------------------

console.log('='.repeat(64));
console.log('preview AI public benchmark checks (offline)');

try {
  await scoringChecks();
  await scorerVectorChecks();
  await loaderChecks();
  await variantChecks();
  await pilotAndRunChecks();
  await cliChecks();
} finally {
  rmSync(TEST_ROOT, { recursive: true, force: true });
}

void scoreModel;
console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
