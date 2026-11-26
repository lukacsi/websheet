import { PreviewHttpError } from './security';

const PB_TIMEOUT_MS = 5000;

/**
 * Fixed-backend PocketBase request. There is deliberately no caller-supplied
 * target: redirects are rejected instead of followed so the preview can never
 * be bounced to another origin.
 */
export async function requestPb(
  pbBaseUrl: string,
  path: string,
  init: RequestInit,
  timeoutMs = PB_TIMEOUT_MS,
): Promise<Response> {
  const url = new URL(path, pbBaseUrl);
  if (url.origin !== pbBaseUrl) {
    throw new PreviewHttpError(502, 'backend_target_refused', 'Backend target is not the fixed preview PocketBase');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new PreviewHttpError(504, 'backend_timeout', 'Preview PocketBase request timed out');
    }
    throw new PreviewHttpError(502, 'backend_unavailable', 'Preview PocketBase is unavailable');
  }

  if (response.status >= 300 && response.status < 400) {
    throw new PreviewHttpError(502, 'backend_redirect_blocked', 'Preview PocketBase returned a redirect');
  }
  return response;
}

export async function pbJson(
  pbBaseUrl: string,
  path: string,
  init: RequestInit,
): Promise<{ response: Response; body: unknown }> {
  const response = await requestPb(pbBaseUrl, path, init);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { response, body };
}
