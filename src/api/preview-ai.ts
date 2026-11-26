import { z } from 'zod';
import { previewFetch } from './preview';
import { NOTE_ENTRY_TYPES, PREVIEW_AI_RELATION_KINDS, previewAiProposalSetSchema } from '@/types/preview-ai';

const errorSchema = z.object({ code: z.string(), message: z.string() });
const errorEnvelopeSchema = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
  error: z.union([errorSchema, z.string()]).optional(),
});
const integer = z.number().int().nonnegative();
export const aiStatusSchema = z.object({
  status: z.enum(['not_configured', 'ready', 'budget_exhausted', 'provider_overrun_blocked', 'accounting_error']),
  configured: z.boolean(), provider: z.literal('deepinfra'), model: z.literal('deepseek-ai/DeepSeek-V4-Flash-0731'),
  standardTier: z.literal(true), consentRequired: z.literal(true), characterConsent: z.boolean().optional(),
  budget: z.object({ monthUtc: z.string(), currency: z.literal('USD'), capMicros: integer, spentMicros: integer, reservedMicros: integer, remainingMicros: z.number().int(), reservationMicros: integer, accountingNote: z.string() }).optional(),
  error: errorSchema.optional(),
});
export const aiJobSchema = z.object({
  id: z.string(), characterId: z.string(), entryId: z.string().nullable(), chunkId: z.string(),
  state: z.enum(['queued', 'running', 'review', 'failed', 'cancelled', 'stale', 'budget_blocked', 'dismissed']),
  createdAt: z.string(), updatedAt: z.string(), cacheHit: z.boolean(), accepted: z.boolean(), queuePosition: integer.optional(),
  error: errorSchema.optional(), proposals: previewAiProposalSetSchema.optional(),
  dropped: z.array(z.object({ kind: z.enum(['entity', 'relation', 'update']), label: z.string().max(200), code: z.string().max(64) })).max(64).optional(),
  usage: z.object({ promptTokens: integer, completionTokens: integer, totalTokens: integer, costMicros: integer, reconciled: z.boolean(), reportedOverrun: z.boolean(), cached: z.boolean() }).optional(),
  round: integer.optional(), moreAvailable: z.boolean().optional(),
});
const noteSchema = z.object({
  id: z.uuid(), type: z.enum(NOTE_ENTRY_TYPES), name: z.string(), detail: z.string(), aliases: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(), links: z.array(z.object({ targetId: z.string(), kind: z.string().optional() })).optional(),
  fields: z.record(z.string(), z.string()).optional(), imageUrl: z.string().optional(), checked: z.boolean().optional(), createdAt: z.string(), updatedAt: z.string(),
});
const acceptSchema = z.object({ job: aiJobSchema, delta: z.object({
  acceptedJobId: z.string(), characterId: z.string(),
  source: z.object({ entryId: z.string().nullable(), chunkId: z.string(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }),
  newEntries: z.array(noteSchema), links: z.array(z.object({ sourceId: z.string(), targetId: z.string(), kind: z.enum(PREVIEW_AI_RELATION_KINDS) })),
  updates: z.array(z.object({ entryId: z.string(), fact: z.string().min(1).max(240), quote: z.string().max(500) })).max(8).optional(),
  tempIdMap: z.record(z.string(), z.uuid()),
}) });

export class PreviewAiClientError extends Error {
  /** The server's refusal code, when it sent one: the request was answered, not lost. */
  readonly code?: string;
  constructor(message: string, code?: string) { super(message); this.code = code; }
}
async function request<T>(path: string, schema: z.ZodType<T>, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await previewFetch(new URL(`/api/preview/ai/${path}`, window.location.origin), {
    method: body === undefined ? 'GET' : 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw: unknown = await response.json();
  if (!response.ok) {
    const parsed = errorEnvelopeSchema.safeParse(raw);
    const nested = parsed.success && typeof parsed.data.error === 'object' ? parsed.data.error : undefined;
    const code = nested?.code ?? (parsed.success ? parsed.data.code ?? (typeof parsed.data.error === 'string' ? parsed.data.error : undefined) : undefined);
    const message = nested?.message ?? (parsed.success ? parsed.data.message : undefined);
    throw new PreviewAiClientError(code ? `${code}${message ? `: ${message}` : ''}` : `AI request refused (${response.status})`, code);
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new PreviewAiClientError('AI response was not valid. No suggestions were applied.');
  return result.data;
}
const query = (characterId: string) => `characterId=${encodeURIComponent(characterId)}`;
export const previewAiClient = {
  status: (id: string, signal?: AbortSignal) => request(`status?${query(id)}`, aiStatusSchema, undefined, signal),
  consent: (characterId: string, enabled: boolean, signal?: AbortSignal) => request('consent', z.object({ characterId: z.string(), enabled: z.boolean(), status: aiStatusSchema }), { characterId, enabled }, signal),
  jobs: (id: string, signal?: AbortSignal) => request(`jobs?${query(id)}`, z.object({ jobs: z.array(aiJobSchema) }), undefined, signal),
  extract: (body: { characterId: string; entryId: string | null; chunkId: string; expectedFingerprint: string; continueJobId?: string }, signal?: AbortSignal) => request('extract', z.object({ job: aiJobSchema, deduplicated: z.boolean(), cached: z.boolean() }), body, signal),
  action: (id: string, jobId: string, action: 'cancel' | 'dismiss', signal?: AbortSignal) => request(`jobs/${encodeURIComponent(jobId)}/${action}?${query(id)}`, z.object({ job: aiJobSchema }), {}, signal),
  accept: (characterId: string, jobId: string, expectedFingerprint: string, signal?: AbortSignal) => request(`jobs/${encodeURIComponent(jobId)}/accept`, acceptSchema, { characterId, expectedFingerprint }, signal),
};
