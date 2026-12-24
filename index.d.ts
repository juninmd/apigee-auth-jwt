import type { AxiosInstance } from 'axios';

/** Errors thrown by the library may carry the HTTP status of the token endpoint, 429 or 502. */
export interface ApigeeAuthError extends Error {
  /** 429: local rate limit. 502: the endpoint answered without a token. Otherwise, the endpoint status. */
  statusCode?: number;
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
 * The instance has no `baseURL`, and it keeps the token it was created with.
 *
 * @param host Absolute `https:` URL of the Apigee host. Loopback and private addresses are rejected.
 * @throws {TypeError} When the host or the credentials are invalid.
 */
export function axiosAuth(host: string, clientId: string, clientSecret: string): Promise<AxiosInstance>;
