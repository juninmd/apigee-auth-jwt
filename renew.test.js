// @ts-check
const http = require('http');
const { Readable } = require('stream');
const { default: axios } = require('axios');
const { axiosAuth, getToken } = require('./index');
const cache = require('./cache');

const credentials = /** @type {const} */ (['https://apigee.example.com', 'fake-id', 'fake-secret']);
const { tokenRateLimiter } = /** @type {any} */ (getToken);

describe('axiosAuth client over time', () => {
  let server;
  let url;
  let valid; // the only token the API accepts now
  let issued; // tokens handed out by the token endpoint
  let calls; // what the API received

  beforeEach(async () => {
    cache.flushAll();
    tokenRateLimiter.reset();
    issued = 0;
    calls = [];
    valid = 'token-1';
    // The token endpoint must be a public https host, so only that call is faked. The API is a real server.
    jest.spyOn(axios, 'request').mockImplementation(async () => {
      issued += 1;
      return { data: { access_token: `token-${issued}`, expires_in: 3600 } };
    });
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        calls.push({ auth: req.headers.authorization, body });
        res.statusCode = req.headers.authorization === `Bearer ${valid}` ? 200 : 401;
        res.setHeader('Content-Type', 'application/json');
        res.end('{}');
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/v1`;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const sent = () => calls.map((call) => call.auth.replace('Bearer ', ''));

  it('picks up the new token after the cached one expires', async () => {
    const client = await axiosAuth(...credentials);
    await client.get(url);
    cache.flushAll(); // what the TTL does
    valid = 'token-2';
    await expect(client.get(url)).resolves.toMatchObject({ status: 200 });
    expect(sent()).toEqual(['token-1', 'token-2']);
  });

  it('renews once and repeats the request, body included, when the API answers 401', async () => {
    const client = await axiosAuth(...credentials);
    valid = 'token-2'; // revoked before its time
    await expect(client.post(url, { a: 1 })).resolves.toMatchObject({ status: 200 });
    expect(calls).toEqual([
      { auth: 'Bearer token-1', body: '{"a":1}' },
      { auth: 'Bearer token-2', body: '{"a":1}' },
    ]);
  });

  it('renews again when the renewed token is revoked too', async () => {
    const client = await axiosAuth(...credentials);
    for (const next of ['token-2', 'token-3', 'token-4']) {
      valid = next;
      await expect(client.get(url)).resolves.toMatchObject({ status: 200 });
    }
    expect(issued).toBe(4);
  });

  it('applies a custom transformRequest once per send', async () => {
    const client = await axiosAuth(...credentials);
    client.defaults.transformRequest = [(data) => `<${data}>`];
    valid = 'token-2';
    await client.post(url, 'x');
    expect(calls.map((call) => call.body)).toEqual(['<x>', '<x>']);
  });

  it('gives the 401 back when a new token does not help, without asking for more tokens', async () => {
    const client = await axiosAuth(...credentials);
    valid = 'none';
    for (let i = 0; i < 12; i++) {
      await expect(client.get(url)).rejects.toMatchObject({ response: { status: 401 } });
    }
    expect(issued).toBe(2);
  });

  it('gives the 401 back, and keeps the cached token, when the renewal fails', async () => {
    const client = await axiosAuth(...credentials);
    valid = 'none';
    jest.spyOn(axios, 'request').mockRejectedValue(new Error('token endpoint down'));
    await expect(client.get(url)).rejects.toMatchObject({ response: { status: 401 } });
    await expect(getToken(...credentials)).resolves.toBe('token-1');
  });

  it('shares one renewal between concurrent requests', async () => {
    const client = await axiosAuth(...credentials);
    valid = 'token-2';
    await Promise.all(Array.from({ length: 15 }, () => client.get(url)));
    expect(issued).toBe(2);
  });

  it('respects an Authorization header set by the caller', async () => {
    const client = await axiosAuth(...credentials);
    await expect(client.get(url, { headers: { Authorization: 'Bearer mine' } })).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent()).toEqual(['mine']);
  });

  it.each([
    ['Node', 'http', () => Readable.from(['x'])],
    ['web', 'fetch', () => new Blob(['x']).stream()],
  ])('does not repeat a %s stream upload', async (_kind, adapter, body) => {
    const client = await axiosAuth(...credentials);
    valid = 'token-2';
    await expect(client.post(url, body(), { adapter })).rejects.toMatchObject({ response: { status: 401 } });
    expect(calls).toHaveLength(1);
  });
});
