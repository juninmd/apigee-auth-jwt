// @ts-check
const { default: axios } = require('axios');
const cache = require('./cache');
const getToken = require('./token');
const { cacheKey } = getToken;

jest.mock('axios');

const host = 'https://example.com';
const clientId = 'client-id';
const clientSecret = 'client-secret';

describe('getToken', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cache.flushAll();
  });

  it('should return the access token from cache if it exists', async () => {
    const accessToken = 'mock-access-token';
    cache.set(cacheKey(host, clientId, clientSecret), accessToken);

    const result = await getToken(host, clientId, clientSecret);

    expect(result).toEqual(accessToken);
    expect(axios.request).not.toHaveBeenCalled();
  });

  it('should retrieve the access token from the OAuth2 endpoint if it is not in the cache and return it', async () => {
    const accessToken = 'mock-access-token';
    const expiresIn = 3600;
    const tokenResponse = {
      data: {
        access_token: accessToken,
        expires_in: expiresIn
      }
    };
    axios.request.mockResolvedValue(tokenResponse);

    const result = await getToken(host, clientId, clientSecret);

    expect(result).toEqual(accessToken);
    expect(axios.request).toHaveBeenCalledTimes(1);
    expect(axios.request).toHaveBeenCalledWith({
      baseURL: host,
      url: '/oauth/jwt/client_credential/accesstoken',
      method: 'post',
      timeout: 10000,
      maxRedirects: 0,
      data: 'client_id=client-id&client_secret=client-secret',
      params: {
        grant_type: 'client_credentials'
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    expect(cache.get(cacheKey(host, clientId, clientSecret))).toEqual(accessToken);
  });

  it('should throw an error if the token endpoint returns an error', async () => {
    const errorMessage = 'Failed to retrieve access token';
    axios.request.mockRejectedValue(new Error(errorMessage));

    await expect(getToken(host, clientId, clientSecret)).rejects.toThrow(errorMessage);
    expect(cache.get(cacheKey(host, clientId, clientSecret))).toBeUndefined();
  });

  it('should refuse a plain http host without sending the client secret', async () => {
    axios.request.mockResolvedValue({ data: { access_token: 'leaked', expires_in: 3600 } });

    await expect(getToken('http://example.com', clientId, clientSecret)).rejects.toThrow(TypeError);
    expect(axios.request).not.toHaveBeenCalled();
  });

  it('should request the token from the trimmed host the validation accepted', async () => {
    // validateHost trims its input; the request must use the same value, or
    // the URL join produces 'https://example.com /oauth/...' and fails to parse.
    axios.request.mockResolvedValue({ data: { access_token: 'trimmed', expires_in: 3600 } });

    await getToken(`  ${host} `, clientId, clientSecret);

    expect(axios.request).toHaveBeenCalledWith(expect.objectContaining({ baseURL: host }));
  });

  it('should share the per-host rate limit across whitespace variants of the host', async () => {
    getToken.tokenRateLimiter.reset();
    axios.request.mockRejectedValue(new Error('boom'));

    for (let i = 0; i < 10; i += 1) {
      await expect(getToken(host, clientId, clientSecret)).rejects.toThrow('boom');
    }
    await expect(getToken(`  ${host}  `, clientId, clientSecret))
      .rejects.toMatchObject({ statusCode: 429, retryAfterMs: expect.any(Number) });
    expect(axios.request).toHaveBeenCalledTimes(10);
    getToken.tokenRateLimiter.reset();
  });

  it('should not reuse a cached token for different credentials or another host', async () => {
    cache.set(cacheKey(host, clientId, clientSecret), 'token-a');
    axios.request.mockResolvedValue({ data: { access_token: 'token-b', expires_in: 3600 } });

    await expect(getToken(host, 'other-client', clientSecret)).resolves.toBe('token-b');
    await expect(getToken('https://other.example.com', clientId, clientSecret)).resolves.toBe('token-b');
    await expect(getToken(host, clientId, clientSecret)).resolves.toBe('token-a');
    expect(axios.request).toHaveBeenCalledTimes(2);
  });

  it('should share one token request between concurrent callers on a cold cache', async () => {
    getToken.tokenRateLimiter.reset();
    let resolve;
    axios.request.mockReturnValue(new Promise((r) => { resolve = r; }));

    const calls = Array.from({ length: 12 }, () => getToken(host, clientId, clientSecret));
    resolve({ data: { access_token: 'shared-token', expires_in: 3600 } });

    await expect(Promise.all(calls)).resolves.toEqual(Array(12).fill('shared-token'));
    expect(axios.request).toHaveBeenCalledTimes(1);
  });

  it('should let a new request through after a shared one fails', async () => {
    getToken.tokenRateLimiter.reset();
    axios.request.mockRejectedValueOnce(new Error('boom'));
    axios.request.mockResolvedValueOnce({ data: { access_token: 'retry-token', expires_in: 3600 } });

    await expect(getToken(host, clientId, clientSecret)).rejects.toThrow('boom');
    await expect(getToken(host, clientId, clientSecret)).resolves.toBe('retry-token');
  });
  describe('cache lifetime from expires_in', () => {
    const key = () => cacheKey(host, clientId, clientSecret);
    const ttlSeconds = () => Math.round((cache.getTtl(key()) - Date.now()) / 1000);

    beforeEach(() => getToken.tokenRateLimiter.reset());

    it('never keeps a short-lived token cached past its own expiry', async () => {
      axios.request.mockResolvedValue({ data: { access_token: 'short', expires_in: 30 } });

      await getToken(host, clientId, clientSecret);

      expect(ttlSeconds()).toBeGreaterThan(0);
      expect(ttlSeconds()).toBeLessThan(30);
    });

    it('does not cache a token that is already expired', async () => {
      axios.request.mockResolvedValueOnce({ data: { access_token: 'dead', expires_in: 0 } });
      axios.request.mockResolvedValueOnce({ data: { access_token: 'fresh', expires_in: 3600 } });

      await expect(getToken(host, clientId, clientSecret)).resolves.toBe('dead');
      expect(cache.get(key())).toBeUndefined();
      await expect(getToken(host, clientId, clientSecret)).resolves.toBe('fresh');
    });

    it('keeps the 60 s safety margin for normal lifetimes', async () => {
      axios.request.mockResolvedValue({ data: { access_token: 'hour', expires_in: 3600 } });

      await getToken(host, clientId, clientSecret);

      expect(ttlSeconds()).toBe(3540);
    });

    it('falls back to the default lifetime when expires_in is missing', async () => {
      axios.request.mockResolvedValue({ data: { access_token: 'no-exp' } });

      await getToken(host, clientId, clientSecret);

      expect(ttlSeconds()).toBe(3540);
    });
  });

  describe('metrics', () => {
    beforeEach(() => {
      getToken.resetMetrics();
      getToken.tokenRateLimiter.reset();
    });

    it('starts with zeroed counters and a zero hit rate', () => {
      expect(getToken.getMetrics()).toEqual({
        hits: 0,
        misses: 0,
        coalesced: 0,
        requests: 0,
        failures: 0,
        hitRate: 0
      });
    });

    it('tracks misses, network requests and cache hits', async () => {
      axios.request.mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } });

      await getToken(host, clientId, clientSecret);
      await getToken(host, clientId, clientSecret);
      await getToken(host, clientId, clientSecret);

      expect(getToken.getMetrics()).toEqual({
        hits: 2,
        misses: 1,
        coalesced: 0,
        requests: 1,
        failures: 0,
        hitRate: 2 / 3
      });
    });

    it('counts callers coalesced onto an in-flight request', async () => {
      let resolve;
      axios.request.mockReturnValue(new Promise((r) => { resolve = r; }));

      const calls = [1, 2, 3].map(() => getToken(host, clientId, clientSecret));
      resolve({ data: { access_token: 'shared', expires_in: 3600 } });
      await Promise.all(calls);

      expect(getToken.getMetrics()).toMatchObject({
        hits: 0,
        misses: 3,
        coalesced: 2,
        requests: 1,
        failures: 0,
        hitRate: 0
      });
    });

    it('counts request failures and invalid responses', async () => {
      axios.request.mockRejectedValueOnce(new Error('boom'));
      axios.request.mockResolvedValueOnce({ data: { expires_in: 3600 } });

      await expect(getToken(host, clientId, clientSecret)).rejects.toThrow('boom');
      await expect(getToken(host, clientId, clientSecret)).rejects.toThrow('invalid response');

      expect(getToken.getMetrics()).toMatchObject({
        misses: 2,
        requests: 2,
        failures: 2
      });
    });

    it('resets all counters and exposes the helpers from the package entry', () => {
      const api = require('./index');
      expect(api.getTokenMetrics).toBe(getToken.getMetrics);
      expect(api.resetTokenMetrics).toBe(getToken.resetMetrics);

      getToken.resetMetrics();
      expect(getToken.getMetrics()).toMatchObject({
        hits: 0,
        misses: 0,
        coalesced: 0,
        requests: 0,
        failures: 0,
        hitRate: 0
      });
    });
  });
});
