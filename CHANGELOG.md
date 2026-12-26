# Changelog

## Unreleased

### Added

- TypeScript definitions (`index.d.ts`) for `getToken()`, `axiosAuth()` and the errors they throw ([#19](https://github.com/juninmd/apigee-auth-jwt/issues/19)).

### Breaking

- `getToken()` and `axiosAuth()` now reject hosts that do not use `https:`. Plain `http:` hosts throw `TypeError: host must use the https protocol` before any request, because the `client_secret` goes in the POST body and the access token comes back in the response, both in clear text over `http:` ([#39](https://github.com/juninmd/apigee-auth-jwt/issues/39)).

  **Migration:** change the host to `https://...`. There is no opt-out: internal and loopback hosts (including `localhost`) were already rejected, so `http:` had no local-testing use in this library.

### Fixed

- The rate limiter forgets a host when its 60 seconds are over. Before, a process that talks to many hosts kept an entry for each one until it stopped ([#12](https://github.com/juninmd/apigee-auth-jwt/issues/12)). The 429 error now carries `retryAfterMs`.
