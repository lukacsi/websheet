/**
 * Transport seam for the fixed provider call. Tests inject a local HTTP fake;
 * production uses the default fetch implementation below. Neither can change
 * the endpoint, model, or payload.
 */

import { MAX_PROVIDER_RESPONSE_BYTES } from './config';

export interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

export interface ProviderHttpResponse {
  status: number;
  bodyText: string;
}

export type ProviderTransport = (request: ProviderRequest) => Promise<ProviderHttpResponse>;

async function readLimitedText(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('Provider response exceeded the configured size bound');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

/** Default transport. The injected test transport bypasses this, not the fixed URL. */
export const fetchProviderTransport: ProviderTransport = async (request) => {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    redirect: 'manual',
    signal: request.signal,
  });
  return { status: response.status, bodyText: await readLimitedText(response) };
};
