import type { AxiosInstance } from 'axios';

/** Errors thrown by the library may carry the HTTP status of the token endpoint, 429 or 502. */
export interface ApigeeAuthError extends Error {
  /** 429: local rate limit. 502: the endpoint answered without a token. Otherwise, the endpoint status. */
  statusCode?: number;
  /** On a 429, how many milliseconds to wait before asking for another token. */
  retryAfterMs?: number;
  /** Network error code from axios or Node.js, such as `ECONNABORTED`. */
  code?: string;
}

/**
 * Returns the access token, from the in-memory cache when it is still valid.
 *
 * @param host Absolute `https:` URL of the Apigee host. Loopback and private addresses are rejected.
 * @throws {TypeError} When the host or the credentials are invalid.
 */
export function getToken(host: string, clientId: string, clientSecret: string): Promise<string>;

/**
 * Returns an axios instance that sends `Authorization: Bearer <token>`.
 * The instance has no `baseURL`. It renews the token when it expires, so any request can also reject
 * with an {@link ApigeeAuthError}. An `Authorization` header set by the caller is never replaced.
 *
 * @param host Absolute `https:` URL of the Apigee host. Loopback and private addresses are rejected.
 * @throws {TypeError} When the host or the credentials are invalid.
 */
export function axiosAuth(host: string, clientId: string, clientSecret: string): Promise<AxiosInstance>;

/** Token counters of this process, since it started or since the last `resetTokenMetrics()`. */
export interface TokenMetrics {
  /** Calls answered from the cache. */
  hits: number;
  /** Calls that found no valid token in the cache. */
  misses: number;
  /** Misses that joined a token request already in flight. */
  coalesced: number;
  /** Requests sent to the token endpoint. */
  requests: number;
  /** Token requests that failed, local rate limit included. */
  failures: number;
  /** `hits / (hits + misses)`, or 0 before the first call. */
  hitRate: number;
}

/** Returns a copy of the token counters. */
export function getTokenMetrics(): TokenMetrics;

/** Sets every token counter back to zero. The cached tokens stay. */
export function resetTokenMetrics(): void;
