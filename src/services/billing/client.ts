// The two entitlement calls of spec 025 over fetch (injected, so it is testable): read the state, and ask the server to
// re-read it from the store right now (after a purchase or a restore). Never throws.
import { parseEntitlement, type EntitlementInfo } from './entitlement';

const TIMEOUT_MS = 8000;

export type EntitlementAnswer =
  | { kind: 'ok'; info: EntitlementInfo }
  /** No network, a timeout, a 5xx, or the store could not be asked: try again later. */
  | { kind: 'offline' }
  /** The session is not valid. */
  | { kind: 'unauthorized' };

export interface EntitlementClient {
  get(token: string): Promise<EntitlementAnswer>;
  refresh(token: string): Promise<EntitlementAnswer>;
}

export function createEntitlementClient(
  apiUrl: string | undefined,
  fetchImpl: typeof fetch = fetch,
): EntitlementClient | null {
  if (!apiUrl) return null;
  const base = apiUrl.replace(/\/$/, '');

  async function call(
    method: 'GET' | 'POST',
    path: string,
    token: string,
  ): Promise<EntitlementAnswer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (res.status === 401) return { kind: 'unauthorized' };
      if (res.status !== 200) return { kind: 'offline' };
      const info = parseEntitlement(await res.json().catch(() => null));
      return info ? { kind: 'ok', info } : { kind: 'offline' };
    } catch {
      return { kind: 'offline' };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get: (token) => call('GET', '/api/entitlement', token),
    refresh: (token) => call('POST', '/api/entitlement/refresh', token),
  };
}
