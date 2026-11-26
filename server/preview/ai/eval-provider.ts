/**
 * Evaluation-only DeepSeek request builder.
 *
 * Same system prompt, strict JSON schema, message layout and max_tokens as the
 * default Qwen path; only the model identity and reasoning control differ. The
 * exact serialized body is admitted once and dispatched verbatim.
 */

import {
  DEEPSEEK_EVAL_MODEL,
  EVAL_CONTEXT_TOKENS,
  EVAL_INPUT_MICROS_PER_MILLION,
  EVAL_MAX_TOKENS,
  EVAL_OUTPUT_MICROS_PER_MILLION,
  EVAL_REASONING_EFFORT,
  RESERVATION_MICROS,
} from './config';
import {
  admitProviderBody,
  buildProviderPayload,
  type PreparedProviderRequest,
  type ProviderPayloadSource,
} from './provider-payload';
import type { ProviderProfile } from './provider';
import { LEGACY_SYSTEM_PROMPT, PROPOSAL_RESPONSE_FORMAT } from './provider-schema';

export const EVAL_PROVIDER_PROFILE: ProviderProfile = {
  model: DEEPSEEK_EVAL_MODEL,
  inputMicrosPerMillion: EVAL_INPUT_MICROS_PER_MILLION,
  outputMicrosPerMillion: EVAL_OUTPUT_MICROS_PER_MILLION,
  contextTokens: EVAL_CONTEXT_TOKENS,
  reservationMicros: RESERVATION_MICROS,
  requireReportedModel: true,
};

export function buildEvalProviderBody(source: ProviderPayloadSource): Record<string, unknown> {
  return {
    model: DEEPSEEK_EVAL_MODEL,
    messages: [
      { role: 'system', content: LEGACY_SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify(buildProviderPayload(source)) },
    ],
    response_format: PROPOSAL_RESPONSE_FORMAT,
    max_tokens: EVAL_MAX_TOKENS,
    n: 1,
    stream: false,
    reasoning_effort: EVAL_REASONING_EFFORT,
  };
}

export function prepareEvalProviderRequest(
  source: ProviderPayloadSource,
): PreparedProviderRequest {
  return admitProviderBody(JSON.stringify(buildEvalProviderBody(source)));
}
