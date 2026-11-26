/**
 * Preview AI backend regressions.
 *
 * No provider key, no real api.deepinfra.com traffic, no Docker, no live data.
 * The BFF is programmatically wired to a local HTTP fake provider and a local
 * mock PocketBase. All temporary accounting files live under the worktree's
 * ignored `.preview-ai/` directory and are removed at the end.
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createPreviewBff, type PreviewBff } from '../server/preview/bff';
import {
  PREVIEW_PORTS,
  PREVIEW_WEB_ORIGIN,
  parsePreviewBffConfig,
  stripProviderEnv,
} from '../server/preview/config';
import {
  CHAT_TEMPLATE_HEADROOM_TOKENS,
  CONTEXT_TOKENS,
  DEEPINFRA_ENDPOINT,
  MAX_PROVIDER_INPUT_BYTES,
  MAX_REQUEST_TOKEN_BOUND,
  MAX_TOKENS,
  MONTHLY_CAP_MICROS,
  RESERVATION_MICROS,
  parseProviderEnvFile,
  readWorktreeProviderKey,
} from '../server/preview/ai/config';
import { BudgetLedger, LedgerError } from '../server/preview/ai/ledger';
import { createPreviewAiService, type PreviewAiService } from '../server/preview/ai/service';
import {
  buildProviderBody,
  APP_PROVIDER_PROFILE,
  callProvider,
  prepareProviderRequest,
  ProviderAdmissionError,
  ProviderCallError,
  type PreparedProviderRequest,
  type ProviderTransport,
} from '../server/preview/ai/provider';
import { loadSavedSource } from '../server/preview/ai/source';
import { MAX_CHUNK_ROUNDS, moreAfter } from '../server/preview/ai/job-types';
import { chunkAiDocument } from '../src/utils/notes-analysis/chunks';
import { PREVIEW_AI_APP_MODEL as PREVIEW_AI_MODEL } from '../src/types/preview-ai';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_ROOT = path.join(
  ROOT,
  '.preview-ai',
  `verify-${process.pid}-${randomBytes(4).toString('hex')}`,
);
mkdirSync(TEST_ROOT, { recursive: true });

const CAP = 'ai-test-cap-0123456789abcdef';
const TEST_KEY = 'test-deepinfra-key-not-a-real-secret';
const EVIL_ORIGIN = 'http://evil.example';
const FIXTURE_ID = 'fixture00000001';
const FIXTURE_2_ID = 'fixture00000002';
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const NPC_ID = '22222222-2222-4222-8222-222222222222';
const SECRET_ID = '33333333-3333-4333-8333-333333333333';
const UNRELATED_SECRET = 'UNRELATED_SECRET_PROSE_MUST_NOT_LEAVE_SERVER';
const TARGET_TEXT =
  'The party met Mira Voss at the Lantern Vault. She asked about the Tidesong Bell.';

interface NotesShape {
  general: string;
  entries: Array<Record<string, unknown>>;
}

function baseNotes(): NotesShape {
  return {
    general: '# Scratchpad\n\nA quiet dock at dawn.',
    entries: [
      {
        id: ENTRY_ID,
        type: 'session',
        name: 'Session One (TESTCOPY)',
        detail: `## Session\n\n${TARGET_TEXT}`,
        tags: ['preview'],
        links: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: NPC_ID,
        type: 'npc',
        name: 'Mira Voss',
        detail: 'Keeper of the fictional Lantern Vault.',
        aliases: ['Mira'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: SECRET_ID,
        type: 'note',
        name: 'Hidden Ledger',
        detail: UNRELATED_SECRET,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  };
}

const records = new Map<string, Record<string, unknown>>();
let pbPatchCount = 0;

function installFixtures(): void {
  records.clear();
  records.set(FIXTURE_ID, {
    id: FIXTURE_ID,
    collectionId: 'pbc_preview_characters',
    collectionName: 'characters',
    created: '2026-01-01T00:00:00.000Z',
    updated: '2026-01-01T00:00:00.000Z',
    name: 'Ping Bo (TESTCOPY)',
    passphraseHash: 'never-send-this-hash',
    notes: JSON.stringify(baseNotes()),
  });
  records.set(FIXTURE_2_ID, {
    id: FIXTURE_2_ID,
    collectionId: 'pbc_preview_characters',
    collectionName: 'characters',
    created: '2026-01-01T00:00:00.000Z',
    updated: '2026-01-01T00:00:00.000Z',
    name: 'Aster Vex (TESTCOPY)',
    passphraseHash: 'never-send-this-hash',
    notes: JSON.stringify(baseNotes()),
  });
  pbPatchCount = 0;
}

function notesOf(characterId: string): NotesShape {
  const record = records.get(characterId);
  assert.ok(record, 'fixture record exists');
  return JSON.parse(String(record.notes)) as NotesShape;
}

function saveNotes(characterId: string, notes: NotesShape): void {
  const record = records.get(characterId);
  assert.ok(record, 'fixture record exists');
  record.notes = JSON.stringify(notes);
  record.updated = new Date(Date.now() + 1000).toISOString();
}

function setEntryDetail(characterId: string, detail: string): void {
  const notes = notesOf(characterId);
  const entry = notes.entries.find((candidate) => candidate.id === ENTRY_ID);
  assert.ok(entry, 'target entry exists');
  entry.detail = detail;
  saveNotes(characterId, notes);
}

function setGeneral(characterId: string, general: string): void {
  const notes = notesOf(characterId);
  notes.general = general;
  saveNotes(characterId, notes);
}

async function chunkOf(
  characterId: string,
  text: string,
  entryId: string | null = ENTRY_ID,
) {
  const kind = entryId === null ? 'general' : 'entry';
  const chunks = await chunkAiDocument(text, { characterId, entryId, kind });
  assert.ok(chunks[0], 'source chunk exists');
  return chunks[0];
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.statusCode = status;
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(payload.length));
  res.end(payload);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const mockPb = createServer((req, res) => {
  void (async () => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const characterMatch = url.pathname.match(
      /^\/api\/collections\/characters\/records\/([A-Za-z0-9]+)$/,
    );
    if (method === 'GET' && url.pathname === '/api/collections/characters/records') {
      send(res, 200, {
        page: 1,
        perPage: 30,
        items: [...records.values()],
        totalItems: records.size,
        totalPages: 1,
      });
      return;
    }
    if (method === 'GET' && characterMatch) {
      const record = records.get(characterMatch[1]);
      if (!record) {
        send(res, 404, { code: 404, message: 'not found', data: {} });
        return;
      }
      send(res, 200, record);
      return;
    }
    if (method === 'PATCH' && characterMatch) {
      const record = records.get(characterMatch[1]);
      if (!record) {
        send(res, 404, { code: 404, message: 'not found', data: {} });
        return;
      }
      pbPatchCount += 1;
      const body = await readJson(req);
      const updated = {
        ...record,
        ...body,
        id: record.id,
        updated: new Date(Date.now() + 2000).toISOString(),
      };
      records.set(characterMatch[1], updated);
      send(res, 200, updated);
      return;
    }
    send(res, 404, { code: 404, message: 'not found', data: {} });
  })().catch((error: unknown) => {
    send(res, 500, { code: 500, message: error instanceof Error ? error.message : 'mock failure' });
  });
});

await new Promise<void>((resolve, reject) => {
  mockPb.once('error', reject);
  mockPb.listen(0, '127.0.0.1', () => resolve());
});
const pbPort = (mockPb.address() as AddressInfo).port;

interface FakeProviderScenario {
  status: number;
  body: string;
  headers?: Record<string, string>;
  delayMs?: number;
  gate?: Promise<void>;
}

let providerScenario: (
  body: Record<string, unknown>,
) => FakeProviderScenario | Promise<FakeProviderScenario> = () => ({ status: 500, body: '{}' });
let providerCalls = 0;
let providerActive = 0;
let providerMaxActive = 0;
let providerTargetHits = 0;
let providerRequests: Array<{ body: Record<string, unknown>; headers: IncomingMessage['headers'] }> =
  [];

function resetProviderState(): void {
  providerCalls = 0;
  providerActive = 0;
  providerMaxActive = 0;
  providerTargetHits = 0;
  providerRequests = [];
  providerScenario = () => ({ status: 500, body: '{}' });
}

const fakeProvider = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/target') {
      providerTargetHits += 1;
      send(res, 200, { leaked: true });
      return;
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/openai/chat/completions') {
      send(res, 404, { error: 'not found' });
      return;
    }
    const body = await readJson(req);
    providerCalls += 1;
    providerActive += 1;
    providerMaxActive = Math.max(providerMaxActive, providerActive);
    providerRequests.push({ body, headers: req.headers });
    try {
      const scenario = await providerScenario(body);
      if (scenario.gate) await scenario.gate;
      if (scenario.delayMs) await delay(scenario.delayMs);
      send(res, scenario.status, scenario.body, scenario.headers);
    } finally {
      providerActive -= 1;
    }
  })().catch(() => {
    if (!res.headersSent) send(res, 500, { error: 'fake provider failure' });
  });
});

await new Promise<void>((resolve, reject) => {
  fakeProvider.once('error', reject);
  fakeProvider.listen(0, '127.0.0.1', () => resolve());
});
const providerPort = (fakeProvider.address() as AddressInfo).port;

const transport: ProviderTransport = async (request) => {
  assert.equal(request.url, DEEPINFRA_ENDPOINT, 'provider URL is fixed');
  const response = await fetch(
    `http://127.0.0.1:${providerPort}/v1/openai/chat/completions`,
    {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      redirect: 'manual',
      signal: request.signal,
    },
  );
  return { status: response.status, bodyText: await response.text() };
};

const DEFAULT_USAGE = {
  prompt_tokens: 100,
  completion_tokens: 50,
  total_tokens: 150,
  cost: 0.000475,
};

function successEnvelope(
  content: unknown,
  usage: Record<string, unknown> = DEFAULT_USAGE,
): string {
  return JSON.stringify({
    id: 'chatcmpl-preview-test',
    object: 'chat.completion',
    created: 1,
    model: PREVIEW_AI_MODEL,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: typeof content === 'string' ? content : JSON.stringify(content),
        },
        finish_reason: 'stop',
        logprobs: null,
      },
    ],
    usage,
  });
}

function validProposals(chunkId: string): Record<string, unknown> {
  return {
    newEntities: [
      {
        tempId: 'tmp_bell',
        type: 'loot',
        name: 'Tidesong Bell',
        aliases: ['Bell'],
        detail: 'A tide-worn bell.',
        tags: ['preview'],
        evidence: [{ chunkId, quote: 'Tidesong Bell' }],
      },
    ],
    relations: [
      {
        from: { ref: 'source' },
        to: { ref: 'new', tempId: 'tmp_bell' },
        kind: 'related',
        evidence: [{ chunkId, quote: 'asked about the Tidesong Bell' }],
      },
    ],
  };
}

function evidenceOf(chunkId: string, quote = 'Mira Voss'): Array<Record<string, string>> {
  return [{ chunkId, quote }];
}

let freshCounter = 0;
function freshDir(label: string): string {
  freshCounter += 1;
  const dir = path.join(TEST_ROOT, `${label}-${freshCounter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

interface Harness {
  bff: PreviewBff;
  service: PreviewAiService;
  origin: string;
  cookie: string;
  request(
    pathname: string,
    options?: {
      method?: string;
      origin?: string | null;
      cookie?: string | null;
      body?: unknown;
    },
  ): Promise<Response>;
  stop(): Promise<void>;
}

const aiResponses: string[] = [];

async function startHarness(
  options: {
    key?: string | null;
    dir?: string;
    timeoutMs?: number;
    maxPending?: number;
    rateLimitMax?: number;
    rateLimitWindowMs?: number;
    cacheCapacity?: number;
    budget?: { capMicros?: number; reservationMicros?: number };
    versions?: { promptVersion?: string; schemaVersion?: string };
    now?: () => Date;
  } = {},
): Promise<Harness> {
  let service!: PreviewAiService;
  let cookieValue = '';
  const bff = createPreviewBff(
    {
      host: '127.0.0.1',
      port: 0,
      webOrigin: PREVIEW_WEB_ORIGIN,
      pbBaseUrl: `http://127.0.0.1:${pbPort}`,
      cap: CAP,
      fixtureCharacterIds: [FIXTURE_ID, FIXTURE_2_ID],
      sessionTtlSeconds: 3600,
    },
    {
      createAi: (deps) => {
        service = createPreviewAiService({
          key: options.key === undefined ? TEST_KEY : options.key,
          dataDir: options.dir ?? freshDir('harness'),
          loadCharacter: deps.loadCharacter,
          transport,
          timeoutMs: options.timeoutMs,
          maxPending: options.maxPending,
          rateLimitMax: options.rateLimitMax,
          rateLimitWindowMs: options.rateLimitWindowMs,
          cacheCapacity: options.cacheCapacity,
          budget: options.budget,
          versions: options.versions,
          now: options.now,
        });
        return service;
      },
    },
  );
  await bff.start();
  const origin = bff.origin();
  const request = async (
    pathname: string,
    requestOptions: {
      method?: string;
      origin?: string | null;
      cookie?: string | null;
      body?: unknown;
    } = {},
  ): Promise<Response> => {
    const method = requestOptions.method ?? 'GET';
    const headers = new Headers();
    const cookie =
      requestOptions.cookie === undefined ? cookieValue : requestOptions.cookie;
    if (cookie) headers.set('Cookie', cookie);
    if (requestOptions.origin !== null) {
      headers.set('Origin', requestOptions.origin ?? PREVIEW_WEB_ORIGIN);
    }
    let body: string | undefined;
    if (requestOptions.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(requestOptions.body);
    }
    const response = await fetch(`${origin}${pathname}`, {
      method,
      headers,
      body,
      redirect: 'error',
    });
    if (pathname.startsWith('/api/preview/ai/')) {
      aiResponses.push(await response.clone().text());
    }
    return response;
  };
  const bootstrap = await request('/api/preview/bootstrap', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    cookie: null,
    body: { cap: CAP },
  });
  assert.equal(bootstrap.status, 200, 'bootstrap succeeds');
  const setCookie = bootstrap.headers.get('set-cookie') ?? '';
  cookieValue = setCookie.split(';')[0] ?? '';
  assert.match(cookieValue, /^ws_preview_session=[a-f0-9]{64}$/);
  return {
    bff,
    service,
    origin,
    cookie: cookieValue,
    request,
    stop: () => bff.stop(),
  };
}

async function submit(
  harness: Harness,
  characterId: string,
  chunk: { id: string; fingerprint: string },
  entryId: string | null = ENTRY_ID,
  continueJobId?: string,
): Promise<Response> {
  return harness.request('/api/preview/ai/extract', {
    method: 'POST',
    cookie: harness.cookie,
    body: {
      characterId,
      entryId,
      chunkId: chunk.id,
      expectedFingerprint: chunk.fingerprint,
      ...(continueJobId ? { continueJobId } : {}),
    },
  });
}

async function waitForJob(
  harness: Harness,
  characterId: string,
  jobId: string,
  terminal = true,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const response = await harness.request(
      `/api/preview/ai/jobs/${jobId}?characterId=${characterId}`,
      { cookie: harness.cookie },
    );
    assert.equal(response.status, 200, 'job poll succeeds');
    const body = (await response.json()) as { job: Record<string, unknown> };
    const state = body.job.state;
    if (!terminal || (state !== 'queued' && state !== 'running')) return body.job;
    await delay(10);
  }
  throw new Error(`job ${jobId} did not reach a terminal state`);
}

async function waitForProviderCalls(count: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (providerCalls >= count) return;
    await delay(5);
  }
  throw new Error(`provider was not called ${count} time(s)`);
}

async function waitForGates(gates: Array<() => void>, count: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (gates.length >= count) return;
    await delay(5);
  }
  throw new Error(`provider gate ${count} was not armed`);
}

let failed = 0;
let total = 0;
const capturedLogs: string[] = [];
const originalConsole = {
  log: console.log.bind(console),
  error: console.error.bind(console),
  warn: console.warn.bind(console),
};
console.log = (...args: unknown[]) => {
  capturedLogs.push(args.map((value) => String(value)).join(' '));
  originalConsole.log(...args);
};
console.error = (...args: unknown[]) => {
  capturedLogs.push(args.map((value) => String(value)).join(' '));
  originalConsole.error(...args);
};
console.warn = (...args: unknown[]) => {
  capturedLogs.push(args.map((value) => String(value)).join(' '));
  originalConsole.warn(...args);
};

async function check(label: string, task: () => Promise<void>): Promise<void> {
  total += 1;
  try {
    await task();
    console.log(`  ok   ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const harnesses: Harness[] = [];
async function harness(
  options: Parameters<typeof startHarness>[0] = {},
): Promise<Harness> {
  const result = await startHarness(options);
  harnesses.push(result);
  return result;
}

console.log('='.repeat(64));
console.log('preview AI proposal backend checks (local HTTP fakes, no provider key)');
console.log('='.repeat(64));

try {
  installFixtures();

  await check('config parsing accepts only the exact preview web/BFF/PB ports', async () => {
    const base = {
      PREVIEW_BFF_HOST: '127.0.0.1',
      PREVIEW_BFF_PORT: String(PREVIEW_PORTS.bff),
      PREVIEW_CAP: CAP,
      PREVIEW_FIXTURE_IDS: FIXTURE_ID,
    };
    const parsed = parsePreviewBffConfig(base);
    assert.equal(parsed.port, PREVIEW_PORTS.bff);
    assert.throws(() => parsePreviewBffConfig({ ...base, PREVIEW_BFF_PORT: '0' }));
    assert.throws(() => parsePreviewBffConfig({ ...base, PREVIEW_BFF_PORT: '4178' }));
    assert.throws(() => parsePreviewBffConfig({ ...base, PREVIEW_BFF_PORT: '8090' }));
    assert.throws(() =>
      parsePreviewBffConfig({ ...base, PREVIEW_PB_URL: 'http://127.0.0.1:8090' }),
    );
    assert.throws(() =>
      parsePreviewBffConfig({ ...base, PREVIEW_WEB_ORIGIN: 'http://127.0.0.1:4178/x' }),
    );
  });

  await check('budget constants are true USD micros', async () => {
    assert.equal(MONTHLY_CAP_MICROS, 1_000_000);
    assert.equal(MONTHLY_CAP_MICROS / 1_000_000, 1);
    assert.equal(RESERVATION_MICROS, 190_000);
    assert.equal(RESERVATION_MICROS / 1_000_000, 0.19);
  });

  await check('Vite child environment cannot inherit provider keys', async () => {
    const env = stripProviderEnv({
      PATH: '/bin',
      WEBSHEET_DEEPINFRA_API_KEY: 'ambient-namespaced-key',
      DEEPINFRA_API_KEY: 'ambient-general-key',
    });
    assert.equal(env.PATH, '/bin');
    assert.equal(env.WEBSHEET_DEEPINFRA_API_KEY, undefined);
    assert.equal(env.DEEPINFRA_API_KEY, undefined);
    const gitignore = readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gitignore, /^\.env\.ai$/m);
    assert.match(gitignore, /^\.preview-ai\/$/m);
    const example = readFileSync(path.join(ROOT, '.env.ai.example'), 'utf8');
    assert.match(example, /^WEBSHEET_DEEPINFRA_API_KEY=$/m);
  });

  await check('provider key file parsing ignores other keys and rejects invalid values', async () => {
    assert.equal(parseProviderEnvFile('WEBSHEET_DEEPINFRA_API_KEY=abc12345').key, 'abc12345');
    assert.equal(parseProviderEnvFile('WEBSHEET_DEEPINFRA_API_KEY=').key, null);
    assert.equal(parseProviderEnvFile('DEEPINFRA_API_KEY=ambient').key, null);
    assert.equal(
      parseProviderEnvFile('WEBSHEET_DEEPINFRA_API_KEY=has space').problem,
      'invalid',
    );
    const dir = freshDir('key-file');
    assert.equal(readWorktreeProviderKey(dir).key, null);
    writeFileSync(path.join(dir, '.env.ai'), 'DEEPINFRA_API_KEY=ambient\n');
    assert.equal(readWorktreeProviderKey(dir).key, null);
    writeFileSync(path.join(dir, '.env.ai'), 'WEBSHEET_DEEPINFRA_API_KEY=file-key-123\n');
    assert.equal(readWorktreeProviderKey(dir).key, 'file-key-123');
  });

  await check('unconfigured service has zero outbound work and no ledger writes', async () => {
    resetProviderState();
    const dir = path.join(TEST_ROOT, 'unconfigured-accounting');
    const unconfigured = await harness({ key: null, dir });
    const status = await unconfigured.request('/api/preview/ai/status', {
      cookie: unconfigured.cookie,
    });
    assert.equal(status.status, 200);
    const statusBody = (await status.json()) as Record<string, unknown>;
    assert.equal(statusBody.status, 'not_configured');
    assert.equal(statusBody.configured, false);
    const targetChunk = await chunkOf(FIXTURE_ID, TARGET_TEXT);
    const extract = await submit(unconfigured, FIXTURE_ID, targetChunk);
    assert.equal(extract.status, 503);
    const body = (await extract.json()) as Record<string, unknown>;
    assert.equal(body.code, 'ai_not_configured');
    const consent = await unconfigured.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: unconfigured.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 503);
    assert.equal(providerCalls, 0);
    assert.equal(existsSync(dir), false, 'unconfigured AI must not create accounting files');
  });

  resetProviderState();
  const main = await harness({ rateLimitMax: 1000 });
  const targetChunk = await chunkOf(FIXTURE_ID, TARGET_TEXT);

  await check('AI routes require a preview session before parsing or provider work', async () => {
    const before = providerCalls;
    const response = await main.request('/api/preview/ai/extract', {
      method: 'POST',
      cookie: null,
      body: {},
    });
    assert.equal(response.status, 401);
    assert.equal(providerCalls, before);
  });

  await check('AI routes reject a foreign origin and an unauthorized fixture', async () => {
    const before = providerCalls;
    const badOrigin = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      origin: EVIL_ORIGIN,
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(badOrigin.status, 403);
    const unauthorized = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: 'unauthorized001', enabled: true },
    });
    assert.equal(unauthorized.status, 403);
    const extract = await submit(main, 'unauthorized001', targetChunk);
    assert.equal(extract.status, 403);
    assert.equal(providerCalls, before);
  });

  await check('extraction requires explicit per-character opt-in', async () => {
    const before = providerCalls;
    const response = await submit(main, FIXTURE_ID, targetChunk);
    assert.equal(response.status, 409);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.code, 'ai_consent_required');
    assert.equal(providerCalls, before);
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const status = await main.request(`/api/preview/ai/status?characterId=${FIXTURE_ID}`, {
      cookie: main.cookie,
    });
    const statusBody = (await status.json()) as Record<string, unknown>;
    assert.equal(statusBody.status, 'ready');
    assert.equal(statusBody.characterConsent, true);
  });

  await check('saved chunk/fingerprint drive a fixed, minimal provider request', async () => {
    resetProviderState();
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(targetChunk.id)),
    });
    const response = await submit(main, FIXTURE_ID, targetChunk);
    assert.equal(response.status, 202);
    const body = (await response.json()) as { job: Record<string, unknown> };
    const job = await waitForJob(main, FIXTURE_ID, String(body.job.id));
    assert.equal(job.state, 'review');
    assert.equal(providerCalls, 1);
    const request = providerRequests[0];
    assert.equal(request.headers.authorization, `Bearer ${TEST_KEY}`);
    assert.equal(request.body.model, PREVIEW_AI_MODEL);
    assert.equal(request.body.max_tokens, 2048);
    assert.equal(request.body.n, 1);
    assert.equal(request.body.stream, false);
    assert.equal(request.body.reasoning_effort, 'none', 'app jobs use DeepSeek V4 Flash without reasoning');
    assert.equal(request.body.chat_template_kwargs, undefined);
    const responseFormat = request.body.response_format as Record<string, unknown>;
    assert.equal(responseFormat.type, 'json_schema');
    assert.equal((responseFormat.json_schema as Record<string, unknown>).strict, true);
    const serialized = JSON.stringify(request.body);
    assert.ok(serialized.includes(TARGET_TEXT), 'selected note text is sent');
    assert.ok(serialized.includes('Mira Voss'), 'relevant existing entity is sent');
    assert.ok(!serialized.includes(UNRELATED_SECRET), 'unrelated note prose is not sent');
    assert.ok(!serialized.includes('passphraseHash'), 'full character is not sent');
    assert.ok(!serialized.includes(TEST_KEY), 'key is never in the payload');
  });

  await check('legitimate outer provider metadata is ignored while trusted cost reconciles', async () => {
    resetProviderState();
    installFixtures();
    const metadata = await harness({ rateLimitMax: 100 });
    const consent = await metadata.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: metadata.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detail = `## Session\n\nMetadata-test ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detail);
    const metadataChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: JSON.stringify({
        id: 'chatcmpl-metadata',
        object: 'chat.completion',
        created: 1,
        model: PREVIEW_AI_MODEL,
        service_tier: 'standard',
        system_fingerprint: 'fp_secret_metadata',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: JSON.stringify(validProposals(metadataChunk.id)),
              reasoning_content: 'hidden reasoning metadata',
            },
            finish_reason: 'stop',
            logprobs: { content: [] },
          },
        ],
        usage: {
          prompt_tokens: 4000,
          completion_tokens: 500,
          total_tokens: 4500,
          cost: 0.000475,
          completion_tokens_details: { reasoning_tokens: 100 },
          prompt_tokens_details: { cached_tokens: 0 },
        },
      }),
    });
    const submitted = await submit(metadata, FIXTURE_ID, metadataChunk);
    assert.equal(submitted.status, 202);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const job = await waitForJob(metadata, FIXTURE_ID, submittedBody.job.id);
    assert.equal(job.state, 'review');
    const usage = job.usage as Record<string, unknown>;
    assert.equal(usage.costMicros, 475);
    assert.equal(usage.reconciled, true);
    const status = await metadata.request('/api/preview/ai/status', {
      cookie: metadata.cookie,
    });
    const statusBody = (await status.json()) as {
      budget: { capMicros: number; spentMicros: number; reservedMicros: number };
    };
    assert.equal(statusBody.budget.capMicros, 1_000_000);
    assert.equal(statusBody.budget.spentMicros, 475);
    assert.equal(statusBody.budget.reservedMicros, 0);
    const serialized = JSON.stringify(job);
    assert.ok(!serialized.includes('reasoning_content'));
    assert.ok(!serialized.includes('completion_tokens_details'));
    assert.ok(!serialized.includes('service_tier'));
    assert.ok(!serialized.includes('fp_secret_metadata'));
    assert.ok(!capturedLogs.some((line) => line.includes('fp_secret_metadata')));
    assert.ok(!capturedLogs.some((line) => line.includes('hidden reasoning metadata')));
    await metadata.stop();
    installFixtures();
  });

  await check('missing reported cost keeps reservations even with token details', async () => {
    resetProviderState();
    installFixtures();
    const missingCost = await harness({ rateLimitMax: 100 });
    const consent = await missingCost.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: missingCost.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detailA = `## Session\n\nMissing-cost A ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detailA);
    const chunkA = await chunkOf(FIXTURE_ID, detailA);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(
        { newEntities: [], relations: [] },
        {
          prompt_tokens: 4000,
          completion_tokens: 500,
          total_tokens: 4500,
          completion_tokens_details: { reasoning_tokens: 100 },
        },
      ),
    });
    const first = await submit(missingCost, FIXTURE_ID, chunkA);
    const firstBody = (await first.json()) as { job: { id: string } };
    const firstJob = await waitForJob(missingCost, FIXTURE_ID, firstBody.job.id);
    assert.equal(firstJob.state, 'review');
    assert.equal((firstJob.usage as Record<string, unknown>).reconciled, false);
    assert.equal((firstJob.usage as Record<string, unknown>).costMicros, 0);

    const generalText = '# Scratchpad\n\nMissing-cost B dock.';
    setGeneral(FIXTURE_ID, generalText);
    const chunkB = await chunkOf(FIXTURE_ID, generalText, null);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(
        { newEntities: [], relations: [] },
        { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      ),
    });
    const second = await submit(missingCost, FIXTURE_ID, chunkB, null);
    const secondBody = (await second.json()) as { job: { id: string } };
    const secondJob = await waitForJob(missingCost, FIXTURE_ID, secondBody.job.id);
    assert.equal(secondJob.state, 'review');
    assert.equal((secondJob.usage as Record<string, unknown>).reconciled, false);
    const status = await missingCost.request('/api/preview/ai/status', {
      cookie: missingCost.cookie,
    });
    const statusBody = (await status.json()) as {
      status: string;
      budget: { spentMicros: number; reservedMicros: number };
    };
    assert.equal(statusBody.status, 'ready');
    assert.equal(statusBody.budget.spentMicros, 0);
    assert.equal(statusBody.budget.reservedMicros, 380_000);
    await missingCost.stop();
    installFixtures();
  });

  await check('counts-only bound contradiction blocks without publishing or faking cost', async () => {
    resetProviderState();
    installFixtures();
    let now = new Date('2026-01-15T12:00:00.000Z');
    const dir = freshDir('unknown-overrun');
    const first = await harness({ dir, now: () => now, rateLimitMax: 100 });
    const consent = await first.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: first.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detail = `## Session\n\nUnknown-overrun ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detail);
    const overrunChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(overrunChunk.id), {
        prompt_tokens: 1_100_000, // beyond DeepSeek V4 Flash's 1,048,576-token context
        completion_tokens: 0,
        total_tokens: 1_100_000,
      }),
    });
    const submitted = await submit(first, FIXTURE_ID, overrunChunk);
    assert.equal(submitted.status, 202);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const job = await waitForJob(first, FIXTURE_ID, submittedBody.job.id);
    assert.equal(job.state, 'failed');
    assert.equal((job.error as Record<string, unknown>).code, 'provider_overrun');
    assert.equal(job.proposals, undefined);

    const ledgerRaw = JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8')) as {
      blocked: { reason: string } | null;
      reservations: Array<{
        state: string;
        actualMicros: number | null;
        settledAt: string | null;
        amountMicros: number;
      }>;
    };
    assert.equal(ledgerRaw.blocked?.reason, 'provider_reported_overrun');
    assert.equal(ledgerRaw.reservations.length, 1);
    assert.equal(ledgerRaw.reservations[0].state, 'reserved');
    assert.equal(ledgerRaw.reservations[0].actualMicros, null);
    assert.equal(ledgerRaw.reservations[0].settledAt, null);
    assert.equal(ledgerRaw.reservations[0].amountMicros, 190_000);

    const firstStatus = await first.request('/api/preview/ai/status', {
      cookie: first.cookie,
    });
    const firstStatusBody = (await firstStatus.json()) as {
      status: string;
      budget: { reservedMicros: number; spentMicros: number };
    };
    assert.equal(firstStatusBody.status, 'provider_overrun_blocked');
    assert.equal(firstStatusBody.budget.reservedMicros, 190_000);
    assert.equal(firstStatusBody.budget.spentMicros, 0);
    await first.stop();

    now = new Date('2026-02-02T00:00:00.000Z');
    const beforeCalls = providerCalls;
    const restarted = await harness({ dir, now: () => now, rateLimitMax: 100 });
    const restartedConsent = await restarted.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: restarted.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(restartedConsent.status, 200);
    const restartedStatus = await restarted.request('/api/preview/ai/status', {
      cookie: restarted.cookie,
    });
    const restartedStatusBody = (await restartedStatus.json()) as {
      status: string;
      budget: { monthUtc: string; reservedMicros: number };
    };
    assert.equal(restartedStatusBody.status, 'provider_overrun_blocked');
    assert.equal(restartedStatusBody.budget.monthUtc, '2026-02');
    assert.equal(restartedStatusBody.budget.reservedMicros, 190_000);

    const second = await submit(restarted, FIXTURE_ID, overrunChunk);
    assert.equal(second.status, 503);
    const secondBody = (await second.json()) as Record<string, unknown>;
    assert.equal(secondBody.code, 'ai_provider_overrun_blocked');
    assert.equal(providerCalls, beforeCalls);
    await restarted.stop();
    installFixtures();
  });

  await check('validated proposals return evidence-backed review jobs', async () => {
    const list = await main.request(`/api/preview/ai/jobs?characterId=${FIXTURE_ID}`, {
      cookie: main.cookie,
    });
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as { jobs: Array<Record<string, unknown>> };
    const job = listBody.jobs.find((candidate) => candidate.state === 'review');
    assert.ok(job, 'review job exists');
    assert.equal(job.accepted, false);
    const proposals = job.proposals as { newEntities: Array<Record<string, unknown>> };
    assert.equal(proposals.newEntities[0].name, 'Tidesong Bell');
    assert.equal(
      (proposals.newEntities[0].evidence as Array<Record<string, unknown>>)[0].quote,
      'Tidesong Bell',
    );
    const crossCharacter = await main.request(
      `/api/preview/ai/jobs/${String(job.id)}?characterId=${FIXTURE_2_ID}`,
      { cookie: main.cookie },
    );
    assert.equal(crossCharacter.status, 404, 'jobs cannot be read across characters');
  });

  await check('cache hit is scoped by character and does not call the provider again', async () => {
    const before = providerCalls;
    const cached = await submit(main, FIXTURE_ID, targetChunk);
    assert.equal(cached.status, 200, await cached.clone().text());
    const cachedBody = (await cached.json()) as Record<string, unknown>;
    assert.equal(cachedBody.cached, true);
    assert.equal(providerCalls, before);
    const otherChunk = await chunkOf(FIXTURE_2_ID, TARGET_TEXT);
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_2_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(otherChunk.id)),
    });
    const other = await submit(main, FIXTURE_2_ID, otherChunk);
    assert.equal(other.status, 202);
    const otherBody = (await other.json()) as { job: Record<string, unknown> };
    await waitForJob(main, FIXTURE_2_ID, String(otherBody.job.id));
    assert.equal(providerCalls, before + 1, 'cross-character cache keys do not collide');
  });

  await check('changed context invalidates the scoped cache', async () => {
    const before = providerCalls;
    // AI groups span headings up to 5,000 chars, so two long filler paragraphs
    // fill one group and push the target into its own group: only its
    // structured context changes (text/fingerprint stay identical).
    const filler = 'Opening context changed. '.repeat(120).slice(0, 2490);
    const changedText = `## Session\n\n${filler}\n\n${filler}\n\n${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, changedText);
    const changedChunks = await chunkAiDocument(changedText, {
      characterId: FIXTURE_ID,
      entryId: ENTRY_ID,
      kind: 'entry',
    });
    const changedChunk = changedChunks.find((candidate) => candidate.text === TARGET_TEXT);
    assert.ok(changedChunk, 'target paragraph remains a chunk');
    assert.equal(changedChunk.id, targetChunk.id);
    assert.equal(changedChunk.fingerprint, targetChunk.fingerprint);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(changedChunk.id)),
    });
    const response = await submit(main, FIXTURE_ID, changedChunk);
    assert.equal(response.status, 202);
    const body = (await response.json()) as { job: Record<string, unknown> };
    await waitForJob(main, FIXTURE_ID, String(body.job.id));
    assert.equal(providerCalls, before + 1, 'context participates in the cache key');
  });

  await check('prompt/schema versions participate in the scoped cache key', async () => {
    const record = records.get(FIXTURE_ID);
    assert.ok(record);
    const loader = async () => record;
    const left = await loadSavedSource(loader, {
      characterId: FIXTURE_ID,
      entryId: ENTRY_ID,
      chunkId: targetChunk.id,
      versions: { promptVersion: 'p1', schemaVersion: 's1' },
    });
    const right = await loadSavedSource(loader, {
      characterId: FIXTURE_ID,
      entryId: ENTRY_ID,
      chunkId: targetChunk.id,
      versions: { promptVersion: 'p2', schemaVersion: 's1' },
    });
    assert.notEqual(left.cacheKey, right.cacheKey);
  });

  await check('source fingerprint mismatch is rejected without provider work', async () => {
    const before = providerCalls;
    const response = await main.request('/api/preview/ai/extract', {
      method: 'POST',
      cookie: main.cookie,
      body: {
        characterId: FIXTURE_ID,
        entryId: ENTRY_ID,
        chunkId: targetChunk.id,
        expectedFingerprint: '0'.repeat(64),
      },
    });
    assert.equal(response.status, 409);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.code, 'ai_source_stale');
    assert.equal(providerCalls, before);
  });

  async function failedJobFor(
    label: string,
    proposalsOrFactory: unknown | ((chunkId: string) => unknown),
    options: { envelope?: string; usage?: Record<string, number> } = {},
  ): Promise<Record<string, unknown>> {
    const text = `${label} ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const currentChunk = await chunkOf(FIXTURE_ID, detail);
    const proposals =
      typeof proposalsOrFactory === 'function'
        ? (proposalsOrFactory as (chunkId: string) => unknown)(currentChunk.id)
        : proposalsOrFactory;
    providerScenario = () => ({
      status: 200,
      body: options.envelope ?? successEnvelope(proposals, options.usage),
    });
    const response = await submit(main, FIXTURE_ID, currentChunk);
    assert.equal(response.status, 202, `${label}: submit accepted`);
    const body = (await response.json()) as { job: Record<string, unknown> };
    return waitForJob(main, FIXTURE_ID, String(body.job.id));
  }

  function expectDropped(job: Record<string, unknown>, code: string, label: string): void {
    assert.equal(job.state, 'review', `${label}: the answer is still reviewable`);
    const proposals = job.proposals as { newEntities: unknown[]; relations: unknown[] };
    assert.equal(proposals.newEntities.length + proposals.relations.length, 0, `${label}: the bad item is not published`);
    const dropped = job.dropped as Array<{ code: string; label: string }>;
    assert.deepEqual(dropped.map((item) => item.code), [code], `${label}: dropped with its reason`);
  }

  await check('invalid JSON fails closed; invalid items are dropped one by one and reported', async () => {
    const invalidJson = await failedJobFor('invalid-json', 'not-json', {
      envelope: successEnvelope('not-json'),
    });
    assert.equal(invalidJson.state, 'failed');
    assert.equal(
      (invalidJson.error as Record<string, unknown>).code,
      'provider_invalid_content',
    );

    const unknownRef = await failedJobFor('unknown-ref', (chunkId: string) => ({
      newEntities: [],
      relations: [
        {
          from: { ref: 'source' },
          to: { ref: 'existing', id: '99999999-9999-4999-8999-999999999999' },
          kind: 'ally',
          evidence: evidenceOf(chunkId),
        },
      ],
    }));
    expectDropped(unknownRef, 'relation_unknown_endpoint', 'unknown existing id');

    const duplicateText = `duplicate-test ${TARGET_TEXT}`;
    const duplicateDetail = `## Session\n\n${duplicateText}`;
    setEntryDetail(FIXTURE_ID, duplicateDetail);
    const duplicateChunk = await chunkOf(FIXTURE_ID, duplicateDetail);
    const duplicate = await failedJobFor('duplicate-test', {
      newEntities: [
        {
          tempId: 'tmp_dup',
          type: 'npc',
          name: 'mira voss',
          aliases: [],
          detail: '',
          tags: [],
          evidence: evidenceOf(duplicateChunk.id),
        },
      ],
      relations: [],
    });
    expectDropped(duplicate, 'duplicate_existing_entity', 'existing name');

    const contains = await failedJobFor('contains-test', (chunkId: string) => ({
      newEntities: [],
      relations: [
        {
          from: { ref: 'source' },
          to: { ref: 'existing', id: NPC_ID },
          kind: 'contains',
          evidence: evidenceOf(chunkId),
        },
      ],
    }));
    expectDropped(contains, 'invalid_proposal_schema', 'contains is never proposable');

    const self = await failedJobFor('self-test', (chunkId: string) => ({
      newEntities: [],
      relations: [
        {
          from: { ref: 'source' },
          to: { ref: 'source' },
          kind: 'related',
          evidence: evidenceOf(chunkId),
        },
      ],
    }));
    expectDropped(self, 'self_relation', 'self relation');

    const badEvidence = await failedJobFor('evidence-test', (chunkId: string) => ({
      newEntities: [
        {
          tempId: 'tmp_ev',
          type: 'note',
          name: 'Bad Evidence',
          aliases: [],
          detail: '',
          tags: [],
          evidence: evidenceOf(chunkId, 'not in the saved source'),
        },
      ],
      relations: [],
    }));
    expectDropped(badEvidence, 'evidence_not_exact', 'invented quote');

    // One bad item no longer discards the good ones; a near-miss quote is
    // located and replaced by the exact saved span; a relation to a dropped
    // entity is dropped with it.
    const mixed = await failedJobFor('mixed-test', (chunkId: string) => ({
      newEntities: [
        {
          tempId: 'tmp_bell', type: 'loot', name: 'Tidesong Bell', aliases: [], detail: 'A bell.', tags: [],
          evidence: [{ chunkId, quote: '\u201Cshe asked about the tidesong bell\u2026\u201D' }],
        },
        {
          tempId: 'tmp_ghost', type: 'npc', name: 'Invented Ghost', aliases: [], detail: '', tags: [],
          evidence: evidenceOf(chunkId, 'a ghost that is not there'),
        },
      ],
      relations: [
        { from: { ref: 'new', tempId: 'tmp_ghost' }, to: { ref: 'existing', id: NPC_ID }, kind: 'ally', evidence: evidenceOf(chunkId) },
        { from: { ref: 'existing', id: NPC_ID }, to: { ref: 'new', tempId: 'tmp_bell' }, kind: 'related', evidence: evidenceOf(chunkId) },
        { from: { ref: 'existing', id: NPC_ID }, to: { ref: 'new', tempId: 'tmp_bell' }, kind: 'related', evidence: evidenceOf(chunkId) },
      ],
    }));
    assert.equal(mixed.state, 'review');
    const mixedProposals = mixed.proposals as { newEntities: Array<{ name: string; evidence: Array<{ quote: string }> }>; relations: unknown[] };
    assert.deepEqual(mixedProposals.newEntities.map((entity) => entity.name), ['Tidesong Bell']);
    assert.equal(mixedProposals.newEntities[0].evidence[0].quote, 'She asked about the Tidesong Bell', 'exact saved span replaces the near-miss quote');
    assert.equal(mixedProposals.relations.length, 1);
    assert.deepEqual((mixed.dropped as Array<{ code: string }>).map((item) => item.code), ['evidence_not_exact', 'relation_unknown_endpoint', 'duplicate_relation']);
  });

  await check('compact answers (one quote string, no chunk id or tags) expand to the stored proposal shape', async () => {
    const job = await failedJobFor('compact-test', {
      newEntities: [{ tempId: 'tmp_bell', type: 'loot', name: 'Tidesong Bell', aliases: [], detail: 'A bell.', quote: 'the Tidesong Bell' }],
      relations: [{ from: { ref: 'existing', id: NPC_ID }, to: { ref: 'new', tempId: 'tmp_bell' }, kind: 'related', quote: 'She asked about the Tidesong Bell' }],
    });
    assert.equal(job.state, 'review');
    const proposals = job.proposals as { newEntities: Array<{ tags: string[]; evidence: Array<{ chunkId: string; quote: string }> }>; relations: Array<{ evidence: Array<{ chunkId: string }> }> };
    assert.equal(proposals.newEntities.length, 1);
    assert.deepEqual(proposals.newEntities[0].tags, []);
    assert.equal(proposals.newEntities[0].evidence[0].quote, 'the Tidesong Bell');
    assert.equal(proposals.newEntities[0].evidence[0].chunkId, job.chunkId, 'the server fills in the chunk id');
    assert.equal(proposals.relations[0].evidence[0].chunkId, job.chunkId);
    assert.equal(job.dropped, undefined);
  });

  await check('large logs: later chunks see earlier proposals, repeats are dropped, stale chunks do not count', async () => {
    const partA = `The Tidesong Bell rang at dusk. ${'Quiet harbour notes. '.repeat(190)}`;
    const partB = `Later the Tidesong Bell rang again and the Gray Heron docked. ${'More harbour notes. '.repeat(60)}`;
    const detail = `## Session\n\n${partA}\n\n${partB}`;
    setEntryDetail(FIXTURE_ID, detail);
    const chunks = await chunkAiDocument(detail, { characterId: FIXTURE_ID, entryId: ENTRY_ID, kind: 'entry' });
    assert.equal(chunks.length, 2, 'the log spans two calls');
    const bell = { tempId: 'tmp_bell', type: 'loot', name: 'Tidesong Bell', aliases: [], detail: 'A bell.', quote: 'Tidesong Bell' };
    const heron = { tempId: 'tmp_heron', type: 'loot', name: 'Gray Heron', aliases: [], detail: 'A ship.', quote: 'Gray Heron' };

    providerScenario = () => ({ status: 200, body: successEnvelope({ newEntities: [bell] }) });
    const first = await submit(main, FIXTURE_ID, chunks[0]);
    const firstJob = await waitForJob(main, FIXTURE_ID, String(((await first.json()) as { job: { id: string } }).job.id));
    assert.equal(firstJob.state, 'review');

    providerScenario = () => ({ status: 200, body: successEnvelope({ newEntities: [bell, heron] }) });
    const second = await submit(main, FIXTURE_ID, chunks[1]);
    const secondJob = await waitForJob(main, FIXTURE_ID, String(((await second.json()) as { job: { id: string } }).job.id));
    const payloadOf = (index: number) => JSON.parse((providerRequests[index].body.messages as Array<{ content: string }>)[1].content) as { alreadyProposed?: Array<{ name: string }> };
    assert.deepEqual(payloadOf(providerRequests.length - 1).alreadyProposed?.map((entity) => entity.name), ['Tidesong Bell'], 'the second call is told what the first proposed');
    assert.deepEqual((secondJob.proposals as { newEntities: Array<{ name: string }> }).newEntities.map((entity) => entity.name), ['Gray Heron']);
    assert.deepEqual((secondJob.dropped as Array<{ code: string; label: string }>).map((item) => [item.code, item.label]), [['already_proposed', 'Tidesong Bell']]);

    // Editing the first part makes its job stale: its proposals no longer suppress anything.
    // (The edit is at the end of part A so the second chunk's context, and cache key, change too.)
    const edited = `## Session\n\n${partA}The fog lifted.\n\n${partB}`;
    setEntryDetail(FIXTURE_ID, edited);
    const editedChunks = await chunkAiDocument(edited, { characterId: FIXTURE_ID, entryId: ENTRY_ID, kind: 'entry' });
    providerScenario = () => ({ status: 200, body: successEnvelope({ newEntities: [bell] }) });
    const again = await submit(main, FIXTURE_ID, editedChunks[1]);
    const againJob = await waitForJob(main, FIXTURE_ID, String(((await again.json()) as { job: { id: string } }).job.id));
    assert.equal(againJob.cacheHit, false);
    assert.equal(payloadOf(providerRequests.length - 1).alreadyProposed, undefined, 'the stale first-part job is not offered as already proposed');
    assert.deepEqual((againJob.proposals as { newEntities: Array<{ name: string }> }).newEntities.map((entity) => entity.name), ['Tidesong Bell']);
  });

  await check('update suggestions: new facts about mentioned entries pass, repeats and unknown targets are dropped', async () => {
    const calls = providerRequests.length;
    const job = await failedJobFor('update-test', (chunkId: string) => ({
      newEntities: [],
      updates: [
        { id: NPC_ID, fact: 'Mira asked the party about the Tidesong Bell.', quote: 'She asked about the Tidesong Bell' },
        { id: NPC_ID, fact: 'Mira was at the vault.', quote: 'Mira Voss' },
        { id: 'not-a-real-entry', fact: 'Someone appeared.', quote: 'Mira Voss' },
        { id: ENTRY_ID, fact: 'The session happened.', quote: 'Mira Voss' },
        { entryId: NPC_ID, fact: 'Full shape works too.', evidence: [{ chunkId, quote: 'a quote that is not there' }] },
      ],
    }));
    const payload = JSON.parse((providerRequests[calls].body.messages as Array<{ content: string }>)[1].content) as { knownEntities: Array<{ id: string; detail?: string }> };
    assert.equal(payload.knownEntities.find((entity) => entity.id === NPC_ID)?.detail, 'Keeper of the fictional Lantern Vault.', 'a mentioned entry carries its detail excerpt');
    assert.equal(payload.knownEntities.find((entity) => entity.id === SECRET_ID)?.detail, undefined, 'an unmentioned entry never sends its prose');
    assert.ok(!JSON.stringify(providerRequests[calls].body).includes(UNRELATED_SECRET));
    assert.equal(job.state, 'review');
    const proposals = job.proposals as { updates?: Array<{ entryId: string; fact: string; evidence: Array<{ quote: string }> }> };
    assert.deepEqual(proposals.updates?.map((update) => [update.entryId, update.fact, update.evidence[0].quote]), [[NPC_ID, 'Mira asked the party about the Tidesong Bell.', 'She asked about the Tidesong Bell']]);
    assert.deepEqual((job.dropped as Array<{ kind: string; code: string }>).map((item) => [item.kind, item.code]), [['update', 'duplicate_update'], ['update', 'update_unknown_entry'], ['update', 'update_unknown_entry'], ['update', 'duplicate_update']]);

    const accepted = await main.request(`/api/preview/ai/jobs/${String(job.id)}/accept`, { method: 'POST', cookie: main.cookie, body: { characterId: FIXTURE_ID } });
    assert.equal(accepted.status, 200);
    const delta = ((await accepted.json()) as { delta: { updates?: Array<{ entryId: string; fact: string; quote: string }>; newEntries: unknown[] } }).delta;
    assert.deepEqual(delta.updates, [{ entryId: NPC_ID, fact: 'Mira asked the party about the Tidesong Bell.', quote: 'She asked about the Tidesong Bell' }]);
    assert.equal(delta.newEntries.length, 0);

    const known = await failedJobFor('update-known', { newEntries: [], updates: [{ id: NPC_ID, fact: 'Keeper of the fictional Lantern Vault.', quote: 'Mira Voss' }] });
    expectDropped(known, 'already_known', 'a fact already in the entry');
  });

  await check('dense chunks: a full answer offers a follow-up round that sees the earlier cards', async () => {
    const names = ['Amber Lantern', 'Brass Compass', 'Cinder Mask', 'Dusk Lute', 'Ember Crown', 'Frost Dagger', 'Gilded Horn', 'Hollow Bell', 'Ivory Key', 'Jade Mirror', 'Kestrel Cloak', 'Lunar Shield', 'Moss Ring', 'Night Quiver', 'Onyx Chalice', 'Pale Banner', 'Quartz Idol', 'Rune Anvil', 'Silver Loom', 'Tidal Orb'];
    const detail = `## Hoard\n\nThe vault held ${names.join(', ')}.`;
    setEntryDetail(FIXTURE_ID, detail);
    const [chunk] = await chunkAiDocument(detail, { characterId: FIXTURE_ID, entryId: ENTRY_ID, kind: 'entry' });
    const card = (name: string, index: number) => ({ tempId: `tmp_c${index}`, type: 'loot', name, aliases: [], detail: 'Treasure.', quote: name });
    const jobOf = async (response: Response) => {
      const body = (await response.json()) as { job: { id: string }; deduplicated: boolean };
      return { job: await waitForJob(main, FIXTURE_ID, String(body.job.id)), deduplicated: body.deduplicated };
    };

    providerScenario = () => ({ status: 200, body: successEnvelope({ newEntities: names.slice(0, 16).map(card) }) });
    const { job: first } = await jobOf(await submit(main, FIXTURE_ID, chunk));
    assert.equal(first.state, 'review');
    assert.equal(first.moreAvailable, true, 'a full answer offers another round');
    assert.equal(first.round, undefined);

    const calls = providerRequests.length;
    providerScenario = () => ({ status: 200, body: successEnvelope({ newEntities: names.slice(10).map(card) }) });
    const { job: second } = await jobOf(await submit(main, FIXTURE_ID, chunk, ENTRY_ID, String(first.id)));
    assert.equal(providerRequests.length, calls + 1);
    const payload = JSON.parse((providerRequests[calls].body.messages as Array<{ content: string }>)[1].content) as { alreadyProposed?: Array<{ name: string }> };
    assert.deepEqual(payload.alreadyProposed?.map((entity) => entity.name), names.slice(0, 16), 'the follow-up is told what the first round proposed');
    assert.equal(second.round, 1);
    assert.deepEqual((second.proposals as { newEntities: Array<{ name: string }> }).newEntities.map((entity) => entity.name), names.slice(16));
    assert.equal((second.dropped as Array<{ code: string }>).filter((item) => item.code === 'already_proposed').length, 6);
    assert.equal(second.moreAvailable, undefined, 'a short answer ends the chunk');

    const repeat = await jobOf(await submit(main, FIXTURE_ID, chunk, ENTRY_ID, String(first.id)));
    assert.equal(providerRequests.length, calls + 1, 'asking again for the same round reuses its cached answer');
    assert.equal(repeat.job.cacheHit, true);
    assert.equal(repeat.job.round, 1);

    const done = await submit(main, FIXTURE_ID, chunk, ENTRY_ID, String(second.id));
    assert.equal(done.status, 409);
    assert.equal(((await done.json()) as Record<string, unknown>).code, 'ai_no_more_proposals');
    const unknown = await submit(main, FIXTURE_ID, chunk, ENTRY_ID, 'job_missing');
    assert.equal(unknown.status, 404);

    const some = { newEntities: [card('Amber Lantern', 0) as never], relations: [] };
    assert.equal(moreAfter(0, true, some), true);
    assert.equal(moreAfter(0, true, { newEntities: [], relations: [] }), false, 'a full list of repeats ends the chunk');
    assert.equal(moreAfter(MAX_CHUNK_ROUNDS - 1, true, some), false, 'rounds are bounded');
    assert.equal(moreAfter(0, false, some), false);
  });

  await check('malformed envelope or wrong model fails the job', async () => {
    const noUsage = await failedJobFor('no-usage', validProposals('x'), {
      envelope: JSON.stringify({
        id: 'x',
        object: 'chat.completion',
        model: PREVIEW_AI_MODEL,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '{}' },
            finish_reason: 'stop',
          },
        ],
      }),
    });
    assert.equal(
      (noUsage.error as Record<string, unknown>).code,
      'provider_invalid_envelope',
    );
    const wrongModel = await failedJobFor('wrong-model', validProposals('x'), {
      envelope: successEnvelope(validProposals('x')).replace(
        PREVIEW_AI_MODEL,
        'other/model',
      ),
    });
    assert.equal(
      (wrongModel.error as Record<string, unknown>).code,
      'provider_model_mismatch',
    );
  });

  await check('source edit after response prevents publication', async () => {
    const text = `Gate-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const gatedChunk = await chunkOf(FIXTURE_ID, detail);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(gatedChunk.id)),
      gate,
    });
    const response = await submit(main, FIXTURE_ID, gatedChunk);
    assert.equal(response.status, 202);
    const body = (await response.json()) as { job: Record<string, unknown> };
    await waitForProviderCalls(providerCalls + 1);
    setEntryDetail(FIXTURE_ID, `## Session\n\n${text} (edited while running)`);
    release();
    const job = await waitForJob(main, FIXTURE_ID, String(body.job.id));
    assert.equal(job.state, 'stale');
    assert.equal(job.proposals, undefined);
    assert.equal(
      (job.error as Record<string, unknown> | undefined)?.code,
      'ai_source_stale',
    );
  });

  await check('deleted source and opt-out invalidate review jobs and acceptance', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Delete-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const deleteChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(deleteChunk.id)),
    });
    const submitted = await submit(main, FIXTURE_ID, deleteChunk);
    const submittedBody = (await submitted.json()) as { job: Record<string, unknown> };
    await waitForJob(main, FIXTURE_ID, String(submittedBody.job.id));
    const notes = notesOf(FIXTURE_ID);
    notes.entries = notes.entries.filter((entry) => entry.id !== ENTRY_ID);
    saveNotes(FIXTURE_ID, notes);
    const stale = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}?characterId=${FIXTURE_ID}`,
      { cookie: main.cookie },
    );
    const staleBody = (await stale.json()) as { job: Record<string, unknown> };
    assert.equal(staleBody.job.state, 'stale');
    assert.equal(staleBody.job.proposals, undefined);
    const accept = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(accept.status, 409);

    installFixtures();
    setEntryDetail(FIXTURE_ID, detail);
    const optOutChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(optOutChunk.id)),
    });
    const extra = await submit(main, FIXTURE_ID, optOutChunk);
    const extraBody = (await extra.json()) as { job: Record<string, unknown> };
    await waitForJob(main, FIXTURE_ID, String(extraBody.job.id));
    const optOut = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: false },
    });
    assert.equal(optOut.status, 200);
    const afterOptOut = await main.request(
      `/api/preview/ai/jobs/${extraBody.job.id}?characterId=${FIXTURE_ID}`,
      { cookie: main.cookie },
    );
    const afterOptOutBody = (await afterOptOut.json()) as { job: Record<string, unknown> };
    assert.equal(afterOptOutBody.job.state, 'stale');
    assert.equal(afterOptOutBody.job.proposals, undefined);
    const acceptAfterOptOut = await main.request(
      `/api/preview/ai/jobs/${extraBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(acceptAfterOptOut.status, 409);
  });

  await check('deleted character invalidates review jobs and acceptance', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detail = `## Session\n\nDeleted-character ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detail);
    const deletedChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(deletedChunk.id)),
    });
    const submitted = await submit(main, FIXTURE_ID, deletedChunk);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    await waitForJob(main, FIXTURE_ID, submittedBody.job.id);
    records.delete(FIXTURE_ID);
    const stale = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}?characterId=${FIXTURE_ID}`,
      { cookie: main.cookie },
    );
    const staleBody = (await stale.json()) as { job: Record<string, unknown> };
    assert.equal(staleBody.job.state, 'stale');
    assert.equal(staleBody.job.proposals, undefined);
    const accept = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(accept.status, 409);
    installFixtures();
  });

  await check('cancellation aborts publication and settles the call at its request bound', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Cancel-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const cancelChunk = await chunkOf(FIXTURE_ID, detail);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(cancelChunk.id)),
      gate,
    });
    const before = (await (await main.request('/api/preview/ai/status', { cookie: main.cookie })).json()) as { budget: { reservedMicros: number; spentMicros: number } };
    const submitted = await submit(main, FIXTURE_ID, cancelChunk);
    const submittedBody = (await submitted.json()) as { job: Record<string, unknown> };
    await waitForProviderCalls(providerCalls + 1);
    const cancelled = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/cancel?characterId=${FIXTURE_ID}`,
      { method: 'POST', cookie: main.cookie },
    );
    assert.equal(cancelled.status, 200);
    release();
    const job = await waitForJob(main, FIXTURE_ID, String(submittedBody.job.id));
    assert.equal(job.state, 'cancelled');
    assert.equal(job.proposals, undefined);
    const status = await main.request('/api/preview/ai/status', {
      cookie: main.cookie,
    });
    const statusBody = (await status.json()) as { budget: { reservedMicros: number; spentMicros: number } };
    // The provider may still bill an aborted call, but never beyond this
    // request's bound (prompt bytes + max_tokens), so no $0.19 hold remains.
    assert.equal(statusBody.budget.reservedMicros, before.budget.reservedMicros, 'no reservation left outstanding');
    const charged = statusBody.budget.spentMicros - before.budget.spentMicros;
    assert.ok(charged > 0 && charged < 5_000, `charged at the request bound (${charged} micros)`);
  });

  await check('duplicate submissions coalesce while active', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Dedup-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const dedupChunk = await chunkOf(FIXTURE_ID, detail);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(dedupChunk.id)),
      gate,
    });
    const before = providerCalls;
    const first = await submit(main, FIXTURE_ID, dedupChunk);
    const firstBody = (await first.json()) as { job: { id: string } };
    await waitForProviderCalls(before + 1);
    const second = await submit(main, FIXTURE_ID, dedupChunk);
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as {
      job: { id: string };
      deduplicated: boolean;
    };
    assert.equal(secondBody.deduplicated, true);
    assert.equal(secondBody.job.id, firstBody.job.id);
    assert.equal(providerCalls, before + 1);
    release();
    await waitForJob(main, FIXTURE_ID, firstBody.job.id);
  });

  await check('acceptance mints real IDs, returns a delta, and never writes a snapshot', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Accept-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const acceptChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(acceptChunk.id)),
    });
    const submitted = await submit(main, FIXTURE_ID, acceptChunk);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const review = await waitForJob(main, FIXTURE_ID, submittedBody.job.id);
    assert.equal(review.state, 'review');
    const beforePatches = pbPatchCount;
    const notesBefore = String(records.get(FIXTURE_ID)?.notes);
    const accepted = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID, expectedFingerprint: acceptChunk.fingerprint },
      },
    );
    assert.equal(accepted.status, 200);
    const acceptedBody = (await accepted.json()) as {
      delta: {
        newEntries: Array<Record<string, unknown>>;
        links: Array<Record<string, unknown>>;
        tempIdMap: Record<string, string>;
      };
    };
    assert.equal(acceptedBody.delta.newEntries.length, 1);
    const newEntry = acceptedBody.delta.newEntries[0];
    assert.match(String(newEntry.id), /^[0-9a-f-]{36}$/);
    assert.equal(acceptedBody.delta.links.length, 1);
    assert.equal(acceptedBody.delta.tempIdMap.tmp_bell, newEntry.id);
    assert.equal(String(records.get(FIXTURE_ID)?.notes), notesBefore);
    assert.equal(pbPatchCount, beforePatches);

    const again = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(again.status, 200);
    const againBody = (await again.json()) as {
      delta: { newEntries: Array<Record<string, unknown>> };
    };
    assert.equal(againBody.delta.newEntries[0].id, newEntry.id);

    setEntryDetail(FIXTURE_ID, `## Session\n\n${text} edited after acceptance`);
    const staleAccept = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(staleAccept.status, 409);
  });

  await check('dismiss clears review results and blocks acceptance', async () => {
    installFixtures();
    const consent = await main.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: main.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Dismiss-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const dismissChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(dismissChunk.id)),
    });
    const submitted = await submit(main, FIXTURE_ID, dismissChunk);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    await waitForJob(main, FIXTURE_ID, submittedBody.job.id);
    const dismissed = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/dismiss?characterId=${FIXTURE_ID}`,
      { method: 'POST', cookie: main.cookie },
    );
    assert.equal(dismissed.status, 200);
    const dismissedBody = (await dismissed.json()) as { job: Record<string, unknown> };
    assert.equal(dismissedBody.job.state, 'dismissed');
    assert.equal(dismissedBody.job.proposals, undefined);
    const accept = await main.request(
      `/api/preview/ai/jobs/${submittedBody.job.id}/accept`,
      {
        method: 'POST',
        cookie: main.cookie,
        body: { characterId: FIXTURE_ID },
      },
    );
    assert.equal(accept.status, 409);
  });

  await check('no key or unrelated prose appears in AI responses or logs', async () => {
    for (const body of aiResponses) {
      assert.ok(!body.includes(TEST_KEY), 'key must never appear in an AI response');
    }
    for (const line of capturedLogs) {
      assert.ok(!line.includes(TEST_KEY), 'key must never appear in logs');
      assert.ok(!line.includes(UNRELATED_SECRET), 'unrelated prose must never appear in logs');
    }
  });

  await check('rate limit rejects a second unique submission', async () => {
    resetProviderState();
    installFixtures();
    const limited = await harness({ rateLimitMax: 1 });
    const consent = await limited.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: limited.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Rate-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const rateChunk = await chunkOf(FIXTURE_ID, detail);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(rateChunk.id)),
      gate,
    });
    const first = await submit(limited, FIXTURE_ID, rateChunk);
    assert.equal(first.status, 202);
    const firstBody = (await first.json()) as { job: { id: string } };
    await waitForProviderCalls(1);
    const generalText = '# Scratchpad\n\nA quiet dock at dawn.';
    const generalChunk = await chunkOf(FIXTURE_ID, generalText, null);
    const second = await submit(limited, FIXTURE_ID, generalChunk, null);
    assert.equal(second.status, 429);
    const secondBody = (await second.json()) as Record<string, unknown>;
    assert.equal(secondBody.code, 'ai_rate_limited');
    release();
    await waitForJob(limited, FIXTURE_ID, firstBody.job.id);
    await limited.stop();
  });

  await check('queue bounds and one active request are enforced', async () => {
    resetProviderState();
    installFixtures();
    const queued = await harness({ maxPending: 1, rateLimitMax: 100 });
    const consent = await queued.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: queued.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detailA = `## Session\n\nQueue A ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detailA);
    const chunkA = await chunkOf(FIXTURE_ID, detailA);
    const generalText = '# Scratchpad\n\nQueue B dock.';
    setGeneral(FIXTURE_ID, generalText);
    const chunkB = await chunkOf(FIXTURE_ID, generalText, null);
    const notes = notesOf(FIXTURE_ID);
    const npc = notes.entries.find((entry) => entry.id === NPC_ID);
    assert.ok(npc);
    npc.detail = 'Queue C keeps watch.';
    saveNotes(FIXTURE_ID, notes);
    const chunkC = await chunkOf(FIXTURE_ID, 'Queue C keeps watch.', NPC_ID);
    const releaseQueue: Array<() => void> = [];
    providerScenario = () => {
      const gate = new Promise<void>((resolve) => {
        releaseQueue.push(resolve);
      });
      return {
        status: 200,
        body: successEnvelope({ newEntities: [], relations: [] }),
        gate,
      };
    };
    const first = await submit(queued, FIXTURE_ID, chunkA);
    assert.equal(first.status, 202);
    const firstBody = (await first.json()) as { job: { id: string } };
    await waitForProviderCalls(1);
    await waitForGates(releaseQueue, 1);
    const second = await submit(queued, FIXTURE_ID, chunkB, null);
    assert.equal(second.status, 202);
    const secondBody = (await second.json()) as { job: { id: string } };
    const third = await submit(queued, FIXTURE_ID, chunkC, NPC_ID);
    assert.equal(third.status, 429);
    const thirdBody = (await third.json()) as Record<string, unknown>;
    assert.equal(thirdBody.code, 'ai_queue_full');
    assert.equal(providerMaxActive, 1);
    releaseQueue[0]?.();
    await waitForProviderCalls(2);
    await waitForGates(releaseQueue, 2);
    assert.equal(providerMaxActive, 1);
    releaseQueue[1]?.();
    await waitForJob(queued, FIXTURE_ID, firstBody.job.id);
    await waitForJob(queued, FIXTURE_ID, secondBody.job.id);
    await queued.stop();
  });

  await check('timeouts and unknown usage settle at the request bound and leave the cap usable', async () => {
    resetProviderState();
    installFixtures();
    const budgeted = await harness({
      budget: { capMicros: 80_000, reservationMicros: 40_000 },
      timeoutMs: 40,
    });
    const consent = await budgeted.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: budgeted.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Timeout-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const timeoutChunk = await chunkOf(FIXTURE_ID, detail);
    let releaseTimeout!: () => void;
    const timeoutGate = new Promise<void>((resolve) => {
      releaseTimeout = resolve;
    });
    providerScenario = () => ({ status: 200, body: '{}', gate: timeoutGate });
    const first = await submit(budgeted, FIXTURE_ID, timeoutChunk);
    assert.equal(first.status, 202);
    const firstBody = (await first.json()) as { job: { id: string } };
    const firstJob = await waitForJob(budgeted, FIXTURE_ID, firstBody.job.id);
    assert.equal(firstJob.state, 'failed');
    assert.equal((firstJob.error as Record<string, unknown>).code, 'provider_timeout');
    releaseTimeout();

    resetProviderState();
    providerScenario = () => ({ status: 500, body: '{}' });
    for (let attempt = 0; attempt < 3; attempt++) {
      const next = await submit(budgeted, FIXTURE_ID, timeoutChunk);
      assert.equal(next.status, 202, `attempt ${attempt + 2} is still admitted: earlier failures hold nothing`);
      const nextBody = (await next.json()) as { job: { id: string } };
      assert.equal((await waitForJob(budgeted, FIXTURE_ID, nextBody.job.id)).state, 'failed');
    }
    const status = await budgeted.request('/api/preview/ai/status', {
      cookie: budgeted.cookie,
    });
    const statusBody = (await status.json()) as {
      status: string;
      budget: { reservedMicros: number; spentMicros: number; remainingMicros: number };
    };
    assert.equal(statusBody.status, 'ready');
    assert.equal(statusBody.budget.reservedMicros, 0);
    assert.ok(statusBody.budget.spentMicros > 0 && statusBody.budget.spentMicros < 4 * 5_000, 'each failure is charged at its small request bound');
    await budgeted.stop();

    // A bound that exceeds the configured reservation is never settled: the
    // reservation stays outstanding (fail closed) and the cap is exhausted.
    resetProviderState();
    const tiny = await harness({ budget: { capMicros: 400, reservationMicros: 200 }, timeoutMs: 40 });
    const tinyConsent = await tiny.request('/api/preview/ai/consent', { method: 'POST', cookie: tiny.cookie, body: { characterId: FIXTURE_ID, enabled: true } });
    assert.equal(tinyConsent.status, 200);
    providerScenario = () => ({ status: 500, body: '{}' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const next = await submit(tiny, FIXTURE_ID, timeoutChunk);
      assert.equal(next.status, 202);
      const nextBody = (await next.json()) as { job: { id: string } };
      await waitForJob(tiny, FIXTURE_ID, nextBody.job.id);
    }
    const exhausted = await submit(tiny, FIXTURE_ID, timeoutChunk);
    assert.equal(exhausted.status, 503);
    assert.equal(((await exhausted.json()) as Record<string, unknown>).code, 'ai_budget_exhausted');
    await tiny.stop();
  });

  await check('trusted reported overrun settles, blocks future requests, and publishes nothing', async () => {
    resetProviderState();
    installFixtures();
    const overrun = await harness();
    const consent = await overrun.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: overrun.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const text = `Overrun-test ${TARGET_TEXT}`;
    const detail = `## Session\n\n${text}`;
    setEntryDetail(FIXTURE_ID, detail);
    const overrunChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 200,
      body: successEnvelope(validProposals(overrunChunk.id), {
        prompt_tokens: 1_100_000, // beyond DeepSeek V4 Flash's 1,048,576-token context
        completion_tokens: 0,
        total_tokens: 1_100_000,
        cost: 0.1,
      }),
    });
    const submitted = await submit(overrun, FIXTURE_ID, overrunChunk);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const job = await waitForJob(overrun, FIXTURE_ID, submittedBody.job.id);
    assert.equal(job.state, 'failed');
    assert.equal((job.error as Record<string, unknown>).code, 'provider_overrun');
    assert.equal(job.proposals, undefined);
    const status = await overrun.request('/api/preview/ai/status', {
      cookie: overrun.cookie,
    });
    const statusBody = (await status.json()) as { status: string };
    assert.equal(statusBody.status, 'provider_overrun_blocked');
    const next = await submit(overrun, FIXTURE_ID, overrunChunk);
    assert.equal(next.status, 503);
    const nextBody = (await next.json()) as Record<string, unknown>;
    assert.equal(nextBody.code, 'ai_provider_overrun_blocked');
    await overrun.stop();
  });

  await check('corrupt accounting fails AI closed while preview notes still work', async () => {
    resetProviderState();
    installFixtures();
    const dir = freshDir('corrupt');
    writeFileSync(path.join(dir, 'ledger.json'), '{"version":1,"broken":');
    const corrupt = await harness({ dir });
    const consent = await corrupt.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: corrupt.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const status = await corrupt.request('/api/preview/ai/status', {
      cookie: corrupt.cookie,
    });
    const statusBody = (await status.json()) as Record<string, unknown>;
    assert.equal(statusBody.status, 'accounting_error');
    const corruptChunk = await chunkOf(FIXTURE_ID, TARGET_TEXT);
    const extract = await submit(corrupt, FIXTURE_ID, corruptChunk);
    assert.equal(extract.status, 503);
    const extractBody = (await extract.json()) as Record<string, unknown>;
    assert.equal(extractBody.code, 'ai_accounting_error');
    const notesRead = await corrupt.request(
      `/api/collections/characters/records/${FIXTURE_ID}`,
      { cookie: corrupt.cookie },
    );
    assert.equal(notesRead.status, 200);
    assert.equal(providerCalls, 0);
    await corrupt.stop();
  });

  await check('ledger serializes concurrent reservations without corruption', async () => {
    const dir = freshDir('race');
    const ledger = new BudgetLedger({
      dir,
      capMicros: 80_000,
      reservationMicros: 40_000,
    });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, index) => ledger.reserve(`job-race-${index}`)),
    );
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result) => result.status === 'rejected' && result.reason instanceof LedgerError,
    );
    assert.equal(fulfilled.length, 2);
    assert.equal(rejected.length, 3);
    const raw = JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8')) as {
      reservations: unknown[];
    };
    assert.equal(raw.reservations.length, 2);
    assert.equal(ledger.status().reservedMicros, 80_000);
    assert.equal(ledger.status().remainingMicros, 0);
  });

  await check('ledger reservations survive a restart and month rollover', async () => {
    const dir = freshDir('rollover');
    let now = new Date('2026-01-31T23:00:00.000Z');
    const options = {
      dir,
      capMicros: 100_000,
      reservationMicros: 40_000,
      now: () => now,
    };
    const ledger = new BudgetLedger(options);
    const first = await ledger.reserve('job-month-1');
    now = new Date('2026-02-01T01:00:00.000Z');
    const restarted = new BudgetLedger(options);
    const status = restarted.status();
    assert.equal(status.monthUtc, '2026-02');
    assert.equal(status.reservedMicros, 40_000);
    assert.equal(status.remainingMicros, 60_000);
    const second = await restarted.reserve('job-month-2');
    assert.equal(restarted.status().reservedMicros, 80_000);
    const settled = await restarted.settle(first.reservationId, 1_000, false);
    assert.equal(settled.status.spentMicros, 0, 'the settled reservation belongs to January');
    assert.equal(settled.status.reservedMicros, 40_000);
    const untouched = await restarted.settle(second.reservationId, null, false);
    assert.equal(untouched.status.reservedMicros, 40_000);
  });

  await check('default $1 cap fits 5 shared reservations and refuses the 6th', async () => {
    const dir = freshDir('cap-fit');
    const ledger = new BudgetLedger({ dir });
    for (let index = 0; index < 5; index += 1) {
      await ledger.reserve(`job-fit-${index}`);
    }
    const status = ledger.status();
    assert.equal(status.capMicros, 1_000_000);
    assert.equal(status.reservedMicros, 950_000);
    assert.equal(status.remainingMicros, 50_000);
    assert.equal(status.outstandingCount, 5);
    await assert.rejects(
      () => ledger.reserve('job-fit-6'),
      (error: unknown) => error instanceof LedgerError && error.code === 'budget_exhausted',
    );
    assert.equal(statSync(path.join(dir, 'ledger.json')).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
  });

  await check('policy change fails closed without resetting existing reservations', async () => {
    const dir = freshDir('policy-change');
    const previous = new BudgetLedger({
      dir,
      capMicros: 100_000_000,
      reservationMicros: 40_000,
    });
    await previous.reserve('job-old-policy');
    const before = readFileSync(path.join(dir, 'ledger.json'), 'utf8');
    const next = new BudgetLedger({ dir });
    assert.throws(
      () => next.status(),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'accounting_policy_mismatch',
    );
    const after = readFileSync(path.join(dir, 'ledger.json'), 'utf8');
    assert.equal(after, before);
    assert.equal((JSON.parse(after) as { reservations: unknown[] }).reservations.length, 1);
  });

  await check('stale and unknown ledger locks are never stolen', async () => {
    const cases: Array<[string, string]> = [
      ['dead-pid', JSON.stringify({ pid: 999999, createdAt: new Date().toISOString() })],
      ['unknown', 'not-a-lock-file'],
    ];
    for (const [label, contents] of cases) {
      const dir = freshDir(`lock-${label}`);
      const lock = path.join(dir, 'ledger.lock');
      writeFileSync(lock, contents);
      const ledger = new BudgetLedger({ dir });
      await assert.rejects(
        () => ledger.reserve(`job-lock-${label}`),
        (error: unknown) => error instanceof LedgerError && error.code === 'accounting_locked',
      );
      assert.equal(existsSync(lock), true, `${label} lock must remain for explicit recovery`);
      rmSync(lock);
    }
  });

  await check('accounting persistence failure refuses before dispatch', async () => {
    const fileDir = path.join(TEST_ROOT, 'accounting-is-a-file');
    writeFileSync(fileDir, 'not a directory');
    const ledger = new BudgetLedger({ dir: fileDir });
    await assert.rejects(
      () => ledger.reserve('job-persistence-failure'),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'accounting_unavailable',
    );

    resetProviderState();
    installFixtures();
    const lockedDir = freshDir('dispatch-locked');
    writeFileSync(
      path.join(lockedDir, 'ledger.lock'),
      JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
    );
    const locked = await harness({ dir: lockedDir });
    const consent = await locked.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: locked.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detail = `## Session\n\nLocked-dispatch ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detail);
    const lockedChunk = await chunkOf(FIXTURE_ID, detail);
    const submitted = await submit(locked, FIXTURE_ID, lockedChunk);
    assert.equal(submitted.status, 202);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const job = await waitForJob(locked, FIXTURE_ID, submittedBody.job.id);
    assert.equal(job.state, 'failed');
    assert.equal((job.error as Record<string, unknown>).code, 'accounting_error');
    assert.equal(providerCalls, 0);
    await locked.stop();
  });

  await check('ledger overrun blocks and corrupt ledgers fail closed', async () => {
    const dir = freshDir('ledger-overrun');
    const ledger = new BudgetLedger({
      dir,
      capMicros: 100_000,
      reservationMicros: 40_000,
    });
    const reservation = await ledger.reserve('job-overrun');
    const settled = await ledger.settle(reservation.reservationId, 50_000, false);
    assert.equal(settled.reportedOverrun, true);
    assert.equal(settled.status.blocked, true);
    await assert.rejects(
      () => ledger.reserve('job-after-overrun'),
      (error: unknown) =>
        error instanceof LedgerError && error.code === 'provider_overrun_blocked',
    );

    const corruptDir = freshDir('ledger-corrupt');
    writeFileSync(path.join(corruptDir, 'ledger.json'), '{"bad":true}');
    const corrupt = new BudgetLedger({
      dir: corruptDir,
      capMicros: 100_000,
      reservationMicros: 40_000,
    });
    assert.throws(
      () => corrupt.status(),
      (error: unknown) => error instanceof LedgerError,
    );
  });

  await check('provider redirects are refused without following', async () => {
    resetProviderState();
    installFixtures();
    const redirects = await harness({ rateLimitMax: 100 });
    const consent = await redirects.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: redirects.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const detail = `## Session\n\nRedirect ${TARGET_TEXT}`;
    setEntryDetail(FIXTURE_ID, detail);
    const redirectChunk = await chunkOf(FIXTURE_ID, detail);
    providerScenario = () => ({
      status: 302,
      body: '',
      headers: { Location: '/target' },
    });
    const submitted = await submit(redirects, FIXTURE_ID, redirectChunk);
    const submittedBody = (await submitted.json()) as { job: { id: string } };
    const job = await waitForJob(redirects, FIXTURE_ID, submittedBody.job.id);
    assert.equal(job.state, 'failed');
    assert.equal(
      (job.error as Record<string, unknown>).code,
      'provider_redirect_refused',
    );
    assert.equal(providerTargetHits, 0);
    await redirects.stop();
  });

  await check('oversized aggregate provider requests fail before transport and reservation', async () => {
    resetProviderState();
    installFixtures();
    const dir = freshDir('admission');
    const admission = await harness({ rateLimitMax: 100, dir });
    const consent = await admission.request('/api/preview/ai/consent', {
      method: 'POST',
      cookie: admission.cookie,
      body: { characterId: FIXTURE_ID, enabled: true },
    });
    assert.equal(consent.status, 200);
    const ledgerFile = path.join(dir, 'ledger.json');
    const cases: Array<{
      label: string;
      detail: string;
      mutate?: (notes: NotesShape) => void;
      forbidden: string;
    }> = [
      {
        label: 'giant alias',
        detail: TARGET_TEXT,
        mutate: (notes) => {
          const npc = notes.entries.find((entry) => entry.id === NPC_ID);
          assert.ok(npc, 'NPC entry exists');
          npc.aliases = ['森'.repeat(300_000)];
        },
        forbidden: '森',
      },
      {
        label: 'giant known entity name',
        detail: TARGET_TEXT,
        mutate: (notes) => {
          const npc = notes.entries.find((entry) => entry.id === NPC_ID);
          assert.ok(npc, 'NPC entry exists');
          npc.name = 'a'.repeat(300_000);
          npc.aliases = ['Mira Voss'];
        },
        forbidden: 'aaaaaaaaaa',
      },
      {
        label: 'giant heading',
        detail: `# ${'見'.repeat(300_000)}\n\n${TARGET_TEXT}`,
        forbidden: '見',
      },
      {
        label: 'multilingual chunk',
        detail: '漢'.repeat(90_000),
        forbidden: '漢漢漢漢',
      },
      {
        label: 'JSON-escaped chunk',
        detail: '\u0001'.repeat(90_000),
        forbidden: '\u0001',
      },
    ];

    for (const item of cases) {
      resetProviderState();
      installFixtures();
      const notes = notesOf(FIXTURE_ID);
      item.mutate?.(notes);
      const target = notes.entries.find((entry) => entry.id === ENTRY_ID);
      assert.ok(target, 'target entry exists');
      target.detail = item.detail;
      saveNotes(FIXTURE_ID, notes);
      const chunk = await chunkOf(FIXTURE_ID, item.detail);
      const response = await submit(admission, FIXTURE_ID, chunk);
      assert.equal(response.status, 413, `${item.label} is rejected synchronously`);
      const body = (await response.json()) as { code: string; message: string };
      assert.equal(body.code, 'ai_source_too_large', `${item.label} code`);
      assert.match(body.message, /256000-byte provider input bound/, `${item.label} limit`);
      assert.match(body.message, /Nothing was sent and no budget was reserved/, `${item.label} effect`);
      assert.ok(body.message.length < 400, `${item.label} message stays bounded`);
      assert.ok(!body.message.includes(item.forbidden), `${item.label} prose is not echoed`);
      assert.equal(providerCalls, 0, `${item.label} makes no fake HTTP call`);
      assert.equal(existsSync(ledgerFile), false, `${item.label} writes no ledger reservation`);
    }

    const status = await admission.request(`/api/preview/ai/status?characterId=${FIXTURE_ID}`, {
      cookie: admission.cookie,
    });
    const statusBody = (await status.json()) as {
      budget: { spentMicros: number; reservedMicros: number };
    };
    assert.equal(statusBody.budget.spentMicros, 0);
    assert.equal(statusBody.budget.reservedMicros, 0);
    installFixtures();
    await admission.stop();
  });

  await check('aggregate byte admission is derived from the context and rejects exactly over the boundary', async () => {
    assert.equal(MAX_PROVIDER_INPUT_BYTES, 256_000);
    assert.equal(
      MAX_PROVIDER_INPUT_BYTES + CHAT_TEMPLATE_HEADROOM_TOKENS + MAX_TOKENS,
      CONTEXT_TOKENS,
    );
    assert.equal(MAX_REQUEST_TOKEN_BOUND, CONTEXT_TOKENS);
    installFixtures();
    const source = await loadSavedSource(
      async (characterId) => records.get(characterId) ?? null,
      {
        characterId: FIXTURE_ID,
        entryId: ENTRY_ID,
        chunkId: (await chunkOf(FIXTURE_ID, TARGET_TEXT)).id,
        versions: { promptVersion: 'verify-prompt', schemaVersion: 'verify-schema' },
      },
    );
    source.chunk.text = '漢'.repeat(70_000);
    const overhead =
      Buffer.byteLength(JSON.stringify(buildProviderBody(source)), 'utf8') -
      Buffer.byteLength(source.chunk.text, 'utf8');
    assert.ok(overhead > 0, 'schema/messages overhead is included');
    const filler = MAX_PROVIDER_INPUT_BYTES - overhead - Buffer.byteLength(source.chunk.text, 'utf8');
    assert.ok(filler > 0, 'boundary fixture fits below the ceiling');
    source.chunk.text += 'a'.repeat(filler);
    const prepared = prepareProviderRequest(source);
    assert.equal(prepared.bytes, MAX_PROVIDER_INPUT_BYTES);
    assert.equal(Buffer.byteLength(prepared.body, 'utf8'), MAX_PROVIDER_INPUT_BYTES);
    assert.ok(prepared.body.includes('"response_format"'), 'schema bytes are admitted');
    assert.ok(prepared.body.includes('websheet_note_extraction'), 'schema identity is admitted');
    assert.ok(Object.isFrozen(prepared), 'admitted request is immutable');
    source.chunk.text += 'a';
    assert.throws(
      () => prepareProviderRequest(source),
      (error: unknown) =>
        error instanceof ProviderAdmissionError &&
        error.inputBytes === MAX_PROVIDER_INPUT_BYTES + 1 &&
        error.message.includes('256000') &&
        !error.message.includes('aaaaaaaaaa'),
    );
  });

  await check('the admitted serialized body is dispatched verbatim and bypass is refused', async () => {
    installFixtures();
    const source = await loadSavedSource(
      async (characterId) => records.get(characterId) ?? null,
      {
        characterId: FIXTURE_ID,
        entryId: ENTRY_ID,
        chunkId: (await chunkOf(FIXTURE_ID, TARGET_TEXT)).id,
        versions: { promptVersion: 'verify-prompt', schemaVersion: 'verify-schema' },
      },
    );
    const prepared = prepareProviderRequest(source);
    const validated = prepared.body;
    assert.ok(validated.includes(TARGET_TEXT));
    source.chunk.text = 'MUTATED_AFTER_ADMISSION';
    source.context.headingPath.push('MUTATED_HEADING');
    source.entryName = 'MUTATED_NAME';
    source.relevantEntities[0]?.aliases.push('MUTATED_ALIAS');
    let dispatched = '';
    const capture: ProviderTransport = async (request) => {
      dispatched = request.body;
      return {
        status: 200,
        bodyText: JSON.stringify({
          model: PREVIEW_AI_MODEL,
          choices: [
            { message: { content: '{"newEntities":[],"relations":[]}' } },
          ],
          usage: DEFAULT_USAGE,
        }),
      };
    };
    await callProvider({
      key: TEST_KEY,
      request: prepared,
      transport: capture,
      signal: new AbortController().signal,
      profile: APP_PROVIDER_PROFILE,
    });
    assert.equal(dispatched, validated, 'transport body equals the validated string');
    assert.ok(dispatched.includes(TARGET_TEXT));
    assert.ok(!dispatched.includes('MUTATED_'));

    let forgedCalls = 0;
    const forged = {
      body: validated,
      bytes: Buffer.byteLength(validated, 'utf8'),
    } as unknown as PreparedProviderRequest;
    await assert.rejects(
      () =>
        callProvider({
          key: TEST_KEY,
          request: forged,
          transport: async () => {
            forgedCalls += 1;
            return { status: 200, bodyText: '{}' };
          },
          signal: new AbortController().signal,
        }),
      (error: unknown) =>
        error instanceof ProviderCallError && error.code === 'provider_request_invalid',
    );
    assert.equal(forgedCalls, 0, 'unprepared requests never reach transport');
  });

  await check('final provider boundary: the real endpoint was never contacted', async () => {
    assert.equal(providerTargetHits, 0);
  });
} finally {
  for (const harness of harnesses) {
    try {
      await harness.stop();
    } catch {
      // Best effort after a failed check.
    }
  }
  fakeProvider.closeAllConnections();
  mockPb.closeAllConnections();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
  await new Promise<void>((resolve) => mockPb.close(() => resolve()));
  console.log = originalConsole.log;
  console.error = originalConsole.error;
  console.warn = originalConsole.warn;
  rmSync(TEST_ROOT, { recursive: true, force: true });
  try {
    rmdirSync(path.join(ROOT, '.preview-ai'));
  } catch {
    // Keep a non-empty/operator-owned accounting directory.
  }
}

console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
