import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

export class PreviewHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PreviewHttpError';
    this.status = status;
    this.code = code;
  }
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  if (leftBytes.length !== rightBytes.length) return false;
  return timingSafeEqual(leftBytes, rightBytes);
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies.set(name, value);
  }
  return cookies;
}

/** Deterministic JSON so a record fingerprint only changes when content changes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}

export function recordEtag(record: Record<string, unknown>): string {
  const digest = createHash('sha256').update(canonicalJson(record)).digest('hex');
  return `"${digest}"`;
}

export function setNoStoreHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent) return;
  const payload = Buffer.from(JSON.stringify(body));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(payload.length));
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(payload);
}

export function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  sendJson(res, status, { error: code, code, message }, extraHeaders);
}

export function requestPath(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', 'http://127.0.0.1');
}

export function assertHost(req: IncomingMessage, expectedHost: string): void {
  const actual = (req.headers.host ?? '').toLowerCase();
  if (actual !== expectedHost.toLowerCase()) {
    throw new PreviewHttpError(403, 'bad_host', 'Request host is not the preview BFF host');
  }
}

export function assertOrigin(
  req: IncomingMessage,
  webOrigin: string,
  requireOrigin: boolean,
): void {
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== webOrigin) {
    throw new PreviewHttpError(403, 'bad_origin', 'Request origin is not the preview web origin');
  }
  if (requireOrigin && origin === undefined) {
    throw new PreviewHttpError(403, 'missing_origin', 'Unsafe preview requests require an Origin header');
  }
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite === 'cross-site') {
    throw new PreviewHttpError(403, 'cross_site', 'Cross-site preview requests are not allowed');
  }
}

export async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      throw new PreviewHttpError(413, 'body_too_large', 'Request body is too large');
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export function parseJsonObject(buffer: Buffer): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new PreviewHttpError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PreviewHttpError(400, 'invalid_json', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

const PB_SYSTEM_FIELDS = new Set([
  'id',
  'collectionId',
  'collectionName',
  'created',
  'updated',
  'createdAt',
  'updatedAt',
]);

/** Do not let a browser-supplied payload override PocketBase metadata fields. */
export function stripPbSystemFields(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !PB_SYSTEM_FIELDS.has(key)));
}
