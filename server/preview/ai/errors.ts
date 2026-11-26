/**
 * Static, sanitized error mapping at the AI service boundary. Provider bodies,
 * source prose, and keys are never included.
 */

import { PreviewHttpError } from '../security';
import { LedgerError } from './ledger-schema';
import { SourceError } from './source';

export function providerErrorMessage(code: string): string {
  switch (code) {
    case 'provider_timeout':
      return 'Provider request timed out; the reservation is retained';
    case 'provider_unauthorized':
      return 'Provider rejected the configured key';
    case 'provider_rate_limited':
      return 'Provider rate limit was reached';
    case 'provider_redirect_refused':
      return 'Provider redirect was refused';
    case 'provider_invalid_envelope':
      return 'Provider envelope was invalid; the reservation is retained';
    case 'provider_invalid_usage':
      return 'Provider usage was missing or ambiguous; the reservation is retained';
    case 'provider_invalid_content':
      return 'Provider content was not valid JSON';
    case 'provider_empty_content':
      return 'Provider returned no content';
    case 'provider_truncated':
      return 'Provider response was truncated';
    case 'provider_refused':
      return 'Provider refused the extraction';
    case 'provider_model_mismatch':
      return 'Provider reported a different model';
    case 'provider_response_too_large':
      return 'Provider response exceeded the size bound';
    case 'provider_request_invalid':
      return 'Provider request was refused before dispatch';
    case 'provider_http_error':
      return 'Provider returned an unsuccessful status';
    case 'provider_unreachable':
      return 'Provider could not be reached';
    case 'provider_overrun':
      return 'Provider reported usage above the configured reservation; AI is blocked';
    default:
      return 'Provider request failed';
  }
}

export function ledgerHttpError(error: LedgerError): PreviewHttpError {
  switch (error.code) {
    case 'budget_exhausted':
      return new PreviewHttpError(
        503,
        'ai_budget_exhausted',
        'AI preview monthly budget is exhausted',
      );
    case 'provider_overrun_blocked':
      return new PreviewHttpError(
        503,
        'ai_provider_overrun_blocked',
        'AI is blocked after provider-reported usage exceeded the configured bound',
      );
    default:
      return new PreviewHttpError(
        503,
        'ai_accounting_error',
        'AI accounting is unavailable; notes and preview remain usable',
      );
  }
}

export function sourceHttpError(error: SourceError): PreviewHttpError {
  if (error.code === 'source_not_found') {
    return new PreviewHttpError(404, 'ai_source_not_found', 'Saved note source no longer exists');
  }
  if (error.code === 'source_too_large') {
    return new PreviewHttpError(
      413,
      'ai_source_too_large',
      'Saved note source exceeds the extraction size bound',
    );
  }
  return new PreviewHttpError(
    409,
    'ai_source_stale',
    'Saved note source is no longer current',
  );
}

export function statusError(code: string): { code: string; message: string } {
  return {
    code,
    message:
      code === 'provider_reported_overrun'
        ? 'Provider-reported usage exceeded the configured reservation; further AI requests are blocked'
        : 'AI accounting is unavailable; notes and preview remain usable',
  };
}
