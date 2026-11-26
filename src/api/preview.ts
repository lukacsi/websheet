/**
 * Browser-side glue for the isolated preview runtime.
 *
 * The per-launch capability is delivered through a dev-HTML meta tag, traded
 * once for an HttpOnly SameSite=Strict session cookie, and never placed in a
 * URL or persisted by this module. Production builds never enable this path.
 */

import {
  adoptPreviewWriteBase,
  completePreviewWrite,
  getPreviewWriteBase,
  getPreviewWriteBaseVersion,
  PREVIEW_READ_ID_HEADER,
  storePreviewReadEtag,
} from './preview-write-base';

const PREVIEW_CAP_META = 'websheet-preview-cap';
const PREVIEW_AI_META = 'websheet-preview-ai';
const CHARACTER_COLLECTION_PATH = '/api/collections/characters/records';

export interface PreviewRuntimeConfig {
  cap: string;
  aiStatus: string;
}

export function readPreviewRuntimeConfig(): PreviewRuntimeConfig | null {
  if (typeof document === 'undefined') return null;
  const capMeta = document.querySelector<HTMLMetaElement>(`meta[name="${PREVIEW_CAP_META}"]`);
  const cap = capMeta?.content ?? '';
  if (!cap) return null;
  const aiMeta = document.querySelector<HTMLMetaElement>(`meta[name="${PREVIEW_AI_META}"]`);
  return { cap, aiStatus: aiMeta?.content ?? 'not_configured' };
}

let sessionPromise: Promise<void> | null = null;

export function ensurePreviewSession(config: PreviewRuntimeConfig): Promise<void> {
  if (!sessionPromise) {
    sessionPromise = fetch('/api/preview/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ cap: config.cap }),
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Preview session bootstrap failed (${response.status})`);
        }
      })
      .catch((error: unknown) => {
        sessionPromise = null;
        throw error;
      });
  }
  return sessionPromise;
}

const characterWriteQueues = new Map<string, Promise<void>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function characterIdFromUrl(rawUrl: string): string | null {
  const url = new URL(rawUrl, window.location.origin);
  const match = url.pathname.match(/^\/api\/collections\/characters\/records\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function isCharacterCollectionUrl(rawUrl: string): boolean {
  return new URL(rawUrl, window.location.origin).pathname === CHARACTER_COLLECTION_PATH;
}

async function sendPreviewRequest(request: Request, characterId: string | null): Promise<Response> {
  const headers = new Headers(request.headers);
  const method = request.method.toUpperCase();
  const isCharacterWrite = characterId !== null && (method === 'PATCH' || method === 'PUT');
  const baseVersion = characterId ? getPreviewWriteBaseVersion(characterId) : 0;
  if (isCharacterWrite) {
    const etag = getPreviewWriteBase(characterId);
    if (etag) headers.set('If-Match', etag);
  }
  headers.set('Accept', 'application/json');

  const response = await fetch(
    new Request(request, {
      headers,
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    }),
  );

  if (!response.ok) return response;

  const etag = response.headers.get('ETag');
  if (!etag) return response;

  if (method === 'GET') {
    const readId = request.headers.get(PREVIEW_READ_ID_HEADER);
    if (readId) storePreviewReadEtag(readId, etag);
    return response;
  }

  if (characterId) {
    completePreviewWrite(characterId, etag, baseVersion);
    return response;
  }

  if (method === 'POST' && isCharacterCollectionUrl(request.url)) {
    const data: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (isRecord(data) && typeof data.id === 'string') {
      adoptPreviewWriteBase(data.id, etag);
    }
  }
  return response;
}

function enqueueCharacterWrite(
  characterId: string,
  task: () => Promise<Response>,
): Promise<Response> {
  const previous = characterWriteQueues.get(characterId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  characterWriteQueues.set(characterId, tail);
  void tail.finally(() => {
    if (characterWriteQueues.get(characterId) === tail) {
      characterWriteQueues.delete(characterId);
    }
  });
  return run;
}

/**
 * Custom fetch installed on the PocketBase SDK in preview mode. It waits for
 * the session bootstrap, serializes same-tab character writes, and attaches
 * the last response fingerprint as If-Match. It never refreshes the base
 * fingerprint after a stale conflict.
 */
export async function previewFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const config = readPreviewRuntimeConfig();
  if (!config) {
    throw new Error('Preview runtime metadata is missing; refusing to contact an API');
  }
  await ensurePreviewSession(config);

  const request = new Request(input instanceof URL ? input.href : input, init);
  const characterId = characterIdFromUrl(request.url);
  const method = request.method.toUpperCase();
  if (characterId && (method === 'PATCH' || method === 'PUT')) {
    return enqueueCharacterWrite(characterId, () => sendPreviewRequest(request, characterId));
  }
  return sendPreviewRequest(request, characterId);
}
