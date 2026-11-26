/**
 * Isolated preview BFF: session/bootstrap, fixed Host/Origin guards, and the
 * authenticated routing surface. Collection CAS lives in routes/collections.ts
 * and the AI proposal service lives in routes/ai.ts + ai/.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { assertLoopbackHttpUrl, type PreviewBffConfig } from './config';
import { createPreviewAiService, type PreviewAiService } from './ai/service';
import { createCollectionsRoutes } from './routes/collections';
import { handleAiRoute } from './routes/ai';
import { parseBootstrapBody } from './validation';
import {
  PreviewHttpError,
  assertHost,
  assertOrigin,
  constantTimeEqual,
  parseCookies,
  parseJsonObject,
  readBody,
  requestPath,
  sendError,
  sendJson,
  setNoStoreHeaders,
} from './security';

const SESSION_COOKIE = 'ws_preview_session';
const JSON_CONTENT_TYPE = 'application/json';
const MAX_JSON_BYTES = 2 * 1024 * 1024;

export interface PreviewBffAiDependencies {
  loadCharacter(characterId: string): Promise<Record<string, unknown> | null>;
}

export interface PreviewBffOptions {
  /** Programmatic test/launcher injection. The default is disabled-by-default. */
  createAi?: (deps: PreviewBffAiDependencies) => PreviewAiService;
}

export interface PreviewBff {
  server: Server;
  start(): Promise<void>;
  stop(): Promise<void>;
  origin(): string;
  authorizedCharacterIds(): string[];
}

function isJsonContentType(req: IncomingMessage): boolean {
  const value = req.headers['content-type'];
  return typeof value === 'string' && value.toLowerCase().startsWith(JSON_CONTENT_TYPE);
}

export function createPreviewBff(
  config: PreviewBffConfig,
  options: PreviewBffOptions = {},
): PreviewBff {
  const pbBaseUrl = assertLoopbackHttpUrl('pbBaseUrl', config.pbBaseUrl);
  const webOrigin = assertLoopbackHttpUrl('webOrigin', config.webOrigin);
  if (webOrigin !== config.webOrigin) throw new Error('webOrigin must be an origin');
  if (config.host !== '127.0.0.1') throw new Error('Preview BFF host must be 127.0.0.1');

  const sessions = new Map<string, number>();
  let expectedHost = '';
  let listening = false;

  function pruneSessions(): void {
    const now = Date.now();
    for (const [token, expiresAt] of sessions) {
      if (expiresAt <= now) sessions.delete(token);
    }
    while (sessions.size > 64) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
  }

  function requireSession(req: IncomingMessage): void {
    pruneSessions();
    const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE);
    if (!token || !sessions.has(token)) {
      throw new PreviewHttpError(401, 'session_required', 'Preview session is required');
    }
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (!isJsonContentType(req)) {
      throw new PreviewHttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
    }
    return parseJsonObject(await readBody(req, MAX_JSON_BYTES));
  }

  const collections = createCollectionsRoutes({
    pbBaseUrl,
    fixtureCharacterIds: config.fixtureCharacterIds,
    requireSession,
    readJson,
  });

  const ai = (options.createAi ??
    ((deps: PreviewBffAiDependencies) =>
      createPreviewAiService({
        key: null,
        dataDir: '.preview-ai',
        loadCharacter: deps.loadCharacter,
      })))({ loadCharacter: collections.fetchCharacter });

  async function handleBootstrap(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'Bootstrap requires POST');
    }
    const { cap } = parseBootstrapBody(await readJson(req));
    if (!constantTimeEqual(cap, config.cap)) {
      throw new PreviewHttpError(401, 'invalid_cap', 'Preview capability is invalid');
    }
    pruneSessions();
    const token = randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + config.sessionTtlSeconds * 1000);
    sendJson(
      res,
      200,
      { ok: true, ai: await ai.status() },
      {
        'Set-Cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${config.sessionTtlSeconds}`,
      },
    );
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = requestPath(req);
    assertHost(req, expectedHost);
    const unsafe = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    assertOrigin(req, webOrigin, unsafe);

    if (url.pathname === '/api/preview/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'websheet-preview-bff',
        mode: 'isolated-preview',
        ai: await ai.status(),
      });
      return;
    }

    if (url.pathname === '/api/preview/bootstrap') {
      await handleBootstrap(req, res);
      return;
    }

    if (
      await handleAiRoute(
        {
          ai,
          isAuthorizedCharacter: collections.isAuthorizedCharacter,
          requireSession,
          readJson,
        },
        req,
        res,
        url,
      )
    ) {
      return;
    }

    if (url.pathname.startsWith('/api/collections/')) {
      await collections.handle(req, res, url);
      return;
    }

    throw new PreviewHttpError(404, 'route_not_allowed', 'Preview route is not allowed');
  }

  const server = createServer((req, res) => {
    setNoStoreHeaders(res);
    void route(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof PreviewHttpError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      console.error(
        '[preview-bff] unhandled request error:',
        error instanceof Error ? error.message : error,
      );
      sendError(res, 500, 'internal_error', 'Preview BFF failed safely');
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 7000;
  server.keepAliveTimeout = 5000;

  return {
    server,
    async start(): Promise<void> {
      if (listening) return;
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          const address = server.address();
          if (!address || typeof address === 'string') {
            reject(new Error('Preview BFF did not obtain a TCP address'));
            return;
          }
          expectedHost = `${config.host}:${address.port}`;
          listening = true;
          resolve();
        });
      });
    },
    async stop(): Promise<void> {
      ai.stop();
      if (!listening) return;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      listening = false;
    },
    origin(): string {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Preview BFF is not listening');
      return `http://${config.host}:${address.port}`;
    },
    authorizedCharacterIds(): string[] {
      return collections.authorizedCharacterIds();
    },
  };
}
