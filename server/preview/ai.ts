/**
 * Public barrel for the preview AI proposal backend.
 *
 * The browser never imports this file. The BFF builds a service from the
 * worktree `.env.ai` key in `main.ts`, or a disabled-by-default service when no
 * key is present.
 */

export {
  ACCOUNTING_NOTE,
  AI_LEDGER_DIR,
  COMBINED_POLICY,
  CONTEXT_TOKENS,
  DEEPINFRA_ENDPOINT,
  DEEPSEEK_EVAL_MODEL,
  EVAL_POLICY,
  INPUT_MICROS_PER_MILLION,
  MAX_TOKENS,
  MONTHLY_CAP_MICROS,
  ORIGINAL_QWEN_POLICY,
  ORIGINAL_QWEN_POLICY_DIGEST,
  OUTPUT_MICROS_PER_MILLION,
  PROMPT_VERSION,
  PROVIDER_ENV_FILE,
  PROVIDER_API_KEY_NAME,
  RESERVATION_MICROS,
  SCHEMA_VERSION,
  WORST_CASE_CONTEXT_MICROS,
  effectiveBudget,
  ledgerPolicyDigest,
  parseProviderEnvFile,
  readWorktreeProviderKey,
  type ProviderKeyResult,
} from './ai/config';
export {
  createPreviewAiService,
  PreviewAiServiceImpl,
  type PreviewAiService,
  type PreviewAiServiceOptions,
} from './ai/service';
export { BudgetLedger, LedgerError, type LedgerStatus } from './ai/ledger';
export {
  PROVIDER_INPUT_LIMIT_MESSAGE,
  ProviderAdmissionError,
  ProviderCallError,
  buildProviderBody,
  buildProviderPayload,
  callProvider,
  fetchProviderTransport,
  isPreparedProviderRequest,
  prepareProviderRequest,
  type PreparedProviderRequest,
  type ProviderCallResult,
  type ProviderHttpResponse,
  type ProviderRequest,
  type ProviderTransport,
  type ProviderUsage,
} from './ai/provider';
export {
  SourceError,
  loadSavedSource,
  type CharacterLoader,
  type SavedSource,
  type SavedSourceVersions,
} from './ai/source';
export {
  ProposalValidationError,
  validateProposalSet,
  type ProposalValidationContext,
} from './ai/validation';
