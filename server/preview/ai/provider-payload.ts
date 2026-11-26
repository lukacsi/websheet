/**
 * The exact minimal payload sent to the model: selected saved chunk, bounded
 * context, source-entry identity, relevant entity names/IDs/aliases and (app
 * body only) short detail excerpts of the entities the chunk mentions.
 *
 * The same module owns request admission: the complete serialized body is
 * built and measured once, rejected before reservation/dispatch when it
 * exceeds the conservative UTF-8 byte ceiling, and passed to the transport as
 * the immutable string that was validated.
 */

import { PREVIEW_AI_APP_MODEL, PREVIEW_AI_MODEL } from '../../../src/types/preview-ai';
import type { NoteEntryType } from '../../../src/types/character';
import { EVAL_MAX_TOKENS, EVAL_REASONING_EFFORT, MAX_PROVIDER_INPUT_BYTES, MAX_TOKENS } from './config';
import { COMPACT_PROPOSAL_RESPONSE_FORMAT, LEGACY_SYSTEM_PROMPT, PROPOSAL_RESPONSE_FORMAT, SYSTEM_PROMPT } from './provider-schema';

declare const preparedRequestBrand: unique symbol;

export interface PreparedProviderRequest {
  readonly body: string;
  readonly bytes: number;
  readonly [preparedRequestBrand]: true;
}

/** Exactly the fields the provider payload serializes; callers may supply them directly. */
export interface ProviderPayloadSource {
  entryId: string | null;
  entryName: string;
  entryType: NoteEntryType | null;
  chunk: { id: string; fingerprint: string; text: string };
  context: { headingPath: string[]; before: string; after: string };
  relevantEntities: Array<{
    id: string;
    name: string;
    aliases: string[];
    type: NoteEntryType;
  }>;
  /** Cards already proposed for other chunks of the same entry (large logs span several calls). */
  alreadyProposed?: Array<{ name: string; aliases: string[]; type: NoteEntryType }>;
  /** Detail excerpts by entity id; only the app body sends them (benchmark payloads stay comparable). */
  knownDetails?: Record<string, string>;
}

export const PROVIDER_INPUT_LIMIT_MESSAGE =
  `Saved note plus context, entity names/aliases and request schema exceeds the ${MAX_PROVIDER_INPUT_BYTES}-byte provider input bound; shorten the note, context or aliases. Nothing was sent and no budget was reserved.`;

export class ProviderAdmissionError extends Error {
  readonly code = 'provider_request_too_large';
  readonly inputBytes: number;
  readonly limitBytes = MAX_PROVIDER_INPUT_BYTES;

  constructor(inputBytes: number) {
    super(PROVIDER_INPUT_LIMIT_MESSAGE);
    this.name = 'ProviderAdmissionError';
    this.inputBytes = inputBytes;
  }
}

export function buildProviderPayload(source: ProviderPayloadSource): Record<string, unknown> {
  return {
    sourceEntry:
      source.entryId === null
        ? { kind: 'general' }
        : { id: source.entryId, name: source.entryName, type: source.entryType },
    note: {
      chunkId: source.chunk.id,
      fingerprint: source.chunk.fingerprint,
      text: source.chunk.text,
      headingPath: source.context.headingPath,
    },
    context: {
      before: source.context.before,
      after: source.context.after,
    },
    knownEntities: source.relevantEntities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      aliases: entity.aliases,
      type: entity.type,
    })),
    ...(source.alreadyProposed?.length ? { alreadyProposed: source.alreadyProposed } : {}),
  };
}

/** App payload: the shared payload plus each known entity's detail excerpt, for update suggestions. */
export function buildAppProviderPayload(source: ProviderPayloadSource): Record<string, unknown> {
  const details = source.knownDetails ?? {};
  return {
    ...buildProviderPayload(source),
    knownEntities: source.relevantEntities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      aliases: entity.aliases,
      type: entity.type,
      ...(details[entity.id] ? { detail: details[entity.id] } : {}),
    })),
  };
}

export function buildProviderBody(source: ProviderPayloadSource): Record<string, unknown> {
  return {
    model: PREVIEW_AI_APP_MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(buildAppProviderPayload(source)) },
    ],
    response_format: COMPACT_PROPOSAL_RESPONSE_FORMAT,
    max_tokens: EVAL_MAX_TOKENS,
    n: 1,
    stream: false,
    reasoning_effort: EVAL_REASONING_EFFORT,
  };
}

/** Legacy Qwen request (full schema, v1 prompt) for the benchmark's historical Qwen variant only. */
export function buildQwenProviderBody(source: ProviderPayloadSource): Record<string, unknown> {
  return {
    model: PREVIEW_AI_MODEL,
    messages: [
      { role: 'system', content: LEGACY_SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(buildProviderPayload(source)) },
    ],
    response_format: PROPOSAL_RESPONSE_FORMAT,
    max_tokens: MAX_TOKENS,
    n: 1,
    stream: false,
    chat_template_kwargs: { enable_thinking: false },
  };
}

export function prepareQwenProviderRequest(source: ProviderPayloadSource): PreparedProviderRequest {
  return admitProviderBody(JSON.stringify(buildQwenProviderBody(source)));
}

const admittedRequests = new WeakSet<object>();

/** Admission for any fixed-provider body; the returned brand is the only dispatchable value. */
export function admitProviderBody(body: string): PreparedProviderRequest {
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > MAX_PROVIDER_INPUT_BYTES) throw new ProviderAdmissionError(bytes);
  const prepared = Object.freeze({ body, bytes }) as PreparedProviderRequest;
  admittedRequests.add(prepared);
  return prepared;
}

export function prepareProviderRequest(source: ProviderPayloadSource): PreparedProviderRequest {
  return admitProviderBody(JSON.stringify(buildProviderBody(source)));
}

export function isPreparedProviderRequest(value: unknown): value is PreparedProviderRequest {
  return typeof value === 'object' && value !== null && admittedRequests.has(value);
}
