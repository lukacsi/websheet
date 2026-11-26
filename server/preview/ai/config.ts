/**
 * Fixed provider policy and the only worktree secret file this preview reads.
 *
 * The key is read from `<worktree>/.env.ai` by the Node BFF. It is never read
 * from an ambient environment variable, never bundled into the browser, and
 * never placed in a response, job, or log.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PREVIEW_AI_APP_MODEL,
  PREVIEW_AI_CURRENCY,
  PREVIEW_AI_MODEL,
  PREVIEW_AI_PROVIDER,
} from '../../../src/types/preview-ai';

export const DEEPINFRA_ENDPOINT =
  'https://api.deepinfra.com/v1/openai/chat/completions' as const;
export const PROVIDER_API_KEY_NAME = 'WEBSHEET_DEEPINFRA_API_KEY' as const;
export const PROVIDER_ENV_FILE = '.env.ai' as const;
export const AI_LEDGER_DIR = '.preview-ai' as const;

/** Published standard-tier prices, integer micro-USD per million tokens. */
export const INPUT_MICROS_PER_MILLION = 100_000;
export const OUTPUT_MICROS_PER_MILLION = 150_000;
export const CONTEXT_TOKENS = 262_144;
export const MAX_TOKENS = 2_048;
export const N_CHOICES = 1;

/**
 * Admission bound for the exact serialized provider request body (UTF-8).
 *
 * This is a local input size cap, not a proven token estimate. It contains
 * every message, note/context field, known entity name/alias/id, and the strict
 * response schema. For the original Qwen model every token consumes at least
 * one byte, so 256,000 bytes plus 4,096 template and 2,048 completion tokens
 * also fit its 262,144-token context:
 *   256,000 + 4,096 + 2,048 = 262,144.
 * The DeepSeek evaluation path reuses the same cap only to reject huge local
 * input; its reservation covers the full 1,048,576-token context instead of
 * assuming anything about DeepSeek tokenization.
 */
export const MAX_PROVIDER_INPUT_BYTES = 256_000;
export const CHAT_TEMPLATE_HEADROOM_TOKENS = 4_096;
export const MAX_REQUEST_TOKEN_BOUND =
  MAX_PROVIDER_INPUT_BYTES + CHAT_TEMPLATE_HEADROOM_TOKENS + MAX_TOKENS;

if (MAX_REQUEST_TOKEN_BOUND !== CONTEXT_TOKENS) {
  throw new Error('Provider input/template/output admission bounds must sum to CONTEXT_TOKENS');
}

export const MONTHLY_CAP_MICROS = 1_000_000;

/**
 * The default Qwen policy that wrote the existing ledger header. It is kept
 * verbatim so the combined policy can name it and the one-time migration can
 * prove it rewrites exactly that header.
 */
export const ORIGINAL_QWEN_POLICY = {
  provider: PREVIEW_AI_PROVIDER,
  model: PREVIEW_AI_MODEL,
  endpoint: DEEPINFRA_ENDPOINT,
  currency: PREVIEW_AI_CURRENCY,
  inputMicrosPerMillion: INPUT_MICROS_PER_MILLION,
  outputMicrosPerMillion: OUTPUT_MICROS_PER_MILLION,
  contextTokens: CONTEXT_TOKENS,
  maxTokens: MAX_TOKENS,
  monthlyCapMicros: 1_000_000,
  reservationMicros: 40_000,
} as const;

/** Digest of the ledger header written by the original Qwen-only policy. */
export const ORIGINAL_QWEN_POLICY_DIGEST =
  'a45297eab09d791562540e20c90a2bf7216d2d8489618ca95d84f6f7b5b57bc2' as const;

/** Reproduces the original header digest from the frozen policy values. */
export function legacyQwenPolicyDigest(): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        provider: ORIGINAL_QWEN_POLICY.provider,
        model: ORIGINAL_QWEN_POLICY.model,
        endpoint: ORIGINAL_QWEN_POLICY.endpoint,
        currency: ORIGINAL_QWEN_POLICY.currency,
        inputMicrosPerMillion: ORIGINAL_QWEN_POLICY.inputMicrosPerMillion,
        outputMicrosPerMillion: ORIGINAL_QWEN_POLICY.outputMicrosPerMillion,
        contextTokens: ORIGINAL_QWEN_POLICY.contextTokens,
        maxTokens: ORIGINAL_QWEN_POLICY.maxTokens,
        capMicros: ORIGINAL_QWEN_POLICY.monthlyCapMicros,
        reservationMicros: ORIGINAL_QWEN_POLICY.reservationMicros,
      }),
    )
    .digest('hex');
}

if (legacyQwenPolicyDigest() !== ORIGINAL_QWEN_POLICY_DIGEST) {
  throw new Error('Original Qwen ledger policy digest no longer reproduces; migration is unsafe');
}

/**
 * Evaluation-only DeepSeek profile verified against the public catalog on
 * 2026-11-17: standard tier, 60,000/180,000 micro-USD per million input/output
 * tokens, 1,048,576-token context, not deprecated between calls.
 */
export const DEEPSEEK_EVAL_MODEL = 'deepseek-ai/DeepSeek-V4-Flash-0731' as const;
if (DEEPSEEK_EVAL_MODEL !== PREVIEW_AI_APP_MODEL) {
  throw new Error('App extraction must use the DeepSeek profile already covered by the shared ledger policy');
}
export const EVAL_INPUT_MICROS_PER_MILLION = 60_000;
export const EVAL_OUTPUT_MICROS_PER_MILLION = 180_000;
export const EVAL_CONTEXT_TOKENS = 1_048_576;
export const EVAL_MAX_TOKENS = 2_048;
export const EVAL_REASONING_EFFORT = 'none' as const;

export const EVAL_POLICY = {
  profile: 'deepseek-evaluation-v1',
  purpose: 'evaluation-only',
  provider: PREVIEW_AI_PROVIDER,
  model: DEEPSEEK_EVAL_MODEL,
  endpoint: DEEPINFRA_ENDPOINT,
  currency: PREVIEW_AI_CURRENCY,
  inputMicrosPerMillion: EVAL_INPUT_MICROS_PER_MILLION,
  outputMicrosPerMillion: EVAL_OUTPUT_MICROS_PER_MILLION,
  contextTokens: EVAL_CONTEXT_TOKENS,
  maxTokens: EVAL_MAX_TOKENS,
  reasoningEffort: EVAL_REASONING_EFFORT,
} as const;

/** Full-context price of one evaluation call at the highest eval rate. */
export const EVAL_WORST_CASE_CONTEXT_MICROS = Math.ceil(
  (EVAL_CONTEXT_TOKENS *
    Math.max(EVAL_INPUT_MICROS_PER_MILLION, EVAL_OUTPUT_MICROS_PER_MILLION)) /
    1_000_000,
);

/** Retained for the Qwen context fit; the ledger reserves the eval bound. */
export const WORST_CASE_CONTEXT_MICROS = Math.ceil(
  (CONTEXT_TOKENS * Math.max(INPUT_MICROS_PER_MILLION, OUTPUT_MICROS_PER_MILLION)) / 1_000_000,
);

/**
 * One reservation size for every dispatch on the shared ledger, so no caller
 * can under-reserve by picking a cheaper model. The full-context evaluation
 * worst case (188,744 micro-USD) rounds up to the next cent: $0.19.
 */
export const RESERVATION_MICROS = Math.ceil(EVAL_WORST_CASE_CONTEXT_MICROS / 10_000) * 10_000;

if (RESERVATION_MICROS < EVAL_WORST_CASE_CONTEXT_MICROS) {
  throw new Error('Shared reservation must cover the evaluation worst case');
}

/** At the observed 15-30 output tokens/s, a full 2,048-token answer needs well over 60 s. */
export const PROVIDER_TIMEOUT_MS = 150_000;

/**
 * Provable upper bound for one admitted Qwen request: prompt tokens cannot exceed
 * the serialized body's UTF-8 bytes (byte-level BPE, see docs/preview-ai.md) and
 * completion is capped at MAX_TOKENS. Used to settle a dispatched call whose usage
 * never arrived (timeout, dropped connection) instead of holding the full shared
 * reservation forever.
 */
export function requestWorstCaseMicros(bodyBytes: number): number {
  // App jobs use the DeepSeek profile (byte-level BPE as well); its rates bound both models.
  const input = Math.max(INPUT_MICROS_PER_MILLION, EVAL_INPUT_MICROS_PER_MILLION);
  const output = Math.max(OUTPUT_MICROS_PER_MILLION, EVAL_OUTPUT_MICROS_PER_MILLION);
  return Math.ceil((bodyBytes * input + Math.max(MAX_TOKENS, EVAL_MAX_TOKENS) * output) / 1_000_000);
}
export const MAX_PROVIDER_RESPONSE_BYTES = 1_000_000;

export const PROMPT_VERSION = 'websheet-preview-ai-prompt-v3';
export const SCHEMA_VERSION = 'websheet-preview-ai-schema-v2';
export const LEDGER_VERSION = 1;

export const ACCOUNTING_NOTE =
  'Configured application accounting in integer micro-USD; not a provider invoice guarantee.';

/**
 * The shared ledger identity: the immutable original Qwen policy plus the
 * verified DeepSeek evaluation profile. A ledger header carries only this
 * digest, so both paths must agree on it before accounting.
 */
export const COMBINED_POLICY = {
  schema: 'websheet-preview-ai-combined-policy-v1',
  originalPolicyDigest: ORIGINAL_QWEN_POLICY_DIGEST,
  originalPolicy: ORIGINAL_QWEN_POLICY,
  evaluationPolicy: EVAL_POLICY,
} as const;

export interface BudgetOverrides {
  capMicros?: number;
  reservationMicros?: number;
}

export function effectiveBudget(overrides: BudgetOverrides = {}): {
  capMicros: number;
  reservationMicros: number;
} {
  const capMicros = overrides.capMicros ?? MONTHLY_CAP_MICROS;
  const reservationMicros = overrides.reservationMicros ?? RESERVATION_MICROS;
  if (!Number.isInteger(capMicros) || capMicros <= 0) {
    throw new Error('capMicros must be a positive integer');
  }
  if (
    !Number.isInteger(reservationMicros) ||
    reservationMicros <= 0 ||
    reservationMicros > capMicros
  ) {
    throw new Error('reservationMicros must be a positive integer no larger than the cap');
  }
  return { capMicros, reservationMicros };
}

export function ledgerPolicyDigest(overrides: BudgetOverrides = {}): string {
  const budget = effectiveBudget(overrides);
  return createHash('sha256')
    .update(
      JSON.stringify({
        schema: COMBINED_POLICY.schema,
        originalPolicyDigest: COMBINED_POLICY.originalPolicyDigest,
        originalPolicy: COMBINED_POLICY.originalPolicy,
        evaluationPolicy: COMBINED_POLICY.evaluationPolicy,
        capMicros: budget.capMicros,
        reservationMicros: budget.reservationMicros,
      }),
    )
    .digest('hex');
}

export interface ProviderKeyResult {
  key: string | null;
  /** Safe diagnostic only; never contains file content or the key. */
  problem?: 'unreadable' | 'invalid';
}

const KEY_VALUE_RE = /^[\x21-\x7E]{8,512}$/;
const MAX_ENV_AI_BYTES = 64 * 1024;

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/**
 * Parse only `WEBSHEET_DEEPINFRA_API_KEY` out of `.env.ai` content. Other keys
 * in that file are ignored and never inspected.
 */
export function parseProviderEnvFile(contents: string): ProviderKeyResult {
  let key: string | null = null;
  let invalid = false;
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) {
      if (line.startsWith(PROVIDER_API_KEY_NAME)) invalid = true;
      continue;
    }
    if (match[1] !== PROVIDER_API_KEY_NAME) continue;
    const value = unquote(match[2]);
    if (!value) continue;
    if (!KEY_VALUE_RE.test(value)) {
      invalid = true;
      continue;
    }
    if (key !== null && key !== value) {
      invalid = true;
      continue;
    }
    key = value;
  }
  if (invalid) return { key: null, problem: 'invalid' };
  return { key };
}

/** The optional, worktree-only provider key file. There is no other lookup. */
export function readWorktreeProviderKey(rootDir: string): ProviderKeyResult {
  const file = path.join(rootDir, PROVIDER_ENV_FILE);
  let contents: string;
  try {
    contents = readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { key: null };
    return { key: null, problem: 'unreadable' };
  }
  if (Buffer.byteLength(contents, 'utf8') > MAX_ENV_AI_BYTES) {
    return { key: null, problem: 'invalid' };
  }
  return parseProviderEnvFile(contents);
}
