/**
 * Preview fixture character CRUD with fixed PocketBase target and ETag CAS.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { isPbId } from '../config';
import { requestPb } from '../pb';
import { parseCharacterWriteBody } from '../validation';
import {
  PreviewHttpError,
  recordEtag,
  sendJson,
  stripPbSystemFields,
} from '../security';

const CHARACTER_COLLECTION = 'characters';
const QUERY_KEYS = ['page', 'perPage', 'sort', 'filter', 'skipTotal', 'fields', 'expand'] as const;

export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(key, tail);
    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizedQuery(search: string): string {
  const source = new URLSearchParams(search);
  const target = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = source.get(key);
    if (value !== null) target.set(key, value);
  }
  const serialized = target.toString();
  return serialized ? `?${serialized}` : '';
}

function withIdFilter(search: string, ids: string[]): string {
  const source = new URLSearchParams(search);
  const userFilter = source.get('filter');
  const idFilter = ids.map((id) => `id="${id}"`).join(' || ');
  if (!idFilter) return '';
  source.set('filter', userFilter ? `(${userFilter}) && (${idFilter})` : idFilter);
  return sanitizedQuery(`?${source.toString()}`);
}

export interface CharacterRoutes {
  handle(
    req: IncomingMessage,
    res: ServerResponse,
    id: string | undefined,
    search: string,
  ): Promise<void>;
  fetchCharacter(id: string): Promise<Record<string, unknown> | null>;
  authorizedCharacterIds(): string[];
  isAuthorizedCharacter(id: string): boolean;
}

export function createCharacterRoutes(options: {
  pbBaseUrl: string;
  fixtureCharacterIds: string[];
  readJson: (req: IncomingMessage) => Promise<Record<string, unknown>>;
}): CharacterRoutes {
  const authorizedCharacters = new Set<string>(options.fixtureCharacterIds);
  const locks = new KeyedSerialQueue();

  async function forwardPb(res: ServerResponse, response: Response): Promise<void> {
    const body = Buffer.from(await response.arrayBuffer());
    res.statusCode = response.status;
    res.setHeader(
      'Content-Type',
      response.headers.get('content-type') ?? 'application/json; charset=utf-8',
    );
    res.setHeader('Content-Length', String(body.length));
    res.end(body);
  }

  async function fetchCharacter(id: string): Promise<Record<string, unknown> | null> {
    const response = await requestPb(
      options.pbBaseUrl,
      `/api/collections/${CHARACTER_COLLECTION}/records/${encodeURIComponent(id)}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new PreviewHttpError(
        502,
        'backend_read_failed',
        'Preview PocketBase could not read the fixture',
      );
    }
    const body: unknown = await response.json();
    if (!isRecord(body)) {
      throw new PreviewHttpError(
        502,
        'backend_invalid_record',
        'Preview PocketBase returned an invalid record',
      );
    }
    return body;
  }

  function sendCharacter(
    res: ServerResponse,
    status: number,
    record: Record<string, unknown>,
    etag = recordEtag(record),
  ): void {
    sendJson(res, status, record, { ETag: etag });
  }

  async function handleCharacterList(
    req: IncomingMessage,
    res: ServerResponse,
    search: string,
  ): Promise<void> {
    if (req.method !== 'GET') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'Character collection only supports GET');
    }
    const ids = [...authorizedCharacters];
    if (ids.length === 0) {
      const perPage = Number(new URLSearchParams(search).get('perPage') ?? '30');
      sendJson(res, 200, {
        page: 1,
        perPage: Number.isInteger(perPage) && perPage > 0 ? perPage : 30,
        items: [],
        totalItems: 0,
        totalPages: 0,
      });
      return;
    }
    const query = withIdFilter(search, ids);
    const response = await requestPb(
      options.pbBaseUrl,
      `/api/collections/${CHARACTER_COLLECTION}/records${query}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
    );
    await forwardPb(res, response);
  }

  async function handleCharacterGet(res: ServerResponse, id: string): Promise<void> {
    if (!authorizedCharacters.has(id)) {
      throw new PreviewHttpError(404, 'fixture_not_found', 'Preview character not found');
    }
    const record = await fetchCharacter(id);
    if (!record) throw new PreviewHttpError(404, 'fixture_not_found', 'Preview character not found');
    sendCharacter(res, 200, record);
  }

  async function handleCharacterCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = stripPbSystemFields(parseCharacterWriteBody(await options.readJson(req)));
    const response = await requestPb(
      options.pbBaseUrl,
      `/api/collections/${CHARACTER_COLLECTION}/records`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      await forwardPb(res, response);
      return;
    }
    const record: unknown = await response.json();
    if (!isRecord(record) || typeof record.id !== 'string' || !isPbId(record.id)) {
      throw new PreviewHttpError(
        502,
        'backend_invalid_record',
        'Preview PocketBase returned an invalid created record',
      );
    }
    authorizedCharacters.add(record.id);
    sendCharacter(res, response.status, record);
  }

  async function handleCharacterUpdate(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
  ): Promise<void> {
    if (!authorizedCharacters.has(id)) {
      throw new PreviewHttpError(
        403,
        'fixture_unauthorized',
        'Only preview fixture characters may be updated',
      );
    }
    const body = stripPbSystemFields(parseCharacterWriteBody(await options.readJson(req)));
    const ifMatchHeader = req.headers['if-match'];
    const ifMatch = typeof ifMatchHeader === 'string' ? ifMatchHeader : null;

    await locks.run(id, async () => {
      const current = await fetchCharacter(id);
      if (!current) {
        throw new PreviewHttpError(404, 'fixture_not_found', 'Preview character not found');
      }
      const currentEtag = recordEtag(current);

      if (!ifMatch || !/^"[0-9a-f]{64}"$/.test(ifMatch)) {
        sendJson(
          res,
          428,
          {
            error: 'if_match_required',
            code: 'if_match_required',
            message: 'A current If-Match fingerprint is required for preview character updates',
            etag: currentEtag,
          },
          { ETag: currentEtag },
        );
        return;
      }

      if (ifMatch !== currentEtag) {
        sendJson(
          res,
          409,
          {
            error: 'stale_write',
            code: 'stale_write',
            message:
              'This character changed since it was loaded. Local edits in this tab are preserved; reload after copying anything you need to keep.',
            etag: currentEtag,
          },
          { ETag: currentEtag },
        );
        return;
      }

      const response = await requestPb(
        options.pbBaseUrl,
        `/api/collections/${CHARACTER_COLLECTION}/records/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        await forwardPb(res, response);
        return;
      }
      const updated: unknown = await response.json();
      if (!isRecord(updated)) {
        throw new PreviewHttpError(
          502,
          'backend_invalid_record',
          'Preview PocketBase returned an invalid updated record',
        );
      }
      sendCharacter(res, response.status, updated);
    });
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    id: string | undefined,
    search: string,
  ): Promise<void> {
    if (id === undefined) {
      if (req.method === 'GET') {
        await handleCharacterList(req, res, search);
        return;
      }
      if (req.method === 'POST') {
        await handleCharacterCreate(req, res);
        return;
      }
      throw new PreviewHttpError(405, 'method_not_allowed', 'Unsupported character collection method');
    }
    if (!isPbId(id)) {
      throw new PreviewHttpError(404, 'fixture_not_found', 'Preview character not found');
    }
    if (req.method === 'GET') {
      await handleCharacterGet(res, id);
      return;
    }
    if (req.method === 'PATCH') {
      await handleCharacterUpdate(req, res, id);
      return;
    }
    throw new PreviewHttpError(405, 'method_not_allowed', 'Unsupported character record method');
  }

  return {
    handle,
    fetchCharacter,
    authorizedCharacterIds: () => [...authorizedCharacters],
    isAuthorizedCharacter: (id: string) => authorizedCharacters.has(id),
  };
}
