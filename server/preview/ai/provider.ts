/**
 * Fixed DeepInfra chat-completions client.
 *
 * One endpoint, one priced model, standard tier, one attempt, redirects
 * refused. Tests inject a transport explicitly; there is no endpoint/model
 * override reachable from HTTP or environment variables.
 *
 * Token-count-only responses are deliberately not reconciled: reasoning-
 * inclusive accounting is unverified, so the full reservation stays unless a
 * trusted provider-reported cost accompanies consistent counts.
 */

import { PREVIEW_AI_APP_MODEL, PREVIEW_AI_MODEL } from '../../../src/types/preview-ai';
import {
  CONTEXT_TOKENS,
  DEEPINFRA_ENDPOINT,
  EVAL_CONTEXT_TOKENS,
  EVAL_INPUT_MICROS_PER_MILLION,
  EVAL_OUTPUT_MICROS_PER_MILLION,
  INPUT_MICROS_PER_MILLION,
  MAX_PROVIDER_RESPONSE_BYTES,
  OUTPUT_MICROS_PER_MILLION,
  RESERVATION_MICROS,
} from './config';
import { providerEnvelopeSchema, type ProviderUsagePayload } from './provider-schema';
import {
  isPreparedProviderRequest,
  type PreparedProviderRequest,
} from './provider-payload';
import {
  fetchProviderTransport,
  type ProviderHttpResponse,
  type ProviderRequest,
  type ProviderTransport,
} from './provider-transport';

export {
  fetchProviderTransport,
  type ProviderHttpResponse,
  type ProviderRequest,
  type ProviderTransport,
};
export {
  PROVIDER_INPUT_LIMIT_MESSAGE,
  ProviderAdmissionError,
  admitProviderBody,
  buildProviderBody,
  buildProviderPayload,
  isPreparedProviderRequest,
  prepareProviderRequest,
  type PreparedProviderRequest,
  type ProviderPayloadSource,
} from './provider-payload';

/** Pricing/model identity used to reconcile one fixed provider call. */
export interface ProviderProfile {
  model: string;
  inputMicrosPerMillion: number;
  outputMicrosPerMillion: number;
  contextTokens: number;
  reservationMicros: number;
  /** Evaluation paths reject a missing or different reported model. */
  requireReportedModel: boolean;
}

export const QWEN_PROVIDER_PROFILE: ProviderProfile = {
  model: PREVIEW_AI_MODEL,
  inputMicrosPerMillion: INPUT_MICROS_PER_MILLION,
  outputMicrosPerMillion: OUTPUT_MICROS_PER_MILLION,
  contextTokens: CONTEXT_TOKENS,
  reservationMicros: RESERVATION_MICROS,
  requireReportedModel: false,
};

/** App extraction jobs: DeepSeek V4 Flash at the rates the shared ledger policy already records. */
export const APP_PROVIDER_PROFILE: ProviderProfile = {
  model: PREVIEW_AI_APP_MODEL,
  inputMicrosPerMillion: EVAL_INPUT_MICROS_PER_MILLION,
  outputMicrosPerMillion: EVAL_OUTPUT_MICROS_PER_MILLION,
  contextTokens: EVAL_CONTEXT_TOKENS,
  reservationMicros: RESERVATION_MICROS,
  requireReportedModel: true,
};

export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Reconciled configured-rate cost; 0 when no trusted cost was reported. */
  costMicros: number;
  /** True only when trusted reported cost and consistent counts were present. */
  reconciled: boolean;
  reportedOverrun: boolean;
}

export interface ProviderCallResult {
  rawContent: unknown;
  usage: ProviderUsage;
}

export class ProviderCallError extends Error {
  readonly code: string;
  readonly usage?: ProviderUsage;

  constructor(code: string, message: string, usage?: ProviderUsage) {
    super(message);
    this.name = 'ProviderCallError';
    this.code = code;
    if (usage) this.usage = usage;
  }
}

function computeUsage(raw: ProviderUsagePayload, profile: ProviderProfile): ProviderUsage {
  const promptTokens = raw.prompt_tokens;
  const completionTokens = raw.completion_tokens;
  const totalTokens = raw.total_tokens ?? promptTokens + completionTokens;
  if (
    !Number.isSafeInteger(promptTokens) ||
    !Number.isSafeInteger(completionTokens) ||
    !Number.isSafeInteger(totalTokens)
  ) {
    throw new ProviderCallError('provider_invalid_usage', 'Provider usage is not a safe integer');
  }
  if (raw.total_tokens !== undefined && raw.total_tokens !== promptTokens + completionTokens) {
    throw new ProviderCallError('provider_invalid_usage', 'Provider usage totals are ambiguous');
  }
  const counterCostMicros =
    Math.ceil((promptTokens * profile.inputMicrosPerMillion) / 1_000_000) +
    Math.ceil((completionTokens * profile.outputMicrosPerMillion) / 1_000_000);
  const hasReportedCost = raw.cost !== undefined || raw.estimated_cost !== undefined;
  if (!hasReportedCost) {
    // Token counts alone cannot verify reasoning-inclusive billing, so the
    // full reservation stays outstanding. A count that contradicts the
    // configured context/reservation bound is still a reported overrun and
    // must block further calls without inventing an actual cost.
    return {
      promptTokens,
      completionTokens,
      totalTokens,
      costMicros: 0,
      reconciled: false,
      reportedOverrun:
        totalTokens > profile.contextTokens || counterCostMicros > profile.reservationMicros,
    };
  }
  const reportedCostMicros = Math.ceil(
    Math.max(raw.cost ?? 0, raw.estimated_cost ?? 0) * 1_000_000,
  );
  if (!Number.isSafeInteger(reportedCostMicros)) {
    throw new ProviderCallError('provider_invalid_usage', 'Provider cost is not a safe integer');
  }
  const costMicros = Math.max(counterCostMicros, reportedCostMicros);
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    costMicros,
    reconciled: true,
    reportedOverrun:
      totalTokens > profile.contextTokens || costMicros > profile.reservationMicros,
  };
}

export async function callProvider(options: {
  key: string;
  request: PreparedProviderRequest;
  transport: ProviderTransport;
  signal: AbortSignal;
  profile?: ProviderProfile;
}): Promise<ProviderCallResult> {
  const profile = options.profile ?? QWEN_PROVIDER_PROFILE;
  if (!isPreparedProviderRequest(options.request)) {
    throw new ProviderCallError('provider_request_invalid', 'Provider request was not admitted');
  }
  let response: ProviderHttpResponse;
  try {
    response = await options.transport({
      url: DEEPINFRA_ENDPOINT,
      headers: {
        Authorization: `Bearer ${options.key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: options.request.body,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof ProviderCallError) throw error;
    throw new ProviderCallError('provider_unreachable', 'Provider request failed');
  }
  if (response.status >= 300 && response.status < 400) {
    throw new ProviderCallError('provider_redirect_refused', 'Provider redirect was refused');
  }
  if (response.status === 401 || response.status === 403) {
    throw new ProviderCallError('provider_unauthorized', 'Provider rejected the configured key');
  }
  if (response.status === 429) {
    throw new ProviderCallError('provider_rate_limited', 'Provider rate limit was reached');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ProviderCallError('provider_http_error', 'Provider returned an unsuccessful status');
  }
  if (Buffer.byteLength(response.bodyText, 'utf8') > MAX_PROVIDER_RESPONSE_BYTES) {
    throw new ProviderCallError('provider_response_too_large', 'Provider response exceeded the size bound');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.bodyText);
  } catch {
    throw new ProviderCallError('provider_invalid_envelope', 'Provider response is not valid JSON');
  }
  const envelope = providerEnvelopeSchema.safeParse(parsed);
  if (!envelope.success || !envelope.data.usage) {
    throw new ProviderCallError('provider_invalid_envelope', 'Provider envelope does not match the expected shape');
  }
  let usage: ProviderUsage;
  try {
    usage = computeUsage(envelope.data.usage, profile);
  } catch (error) {
    if (error instanceof ProviderCallError) throw error;
    throw new ProviderCallError('provider_invalid_usage', 'Provider usage is invalid');
  }
  const reportedModel = envelope.data.model;
  if (
    (profile.requireReportedModel && reportedModel === undefined) ||
    (reportedModel !== undefined && reportedModel !== profile.model)
  ) {
    throw new ProviderCallError('provider_model_mismatch', 'Provider reported a different model', usage);
  }
  const choice = envelope.data.choices[0];
  if (choice.finish_reason === 'length') {
    throw new ProviderCallError('provider_truncated', 'Provider response was truncated', usage);
  }
  if (choice.message.refusal) {
    throw new ProviderCallError('provider_refused', 'Provider refused the extraction request', usage);
  }
  if (typeof choice.message.content !== 'string' || !choice.message.content.trim()) {
    throw new ProviderCallError('provider_empty_content', 'Provider returned no JSON content', usage);
  }
  let rawContent: unknown;
  try {
    rawContent = JSON.parse(choice.message.content);
  } catch {
    throw new ProviderCallError('provider_invalid_content', 'Provider content is not valid JSON', usage);
  }
  return { rawContent, usage };
}

