// @ts-check
const { default: axios } = require('axios');
const crypto = require('crypto');
const qs = require('qs');

const cache = require('./cache');
const {
  RateLimiter,
  validateCredentials,
  validateHost,
  sanitizeError
} = require('./security');

const tokenRateLimiter = new RateLimiter();
const CACHE_KEY_PREFIX = 'access-token-apigee';
const DEFAULT_TTL_SECONDS = 3600;
const REQUEST_TIMEOUT_MS = 10 * 1000;
/** @type {Map<string, Promise<string>>} */
const inFlight = new Map();
const metrics = { hits: 0, misses: 0, coalesced: 0, requests: 0, failures: 0 };

function resetMetrics() {
  metrics.hits = 0;
  metrics.misses = 0;
  metrics.coalesced = 0;
  metrics.requests = 0;
  metrics.failures = 0;
}

function getMetrics() {
  const lookups = metrics.hits + metrics.misses;
  return {
    ...metrics,
    hitRate: lookups === 0 ? 0 : metrics.hits / lookups
  };
}

// One token per host + credentials; the secret only enters the key as a hash.
function cacheKey(host, clientId, clientSecret) {
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify([host.trim(), clientId, clientSecret]))
    .digest('hex');
  return `${CACHE_KEY_PREFIX}:${digest}`;
}

/**
 * @param {String} host
 * @param {String} clientId
 * @param {String} clientSecret
 * @returns Bearer Token
 */
async function getToken(host, clientId, clientSecret) {
  validateHost(host);
  validateCredentials(clientId, clientSecret);

  const key = cacheKey(host, clientId, clientSecret);
  const accessToken = cache.get(key);

  if (accessToken) {
    metrics.hits += 1;
    return accessToken;
  }
  metrics.misses += 1;

  return fetchToken(host, clientId, clientSecret, key);
}

/**
 * Token to use after `rejectedToken` got a 401. The cached entry is replaced only when a new token
 * arrives, so a failed renewal does not leave the other callers without one.
 * @param {String} host
 * @param {String} clientId
 * @param {String} clientSecret
 * @param {String} rejectedToken
 * @returns {Promise<string>}
 */
async function renewToken(host, clientId, clientSecret, rejectedToken) {
  const key = cacheKey(host, clientId, clientSecret);
  const cached = cache.get(key);
  if (cached && cached !== rejectedToken) {
    return cached; // someone else already renewed it
  }
  return fetchToken(host, clientId, clientSecret, key);
}

// Concurrent callers share one request instead of each spending
// rate-limit budget (and the 11th failing with 429).
async function fetchToken(host, clientId, clientSecret, key) {
  const pending = inFlight.get(key);
  if (pending) {
    metrics.coalesced += 1;
    return pending;
  }
  const request = requestToken(host, clientId, clientSecret, key);
  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    inFlight.delete(key);
  }
}

async function requestToken(host, clientId, clientSecret, key) {
  if (!tokenRateLimiter.tryConsume(host.trim())) {
    metrics.failures += 1;
    const error = new Error('Too many token requests. Please retry later.');
    error.statusCode = 429;
    error.retryAfterMs = tokenRateLimiter.retryAfterMs(host.trim());
    throw error;
  }

  const body = qs.stringify({
    'client_id': clientId,
    'client_secret': clientSecret
  });

  const config = {
    baseURL: host.trim(),
    url: '/oauth/jwt/client_credential/accesstoken',
    method: 'post',
    timeout: REQUEST_TIMEOUT_MS,
    // A redirect could bounce the client_secret POST to another host;
    // the token endpoint must answer directly.
    maxRedirects: 0,
    data: body,
    params: {
      grant_type: 'client_credentials'
    },
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
  };

  let data;
  metrics.requests += 1;
  try {
    const response = await axios.request(config);
    data = response.data;
  } catch (error) {
    metrics.failures += 1;
    throw sanitizeError(error);
  }

  if (!data || typeof data.access_token !== 'string' || data.access_token === '') {
    metrics.failures += 1;
    const error = new Error('Token endpoint returned an invalid response');
    error.statusCode = 502;
    throw error;
  }

  const ttl = cacheTtl(Number(data.expires_in));
  // node-cache treats ttl 0 as "never expire", so an expired token is not cached.
  if (ttl > 0) {
    cache.set(key, data.access_token, ttl);
  }
  return data.access_token;
}

// Expire 60 s early, or halfway for tokens that live less than two minutes.
function cacheTtl(expiresIn) {
  if (!Number.isFinite(expiresIn)) {
    return DEFAULT_TTL_SECONDS - 60;
  }
  return Math.floor(expiresIn - Math.min(60, Math.ceil(expiresIn / 2)));
}

module.exports = getToken;
module.exports.tokenRateLimiter = tokenRateLimiter;
module.exports.cacheKey = cacheKey;
module.exports.getMetrics = getMetrics;
module.exports.resetMetrics = resetMetrics;
module.exports.renewToken = renewToken;
