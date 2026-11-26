/**
 * Authenticated AI proposal routes.
 *
 * Host/Origin/session are checked by the BFF before dispatch; these routes add
 * strict body/query validation and authorized-fixture scoping. There is no
 * arbitrary prompt, URL, endpoint, model, or browser-authoritative cost input.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  previewAiAcceptRequestSchema,
  previewAiConsentRequestSchema,
  previewAiExtractRequestSchema,
} from '../../../src/types/preview-ai';
import type { PreviewAiService } from '../ai/service';
import { PreviewHttpError, sendJson } from '../security';

const JOB_ROUTE_RE = /^\/api\/preview\/ai\/jobs\/([A-Za-z0-9_-]{1,64})(?:\/(cancel|dismiss|accept))?$/;

function parse<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  value: unknown,
  code: string,
  message: string,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new PreviewHttpError(400, code, message);
  return result.data;
}

export interface AiRouteDependencies {
  ai: PreviewAiService;
  isAuthorizedCharacter: (characterId: string) => boolean;
  requireSession: (req: IncomingMessage) => void;
  readJson: (req: IncomingMessage) => Promise<Record<string, unknown>>;
}

function queryCharacter(url: URL, required: boolean): string | null {
  for (const key of url.searchParams.keys()) {
    if (key !== 'characterId') {
      throw new PreviewHttpError(400, 'invalid_ai_query', 'Unsupported AI query parameter');
    }
  }
  const values = url.searchParams.getAll('characterId');
  if (values.length > 1) {
    throw new PreviewHttpError(400, 'invalid_ai_query', 'AI characterId must appear once');
  }
  const value = values[0]?.trim() ?? '';
  if (!value) {
    if (!required) return null;
    throw new PreviewHttpError(400, 'character_required', 'AI characterId is required');
  }
  if (value.length > 64) {
    throw new PreviewHttpError(400, 'invalid_ai_query', 'AI characterId is invalid');
  }
  return value;
}

export async function handleAiRoute(
  deps: AiRouteDependencies,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (!url.pathname.startsWith('/api/preview/ai/')) return false;
  deps.requireSession(req);

  if (url.pathname === '/api/preview/ai/status') {
    if (req.method !== 'GET') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI status requires GET');
    }
    const characterId = queryCharacter(url, false);
    if (characterId !== null && !deps.isAuthorizedCharacter(characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
    sendJson(res, 200, await deps.ai.status(characterId));
    return true;
  }

  if (url.pathname === '/api/preview/ai/consent') {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI consent requires POST');
    }
    if (!deps.ai.isConfigured()) {
      throw new PreviewHttpError(503, 'ai_not_configured', 'AI extraction is not configured');
    }
    const body = parse(
      previewAiConsentRequestSchema,
      await deps.readJson(req),
      'invalid_ai_consent',
      'AI consent body is invalid',
    );
    if (!deps.isAuthorizedCharacter(body.characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
    sendJson(res, 200, await deps.ai.setConsent(body.characterId, body.enabled));
    return true;
  }

  if (url.pathname === '/api/preview/ai/extract') {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI extraction requires POST');
    }
    if (!deps.ai.isConfigured()) {
      throw new PreviewHttpError(503, 'ai_not_configured', 'AI extraction is not configured');
    }
    const body = parse(
      previewAiExtractRequestSchema,
      await deps.readJson(req),
      'invalid_ai_extract',
      'AI extraction body is invalid',
    );
    if (!deps.isAuthorizedCharacter(body.characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
    const result = await deps.ai.submit(body);
    sendJson(res, result.statusCode, result.body);
    return true;
  }

  if (url.pathname === '/api/preview/ai/jobs') {
    if (req.method !== 'GET') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI job list requires GET');
    }
    const characterId = queryCharacter(url, true) as string;
    if (!deps.isAuthorizedCharacter(characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
    sendJson(res, 200, { jobs: await deps.ai.listJobs(characterId) });
    return true;
  }

  const match = url.pathname.match(JOB_ROUTE_RE);
  if (!match) {
    throw new PreviewHttpError(404, 'ai_job_not_found', 'AI job route was not found');
  }
  const [, jobId, action] = match;

  if (action === 'accept') {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI acceptance requires POST');
    }
    const body = parse(
      previewAiAcceptRequestSchema,
      await deps.readJson(req),
      'invalid_ai_accept',
      'AI acceptance body is invalid',
    );
    if (!deps.isAuthorizedCharacter(body.characterId)) {
      throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
    }
    sendJson(
      res,
      200,
      await deps.ai.accept(body.characterId, jobId, body.expectedFingerprint),
    );
    return true;
  }

  const characterId = queryCharacter(url, true) as string;
  if (!deps.isAuthorizedCharacter(characterId)) {
    throw new PreviewHttpError(403, 'fixture_unauthorized', 'Only preview fixture characters may use AI');
  }
  if (action === 'cancel') {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI cancellation requires POST');
    }
    sendJson(res, 200, { job: await deps.ai.cancel(characterId, jobId) });
    return true;
  }
  if (action === 'dismiss') {
    if (req.method !== 'POST') {
      throw new PreviewHttpError(405, 'method_not_allowed', 'AI dismissal requires POST');
    }
    sendJson(res, 200, { job: await deps.ai.dismiss(characterId, jobId) });
    return true;
  }
  if (req.method !== 'GET') {
    throw new PreviewHttpError(405, 'method_not_allowed', 'AI job read requires GET');
  }
  sendJson(res, 200, { job: await deps.ai.getJob(characterId, jobId) });
  return true;
}
