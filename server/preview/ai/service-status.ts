/**
 * Safe status projection: configuration, consent, and configured accounting
 * metadata. Never reads or returns provider credentials or source content.
 */

import {
  type PreviewAiBudgetStatus,
  type PreviewAiStatus,
  PREVIEW_AI_CURRENCY,
  PREVIEW_AI_APP_MODEL,
  PREVIEW_AI_PROVIDER,
} from '../../../src/types/preview-ai';
import { ACCOUNTING_NOTE } from './config';
import { statusError } from './errors';
import type { JobStore } from './job-store';
import { type BudgetLedger, LedgerError, type LedgerStatus } from './ledger';

export function buildStatus(options: {
  key: string | null;
  ledger: BudgetLedger;
  store: JobStore;
  characterId?: string | null;
}): PreviewAiStatus {
  const { key, ledger, store, characterId } = options;
  const base: PreviewAiStatus = {
    status: 'not_configured',
    configured: key !== null,
    provider: PREVIEW_AI_PROVIDER,
    model: PREVIEW_AI_APP_MODEL,
    standardTier: true,
    consentRequired: true,
    ...(characterId ? { characterConsent: store.consent.has(characterId) } : {}),
  };
  if (!key) return base;

  let ledgerStatus: LedgerStatus;
  try {
    ledgerStatus = ledger.status();
  } catch (error) {
    const code = error instanceof LedgerError ? error.code : 'accounting_error';
    return {
      ...base,
      status: 'accounting_error',
      error: statusError(code),
    };
  }
  const budget: PreviewAiBudgetStatus = {
    monthUtc: ledgerStatus.monthUtc,
    currency: PREVIEW_AI_CURRENCY,
    capMicros: ledgerStatus.capMicros,
    spentMicros: ledgerStatus.spentMicros,
    reservedMicros: ledgerStatus.reservedMicros,
    remainingMicros: ledgerStatus.remainingMicros,
    reservationMicros: ledgerStatus.reservationMicros,
    accountingNote: ACCOUNTING_NOTE,
  };
  if (ledgerStatus.blocked) {
    return {
      ...base,
      status: 'provider_overrun_blocked',
      budget,
      error: statusError('provider_reported_overrun'),
    };
  }
  return {
    ...base,
    status:
      ledgerStatus.remainingMicros < ledgerStatus.reservationMicros
        ? 'budget_exhausted'
        : 'ready',
    budget,
  };
}
