/**
 * The only two benchmark targets, bound to their builder, profile and receipt
 * identity in one fixed table. There is no model/endpoint/price selector
 * reachable from the CLI, environment, or HTTP.
 */

import { PREVIEW_AI_MODEL } from '../../../../src/types/preview-ai';
import { DEEPSEEK_EVAL_MODEL } from '../config';
import {
  EVAL_PROVIDER_PROFILE,
  prepareEvalProviderRequest,
} from '../eval-provider';
import { prepareQwenProviderRequest } from '../provider-payload';
import {
  QWEN_PROVIDER_PROFILE,
  type PreparedProviderRequest,
  type ProviderPayloadSource,
  type ProviderProfile,
} from '../provider';
import { LEGACY_SYSTEM_PROMPT, PROPOSAL_JSON_SCHEMA } from '../provider-schema';
import { sha256Utf8 } from './schema';

export type BenchmarkVariantKey = 'qwen' | 'deepseek';

/**
 * Benchmark-only Qwen identity: same model, pricing and context as the HTTP
 * preview profile, but a benchmark dispatch must prove which model answered.
 */
const BENCHMARK_QWEN_PROFILE: ProviderProfile = {
  ...QWEN_PROVIDER_PROFILE,
  requireReportedModel: true,
};

export interface BenchmarkVariant {
  key: BenchmarkVariantKey;
  model: string;
  profile: ProviderProfile;
  prepare: (source: ProviderPayloadSource) => PreparedProviderRequest;
}

export const BENCHMARK_VARIANTS: readonly BenchmarkVariant[] = [
  {
    key: 'qwen',
    model: PREVIEW_AI_MODEL,
    profile: BENCHMARK_QWEN_PROFILE,
    prepare: prepareQwenProviderRequest,
  },
  {
    key: 'deepseek',
    model: DEEPSEEK_EVAL_MODEL,
    profile: EVAL_PROVIDER_PROFILE,
    prepare: prepareEvalProviderRequest,
  },
];

export const BENCHMARK_MODELS: readonly string[] = BENCHMARK_VARIANTS.map((variant) => variant.model);

export function benchmarkVariant(key: BenchmarkVariantKey): BenchmarkVariant {
  const variant = BENCHMARK_VARIANTS.find((candidate) => candidate.key === key);
  if (!variant) throw new Error(`Unknown benchmark variant: ${key}`);
  return variant;
}

/** Frozen prompt/schema identities that a run state is bound to. */
export function benchmarkPromptSchemaHashes(): { systemPromptSha256: string; schemaSha256: string } {
  return {
    systemPromptSha256: sha256Utf8(LEGACY_SYSTEM_PROMPT),
    schemaSha256: sha256Utf8(JSON.stringify(PROPOSAL_JSON_SCHEMA)),
  };
}
