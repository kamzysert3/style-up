import { authHeaders, getProxyToken, getProxyUrl } from './settings';
import { fetchWithTimeout, isTimeoutError } from './timeout';

/** `network` and `auth` are the two the user can fix in Settings. */
export type ApiErrorKind = 'network' | 'auth' | 'server' | 'response';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** What to show for a failure, and whether Settings is where it gets fixed. */
export function describeError(
  err: unknown,
  fallback: string,
): { message: string; needsSettings: boolean } {
  return {
    message: err instanceof Error && err.message ? err.message : fallback,
    needsSettings: err instanceof ApiError && (err.kind === 'network' || err.kind === 'auth'),
  };
}

/** POST JSON to the proxy and return its parsed answer. Every failure is an ApiError. */
export async function postJson(path: string, body: object): Promise<Record<string, unknown>> {
  const [base, token] = await Promise.all([getProxyUrl(), getProxyToken()]);

  let response: Response;
  try {
    response = await fetchWithTimeout(
      `${base}${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
        body: JSON.stringify(body),
      },
      90_000,
    );
  } catch (err) {
    throw new ApiError(
      isTimeoutError(err)
        ? 'The scoring server took too long to answer.'
        : `Can't reach the scoring server at ${base}.`,
      'network',
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;

  if (!response.ok) {
    if (response.status === 404) {
      // An older proxy, or the notebook one, which only scores.
      throw new ApiError("This scoring server doesn't support wardrobe features.", 'server');
    }
    const detail =
      typeof obj?.error === 'string' && obj.error.trim()
        ? obj.error
        : `The scoring server answered with an error (${response.status}).`;
    throw new ApiError(detail, response.status === 401 ? 'auth' : 'server');
  }
  if (!obj) throw new ApiError('Server returned an unexpected response.', 'response');
  return obj;
}
