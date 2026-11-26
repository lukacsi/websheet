/**
 * Preview boundary regression checks.
 *
 * Uses a local mock PocketBase HTTP server, so no Docker, database, provider,
 * or live data is touched. Exercises the exact refusal/session/If-Match/CRUD
 * boundary the preview browser relies on.
 */
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPreviewBff } from '../server/preview/bff';
import { PREVIEW_WEB_ORIGIN } from '../server/preview/config';
import {
  adoptPreviewWriteBase,
  getPreviewWriteBase,
  resetPreviewWriteBases,
} from '../src/api/preview-write-base';

const CAP = 'test-cap-0123456789abcdef';
const FIXTURE_ID = 'fixture00000001';
const UNAUTHORIZED_ID = 'unauthorized001';
const REDIRECT_ID = 'redirectrecord1';
const CREATED_ID = 'newrecord000001';
const EVIL_ORIGIN = 'http://evil.example';

let pbPort = 0;
let updateCounter = 0;
const calls: string[] = [];
let redirectTargetHits = 0;
const records = new Map<string, Record<string, unknown>>();

records.set(FIXTURE_ID, {
  id: FIXTURE_ID,
  collectionId: 'pbc_preview_characters',
  collectionName: 'characters',
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-01T00:00:00.000Z',
  name: 'Ping Bo (TESTCOPY)',
  hp: 42,
  maxHp: 63,
  tempHp: 5,
  resources: [{ name: 'Focus', max: 6, used: 0, resetsOn: 'short' }],
});

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(payload.length));
  res.end(payload);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function nextUpdated(): string {
  updateCounter += 1;
  return new Date(1700000000000 + updateCounter * 1000).toISOString();
}

const mockPb = createServer((req, res) => {
  void (async () => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${pbPort}`);
    calls.push(`${method} ${url.pathname}`);

    if (method === 'GET' && url.pathname === '/api/health') {
      send(res, 200, { code: 200, message: 'healthy', data: {} });
      return;
    }

    if (method === 'GET' && url.pathname === '/redirect-target') {
      redirectTargetHits += 1;
      send(res, 200, { leaked: true });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/collections/classes/records') {
      send(res, 200, {
        page: 1,
        perPage: 30,
        items: [{ id: 'classrecord0001', name: 'Monk', edition: 'one' }],
        totalItems: 1,
        totalPages: 1,
      });
      return;
    }

    const classMatch = url.pathname.match(/^\/api\/collections\/classes\/records\/([A-Za-z0-9]+)$/);
    if (method === 'GET' && classMatch) {
      if (classMatch[1] === REDIRECT_ID) {
        res.statusCode = 302;
        res.setHeader('Location', `http://127.0.0.1:${pbPort}/redirect-target`);
        res.end();
        return;
      }
      send(res, 404, { code: 404, message: 'not found', data: {} });
      return;
    }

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

    const characterMatch = url.pathname.match(
      /^\/api\/collections\/characters\/records\/([A-Za-z0-9]+)$/,
    );
    if (method === 'GET' && characterMatch) {
      const record = records.get(characterMatch[1]);
      if (!record) {
        send(res, 404, { code: 404, message: 'not found', data: {} });
        return;
      }
      send(res, 200, record);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/collections/characters/records') {
      const body = await readJson(req);
      const record = {
        ...body,
        id: CREATED_ID,
        collectionId: 'pbc_preview_characters',
        collectionName: 'characters',
        created: '2026-01-01T00:00:00.000Z',
        updated: nextUpdated(),
      };
      records.set(CREATED_ID, record);
      send(res, 200, record);
      return;
    }

    if (method === 'PATCH' && characterMatch) {
      const existing = records.get(characterMatch[1]);
      if (!existing) {
        send(res, 404, { code: 404, message: 'not found', data: {} });
        return;
      }
      const body = await readJson(req);
      const updated = { ...existing, ...body, id: existing.id, updated: nextUpdated() };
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
  mockPb.listen(0, '127.0.0.1', () => {
    pbPort = (mockPb.address() as AddressInfo).port;
    resolve();
  });
});

const bff = createPreviewBff({
  host: '127.0.0.1',
  port: 0,
  webOrigin: PREVIEW_WEB_ORIGIN,
  pbBaseUrl: `http://127.0.0.1:${pbPort}`,
  cap: CAP,
  fixtureCharacterIds: [FIXTURE_ID],
  sessionTtlSeconds: 3600,
});
await bff.start();
const bffOrigin = bff.origin();

interface RequestOptions {
  method?: string;
  origin?: string;
  cookie?: string;
  body?: unknown;
  ifMatch?: string;
}

async function bffRequest(pathname: string, options: RequestOptions = {}): Promise<Response> {
  const headers = new Headers();
  if (options.origin !== undefined) headers.set('Origin', options.origin);
  if (options.cookie !== undefined) headers.set('Cookie', options.cookie);
  if (options.ifMatch !== undefined) headers.set('If-Match', options.ifMatch);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  return fetch(`${bffOrigin}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body,
    redirect: 'error',
  });
}

function sessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'bootstrap must set a cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const first = setCookie.split(';')[0];
  assert.match(first, /^ws_preview_session=[a-f0-9]{64}$/);
  return first;
}

let failed = 0;
let total = 0;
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

let cookie = '';
let fixtureEtag = '';

console.log('='.repeat(64));
console.log('preview runtime boundary checks (mock PocketBase, no Docker)');
console.log('='.repeat(64));

await check('health is public and reports not_configured AI', async () => {
  const response = await bffRequest('/api/preview/health');
  assert.equal(response.status, 200);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.service, 'websheet-preview-bff');
  assert.equal((body.ai as { status?: string }).status, 'not_configured');
});

await check('bootstrap rejects an unauthorized origin without backend traffic', async () => {
  const before = calls.length;
  const response = await bffRequest('/api/preview/bootstrap', {
    method: 'POST',
    origin: EVIL_ORIGIN,
    body: { cap: CAP },
  });
  assert.equal(response.status, 403);
  assert.equal(calls.length, before);
});

await check('bootstrap rejects a wrong or missing capability', async () => {
  const wrong = await bffRequest('/api/preview/bootstrap', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    body: { cap: 'wrong-cap-0123456789' },
  });
  assert.equal(wrong.status, 401);
  const missing = await bffRequest('/api/preview/bootstrap', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    body: {},
  });
  assert.equal(missing.status, 401);
});

await check('bootstrap exchanges the capability for an HttpOnly SameSite=Strict cookie', async () => {
  const response = await bffRequest('/api/preview/bootstrap', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    body: { cap: CAP },
  });
  assert.equal(response.status, 200);
  const text = await response.clone().text();
  assert.ok(!text.includes(CAP), 'capability must not be echoed');
  cookie = sessionCookie(response);
});

await check('session is required for collection reads', async () => {
  const before = calls.length;
  const response = await bffRequest('/api/collections/classes/records?page=1');
  assert.equal(response.status, 401);
  assert.equal(calls.length, before);
});

await check('fixed catalog reads work with a session', async () => {
  const response = await bffRequest('/api/collections/classes/records?page=1', { cookie });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { items?: unknown[] };
  assert.equal(body.items?.length, 1);
});

await check('admin and non-allowlisted routes are refused without backend traffic', async () => {
  for (const path of ['/api/collections', '/api/settings', '/_/']) {
    const before = calls.length;
    const response = await bffRequest(path, { cookie });
    assert.equal(response.status, 404, `${path} should be refused`);
    assert.equal(calls.length, before, `${path} must not reach PocketBase`);
  }
});

await check('fixture read returns a current ETag', async () => {
  const response = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, { cookie });
  assert.equal(response.status, 200);
  fixtureEtag = response.headers.get('etag') ?? '';
  assert.match(fixtureEtag, /^"[0-9a-f]{64}"$/);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.name, 'Ping Bo (TESTCOPY)');
});

await check('character update requires If-Match', async () => {
  const response = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    body: { hp: 41 },
  });
  assert.equal(response.status, 428);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.code, 'if_match_required');
});

await check('stale If-Match is rejected and never overwrites', async () => {
  const stale = `"${'0'.repeat(64)}"`;
  const response = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: stale,
    body: { hp: 1 },
  });
  assert.equal(response.status, 409);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.code, 'stale_write');
  assert.equal(response.headers.get('etag'), fixtureEtag);
});

await check('current If-Match updates the fixture and rotates the ETag', async () => {
  const response = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: fixtureEtag,
    body: { hp: 41 },
  });
  assert.equal(response.status, 200);
  const nextEtag = response.headers.get('etag') ?? '';
  assert.match(nextEtag, /^"[0-9a-f]{64}"$/);
  assert.notEqual(nextEtag, fixtureEtag);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.hp, 41);
  fixtureEtag = nextEtag;
});

await check('unauthorized fixture ids cannot be read or updated', async () => {
  const read = await bffRequest(`/api/collections/characters/records/${UNAUTHORIZED_ID}`, { cookie });
  assert.equal(read.status, 404);
  const before = calls.length;
  const update = await bffRequest(`/api/collections/characters/records/${UNAUTHORIZED_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: fixtureEtag,
    body: { hp: 2 },
  });
  assert.equal(update.status, 403);
  assert.equal(calls.length, before);
});

await check('fixture creation registers a new preview id', async () => {
  const response = await bffRequest('/api/collections/characters/records', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    body: { name: 'New Preview Fixture (TESTCOPY)', edition: 'one', abilities: {} },
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.id, CREATED_ID);
  assert.match(response.headers.get('etag') ?? '', /^"[0-9a-f]{64}"$/);
  assert.ok(bff.authorizedCharacterIds().includes(CREATED_ID));
});

await check('created preview id can be updated with its ETag', async () => {
  const read = await bffRequest(`/api/collections/characters/records/${CREATED_ID}`, { cookie });
  assert.equal(read.status, 200);
  const etag = read.headers.get('etag') ?? '';
  const response = await bffRequest(`/api/collections/characters/records/${CREATED_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: etag,
    body: { hp: 9 },
  });
  assert.equal(response.status, 200);
});

await check('concurrent same-base updates serialize to one success and one conflict', async () => {
  const current = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, { cookie });
  const etag = current.headers.get('etag') ?? '';
  const [left, right] = await Promise.all([
    bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
      method: 'PATCH',
      origin: PREVIEW_WEB_ORIGIN,
      cookie,
      ifMatch: etag,
      body: { hp: 30 },
    }),
    bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
      method: 'PATCH',
      origin: PREVIEW_WEB_ORIGIN,
      cookie,
      ifMatch: etag,
      body: { hp: 31 },
    }),
  ]);
  const statuses = [left.status, right.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);
  await left.arrayBuffer();
  await right.arrayBuffer();
});

await check('peek read preserves the CAS base and forces 409 until remote adoption', async () => {
  resetPreviewWriteBases();
  const load = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, { cookie });
  assert.equal(load.status, 200);
  const loadedEtag = load.headers.get('etag') ?? '';
  adoptPreviewWriteBase(FIXTURE_ID, loadedEtag);
  await load.arrayBuffer();

  const peer = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: loadedEtag,
    body: { hp: 50 },
  });
  assert.equal(peer.status, 200);
  await peer.arrayBuffer();

  const peek = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, { cookie });
  assert.equal(peek.status, 200);
  const peekEtag = peek.headers.get('etag') ?? '';
  assert.notEqual(peekEtag, loadedEtag);
  await peek.arrayBuffer();
  assert.equal(getPreviewWriteBase(FIXTURE_ID), loadedEtag);

  const staleWrite = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: getPreviewWriteBase(FIXTURE_ID),
    body: { hp: 51 },
  });
  assert.equal(staleWrite.status, 409);
  await staleWrite.arrayBuffer();

  adoptPreviewWriteBase(FIXTURE_ID, peekEtag);
  const resumed = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
    ifMatch: getPreviewWriteBase(FIXTURE_ID),
    body: { hp: 52 },
  });
  assert.equal(resumed.status, 200);
  await resumed.arrayBuffer();
});

await check('backend redirects fail closed and are not followed', async () => {
  const response = await bffRequest(`/api/collections/classes/records/${REDIRECT_ID}`, { cookie });
  assert.equal(response.status, 502);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.code, 'backend_redirect_blocked');
  assert.equal(redirectTargetHits, 0);
});

await check('unsafe requests require the exact preview origin', async () => {
  const response = await bffRequest(`/api/collections/characters/records/${FIXTURE_ID}`, {
    method: 'PATCH',
    cookie,
    body: { hp: 1 },
  });
  assert.equal(response.status, 403);
});

await check('AI stays an unconfigured stub with no provider work', async () => {
  const before = calls.length;
  const status = await bffRequest('/api/preview/ai/status', { cookie });
  assert.equal(status.status, 200);
  const statusBody = (await status.json()) as Record<string, unknown>;
  assert.equal(statusBody.status, 'not_configured');
  const extract = await bffRequest('/api/preview/ai/extract', {
    method: 'POST',
    origin: PREVIEW_WEB_ORIGIN,
    cookie,
  });
  assert.equal(extract.status, 503);
  const extractBody = (await extract.json()) as Record<string, unknown>;
  assert.equal(extractBody.error, 'ai_not_configured');
  assert.equal(calls.length, before);
});

await check('empty authorized allowlist lists nothing, denies unknown ids, and still allows blank creation', async () => {
  const emptyBff = createPreviewBff({
    host: '127.0.0.1',
    port: 0,
    webOrigin: PREVIEW_WEB_ORIGIN,
    pbBaseUrl: `http://127.0.0.1:${pbPort}`,
    cap: CAP,
    fixtureCharacterIds: [],
    sessionTtlSeconds: 3600,
  });
  await emptyBff.start();
  try {
    const origin = emptyBff.origin();
    const bootstrap = await fetch(`${origin}/api/preview/bootstrap`, {
      method: 'POST',
      headers: { Origin: PREVIEW_WEB_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cap: CAP }),
      redirect: 'error',
    });
    assert.equal(bootstrap.status, 200);
    const emptyCookie = sessionCookie(bootstrap);

    const list = await fetch(`${origin}/api/collections/characters/records`, {
      headers: { Cookie: emptyCookie },
      redirect: 'error',
    });
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as { items?: unknown[]; totalItems?: number };
    assert.deepEqual(listBody.items, []);
    assert.equal(listBody.totalItems, 0);

    const denied = await fetch(`${origin}/api/collections/characters/records/${FIXTURE_ID}`, {
      headers: { Cookie: emptyCookie },
      redirect: 'error',
    });
    assert.equal(denied.status, 404);

    const created = await fetch(`${origin}/api/collections/characters/records`, {
      method: 'POST',
      headers: {
        Origin: PREVIEW_WEB_ORIGIN,
        'Content-Type': 'application/json',
        Cookie: emptyCookie,
      },
      body: JSON.stringify({ name: 'Blank store (TESTCOPY)', edition: 'one', abilities: {} }),
      redirect: 'error',
    });
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as Record<string, unknown>;
    assert.ok(emptyBff.authorizedCharacterIds().includes(createdBody.id as string));
  } finally {
    await emptyBff.stop();
  }
});

await bff.stop();
mockPb.closeAllConnections();
await new Promise<void>((resolve) => mockPb.close(() => resolve()));

console.log('');
console.log(`${total - failed}/${total} checks passed`);
if (failed > 0) process.exitCode = 1;
