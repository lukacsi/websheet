/**
 * Preview collection dispatcher: fixture characters use their CAS router; all
 * other allowlisted collections are fixed-target read-only proxies.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCatalogCollection, isPbId } from '../config';
import { requestPb } from '../pb';
import { PreviewHttpError } from '../security';
import { createCharacterRoutes } from './characters';

const CHARACTER_COLLECTION = 'characters';
const QUERY_KEYS = ['page', 'perPage', 'sort', 'filter', 'skipTotal', 'fields', 'expand'] as const;

interface CollectionRoute {
  collection: string;
  id?: string;
}

function parseCollectionRoute(pathname: string): CollectionRoute | null {
  const listMatch = pathname.match(/^\/api\/collections\/([a-z0-9_]+)\/records$/);
  if (listMatch) return { collection: listMatch[1] };
  const recordMatch = pathname.match(
    /^\/api\/collections\/([a-z0-9_]+)\/records\/([A-Za-z0-9]+)$/,
  );
  if (recordMatch) return { collection: recordMatch[1], id: recordMatch[2] };
  return null;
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

export interface CollectionsRoutes {
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void>;
  fetchCharacter(id: string): Promise<Record<string, unknown> | null>;
  authorizedCharacterIds(): string[];
  isAuthorizedCharacter(id: string): boolean;
}

export function createCollectionsRoutes(options: {
  pbBaseUrl: string;
  fixtureCharacterIds: string[];
  requireSession: (req: IncomingMessage) => void;
  readJson: (req: IncomingMessage) => Promise<Record<string, unknown>>;
}): CollectionsRoutes {
  const characters = createCharacterRoutes({
    pbBaseUrl: options.pbBaseUrl,
    fixtureCharacterIds: options.fixtureCharacterIds,
    readJson: options.readJson,
  });

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    options.requireSession(req);
    const route = parseCollectionRoute(url.pathname);
    if (!route) {
      throw new PreviewHttpError(404, 'route_not_allowed', 'Preview route is not allowed');
    }

    if (route.collection === CHARACTER_COLLECTION) {
      await characters.handle(req, res, route.id, url.search);
      return;
    }

    if (!isCatalogCollection(route.collection)) {
      throw new PreviewHttpError(
        404,
        'collection_refused',
        'Collection is not in the preview read allowlist',
      );
    }
    if (req.method !== 'GET') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'Catalog collections are read-only in preview');
    }

    const suffix = route.id === undefined ? '' : `/${encodeURIComponent(route.id)}`;
    if (route.id !== undefined && !isPbId(route.id)) {
      throw new PreviewHttpError(404, 'record_not_allowed', 'Catalog record id is invalid');
    }
    const response = await requestPb(
      options.pbBaseUrl,
      `/api/collections/${route.collection}/records${suffix}${sanitizedQuery(url.search)}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
    );
    await forwardPb(res, response);
  }

  return {
    handle,
    fetchCharacter: characters.fetchCharacter,
    authorizedCharacterIds: characters.authorizedCharacterIds,
    isAuthorizedCharacter: characters.isAuthorizedCharacter,
  };
}
