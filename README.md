<div align="center">

# apigee-auth-jwt

**Apigee access tokens for Node.js: ask as often as you want, the network is used only when the token is about to expire.**<br/>
Client-credentials grant, in-memory cache per host and credentials, one request shared by concurrent callers.

[![npm version](https://img.shields.io/npm/v/apigee-auth-jwt.svg?style=flat-square)](https://www.npmjs.com/package/apigee-auth-jwt)
[![npm downloads](https://img.shields.io/npm/dm/apigee-auth-jwt.svg?style=flat-square)](https://www.npmjs.com/package/apigee-auth-jwt)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

<img src=".github/assets/screenshots/home.png" alt="Terminal: five simultaneous calls make one token request, the next call takes 0.2 ms with no request, and a new token is requested after expiry" width="860" />

</div>

Two entry points: `getToken()` returns the token string, and `axiosAuth()` returns an axios instance that already sends `Authorization: Bearer <token>`.

The output above comes from a demo you can run without an Apigee account. The library is the real one; only the network answer is simulated:

```sh
git clone https://github.com/juninmd/apigee-auth-jwt.git
cd apigee-auth-jwt
npm ci
node examples/token-cache.js
```

## What it does

- Requests an access token from Apigee's client-credentials endpoint using `client_id` and `client_secret`.
- Caches tokens in memory per host and credential set, and shares one in-flight request between concurrent callers.
- Derives the cache lifetime from the endpoint's `expires_in`: 60 seconds of safety margin for normal tokens, half the lifetime for tokens under two minutes, and no caching for already-expired tokens.
- Validates the host and the credentials before any network call, blocking loopback, private and link-local addresses (including IPv4-mapped IPv6 forms).
- Limits token fetches per host (10 per 60 seconds) to avoid hammering the endpoint.
- Returns either a raw token or an axios instance that sends the `Authorization` header and renews the token by itself.

## Requirements

- Node.js >= 18 (`engines` in `package.json`).
- An Apigee application configured for the client-credentials grant, with a client ID and secret.
- Runtime dependencies are installed with the package: `axios`, `node-cache` and `qs`.

## Install

```sh
npm install github:juninmd/apigee-auth-jwt
```

> [!WARNING]
> `npm install apigee-auth-jwt` still brings `0.0.7`, which is not the code described here. That version keeps a single token per process, so a second host or credential pair gets the first one's token, and it sends the client secret to plain `http:` hosts.

## Usage

The host and credentials below are placeholders — use the values from your Apigee application.

```js
const { getToken, axiosAuth } = require('apigee-auth-jwt');

const host = 'https://apigee.example.com';
const clientId = 'your-client-id';
const clientSecret = 'your-client-secret';

async function main() {
  // 1. Just the token
  const token = await getToken(host, clientId, clientSecret);
  console.log(token);

  // 2. An axios instance that already sends the Bearer header
  const client = await axiosAuth(host, clientId, clientSecret);
  const { data } = await client.get('https://apigee.example.com/v1/resource');
  console.log(data);
}

main().catch((error) => {
  console.error(error.message, error.statusCode);
  process.exitCode = 1;
});
```

In TypeScript, the types ship with the package:

```ts
import { axiosAuth, type ApigeeAuthError } from 'apigee-auth-jwt';

try {
  const client = await axiosAuth(host, clientId, clientSecret); // AxiosInstance
} catch (error) {
  if ((error as ApigeeAuthError).statusCode === 429) {
    // local rate limit: more than 10 token requests in a minute
  }
}
```

Calling `getToken()` or `axiosAuth()` again in the same process for the same host and credentials reuses the cached token, so it makes no new request.

> The axios instance created by `axiosAuth()` only carries the `Authorization` header. It is not bound to the Apigee host, so pass absolute URLs to `client.get()` / `client.post()` unless you set `baseURL` yourself.

## API

### `getToken(host, clientId, clientSecret)`

Returns `Promise<string>` with the access token.

1. Validates `host`, `clientId` and `clientSecret` (throws `TypeError` on invalid input).
2. Computes the cache key from the trimmed host, client ID and client secret, and returns the cached token if one exists.
3. Shares an in-flight request if another caller is already fetching a token for the same key.
4. Applies the rate limit for that host.
5. Sends a `POST` to `{host}/oauth/jwt/client_credential/accesstoken?grant_type=client_credentials`, with `client_id` and `client_secret` in a form-urlencoded body.
6. Stores `access_token` in the cache when the computed TTL is positive, then returns it.

### `axiosAuth(host, clientId, clientSecret)`

Returns `Promise<AxiosInstance>`. It validates the same inputs, calls `getToken()`, and creates an instance that keeps the `Authorization: Bearer <token>` header valid for as long as you hold it:

- **Before each request** it takes the current token from the cache. When the cached one has expired, a new one is requested, so a request can now also fail with the token errors listed below.
- **On a 401** it asks for a new token once and repeats the request once. If the API refuses the new token too, or the renewal fails, you get the 401 and the client stops renewing for that token.
- **It stays out of the way** when you set your own `Authorization` (per request or in `client.defaults`), and it never repeats a stream upload, because the body is already consumed.

### Errors

| Situation | What you get |
|---|---|
| Empty or non-string `clientId` / `clientSecret` | `TypeError` (`clientId must be a non-empty string`, `clientSecret must be a non-empty string`) |
| Host is not an absolute URL, does not use `https`, contains embedded credentials, or has no hostname | `TypeError` (`host must use the https protocol` for `http:` and other schemes) |
| Host points to loopback, a private network or a link-local address | `TypeError` (`host must not point to an internal or loopback address`) |
| More than 10 token fetches for the same host inside 60 seconds | `Error` with `statusCode: 429`, message `Too many token requests. Please retry later.` and `retryAfterMs`, the time until the next request is allowed |
| The endpoint responds without a non-empty string `access_token` | `Error` with `statusCode: 502` (`Token endpoint returned an invalid response`) |
| The HTTP request itself fails | A new `Error` with the original `message`, `name`, `code`, and `statusCode` when the response had a status |

### `getTokenMetrics()` and `resetTokenMetrics()`

Counters of this process since it started, or since the last reset. They hold numbers only, never a token or a credential.

| Field | Meaning |
|---|---|
| `hits`, `misses` | Calls answered from the cache, and calls that were not |
| `coalesced` | Misses that waited for a request already in flight |
| `requests` | Requests sent to the token endpoint |
| `failures` | Failed requests, invalid answers and calls refused by the rate limit |
| `hitRate` | `hits / (hits + misses)`, or `0` before the first call |

## How it works

```mermaid
flowchart TD
    Call["getToken(host, id, secret)"] --> Check["security.js<br/>validates host and credentials"]
    Check --> Cache{"cache.js<br/>token still valid?"}
    Cache -->|yes| Token["token"]
    Cache -->|no| Flight{"request already<br/>in flight?"}
    Flight -->|yes, wait for it| Token
    Flight -->|no| Limit{"RateLimiter<br/>10 per 60 s"}
    Limit -->|over the limit| E429["Error 429"]
    Limit -->|ok| Post["POST /oauth/jwt/client_credential/accesstoken"]
    Post -->|"stored with a safety margin"| Token
```

- **One cache entry per host and credentials.** The key is `access-token-apigee:<sha256>`, where the digest covers the trimmed host, client ID and client secret. One process can talk to multiple hosts or credentials without overwriting another entry, and the raw secret is not part of the key string.
- **TTL.** When `expires_in` is a finite number, the TTL is `floor(expires_in - min(60, ceil(expires_in / 2)))` seconds. Tokens living 120 seconds or longer get a 60-second safety margin; shorter tokens get half their lifetime; tokens whose computed TTL is zero or negative are returned but not cached. When `expires_in` is missing or non-finite, the fallback TTL is 3540 seconds (3600 minus 60).
- **Concurrent callers share a request.** On a cold cache, concurrent calls for the same key await one HTTP request. If it fails, the pending promise is cleared so the next call can retry.
- **Cache first, then rate limit.** A cache hit returns immediately and does not consume a rate-limit slot or reach the network.
- **Rate limit.** Ten token fetches per host string per 60 seconds, held in a module-level `RateLimiter`. Exceeding it throws a 429 error; there is no automatic retry of the token request.
- **Fixed endpoint.** The request path and the `grant_type` query parameter are hard-coded; the library does not accept overrides.

## Host validation

`validateHost()` rejects, before any request:

- non-string or blank values;
- anything that does not parse as an absolute URL, or uses a protocol other than `https:` (plain `http:` included);
- URLs with `username` or `password` embedded;
- URLs without a hostname;
- loopback, private, CGNAT and link-local addresses: `localhost` and `*.localhost`, `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `::`, `::1`, `fc00::/7` and `fe80::/10`;
- IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) when the embedded IPv4 address is in one of the private ranges above.

One practical consequence: a local Apigee mock on `http://localhost:PORT` is rejected (both for the protocol and for the loopback address); there is no opt-out for local testing. Validation is syntactic and the library does not resolve DNS names, so use a host that is routable outside the internal ranges.

## Security notes

- Only `https:` hosts are accepted. The client secret travels in the POST body and the access token in the response, so a plain `http:` host would expose both to anyone on the network path; it is rejected with `TypeError` before any request.
- The client secret is sent only in the POST body to the validated host. It is not written to disk by this library, and the cache key stores only its SHA-256 digest.
- Tokens live in process memory only (`node-cache`, default in-memory store). Restarting the process discards them.
- Request errors are rebuilt as a new `Error`; the axios config, headers and request body are not copied into the thrown error.
- The library does not mask tokens when you log them — `getToken()` returns the raw string, so treat your logs accordingly.
- There is no token revocation, no refresh token flow and no persistence across processes.

## Development

```sh
pnpm install --frozen-lockfile   # packageManager pins pnpm@10.34.5
npm test                         # jest --coverage (also: pnpm test)
npm run test:watch
```

`jest.config.js` sets `bail: 1`, `verbose: true` and `testEnvironment: 'node'`. Tests live next to each module: `token.test.js`, `axios.test.js`, `cache.test.js` and `security.test.js`. `types.test.js` compiles a consumer against `index.d.ts` and checks the declared functions against the exported ones. There is no enforced coverage threshold; the current suite covers the token flow, cache lifetime, axios wrapper, host/IP validation and rate-limit window.

## CI

| Workflow | Trigger | What it runs |
|---|---|---|
| `validate.yml` | pull requests, push on `master` | Shared validation from `juninmd/base-actions` (`reusable-validate.yml`) |
| `sast.yml` | push on `main`/`master`, manual | Shared SAST workflow with `fail-semgrep: false` |
| `security.yml` | push on `master`, manual | Shared security scan |
| `comments-scan.yml` | issue/PR/review comments, manual | Shared scan for secrets in issues, PRs and comments (`reusable-comments-scan.yml`) |
| `release.yml` | push on `master`, manual | Creates a tag and a GitHub release when there are `feat`, `fix`, `perf` or breaking commits since the last tag |

Nothing here publishes to npm, where the version is still `0.0.7`.

## Limitations

- **Syntactic host validation only.** The library validates the literal host and blocks private/loopback literals, but it does not resolve DNS names. A public-looking hostname that resolves to an internal address is not caught by `validateHost()`.
- **Fixed TTL margin.** The 60-second margin, the half-lifetime rule for short tokens and the 3540-second fallback are constants; there is no option to configure them. When `expires_in` is missing or non-finite, the fallback assumes one hour.
- **No retry or backoff.** A 429 or a transient network failure is thrown to the caller; the next call retries after the in-flight entry is cleared.
- **Not a JWT verifier.** The library only retrieves and forwards whatever `access_token` Apigee returns; it does not decode, validate or refresh JWTs.
- **Single process cache.** Tokens are in-memory per process; multiple processes do not share cache entries.

## Links

- [npm package](https://www.npmjs.com/package/apigee-auth-jwt)
- [Repository](https://github.com/juninmd/apigee-auth-jwt)
- [Issues](https://github.com/juninmd/apigee-auth-jwt/issues)

## License

[MIT](LICENSE).
