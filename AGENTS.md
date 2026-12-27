# AGENTS.md

`apigee-auth-jwt` is a small Node.js library. It fetches an Apigee OAuth access token with the client-credentials grant, keeps it in memory, and reuses it until it is about to expire.

## Stack
- Node.js >= 18 (CommonJS entry, `index.js`), axios, node-cache, qs
- Tests: Jest 30
- npm name `apigee-auth-jwt`, still on `0.0.7`, much older than this code. `files` in `package.json` limits the package to the runtime modules: a new module must be added there or the package breaks

## Commands
- Install: `npm ci` (or `pnpm install --frozen-lockfile`)
- Tests with coverage: `npm test` (runs `jest --coverage`)
- Demo without an Apigee account: `node examples/token-cache.js`
- Watch mode: `npm run test:watch`

## Structure
- `index.js`: public API (`getToken()`, `axiosAuth()`); `index.d.ts`: its TypeScript types, hand-written. Change both together
- `token.js`: token request and expiry handling
- `rate-limiter.js`: token requests per host
- `cache.js`: in-memory token cache (node-cache)
- `axios.js`: axios instance with the `Authorization` header
- `security.js`: host and credential validation, internal-address blocking, error sanitizing
- `*.test.js`: Jest suites next to each module
- `examples/token-cache.js`: demo behind the README image in `.github/assets/screenshots/`
- `.trivyignore`: CVE baseline for the SAST gate

## Conventions
- Keep each file at or under 180 lines. Current maximum: `token.js`.
- Aim for 80% test coverage. The Jest config does not enforce a threshold, so check the `--coverage` report yourself.
- Validate host and credentials before any network call. Hosts must be `https:`; plain `http:` is rejected.
- The cache key covers host, client ID and client secret. Never shorten it: `0.0.7` had a fixed key and mixed tokens of different accounts.
- Never put a token, a secret or the axios config in an error, a log or `getTokenMetrics()`.
- Tests stub axios. No test may reach the network.
- Do not add features beyond the current need.
- Do not commit `.env`, keys, certificates or client secrets. `.gitignore` blocks them.
- Changes go through code review before merge.

## Gotchas
- Two lockfiles are committed: `package-lock.json` and `pnpm-lock.yaml`. `packageManager` pins pnpm@10.34.5. Do not hand-edit either; regenerate with the package manager you use.
- `.trivyignore` holds the known-CVE baseline. New vulnerabilities fail the SAST gate; add an entry only with a reason.
- `node-cache` treats a TTL of 0 as "never expires". `token.js` skips the cache in that case.
- A push to `master` with a `feat`, `fix` or `perf` commit creates a tag and a GitHub release (`release.yml`). It does not publish to npm.
- CI calls reusable workflows from `juninmd/base-actions` (`validate`, `sast`).

<!-- base-actions-main-policy -->
## GitHub Actions — padrão obrigatório (@main)

- Referencie as actions internas sempre pelo branch, nunca por SHA:
  - `uses: juninmd/base-actions/<action>@main`
  - `uses: juninmd/base-actions/.github/workflows/<arquivo>.yml@main`
- Não fixe `@<sha>` em `juninmd/base-actions`: a atualização é centralizada no
  `main` e passa a valer no próximo run.
- PRs cujos checks não iniciam por billing/spending limit são mesclados pelo bot central
  `juninmd/base-actions/.github/workflows/auto-merge-billing-blocked.yml`.
  Para impedir o merge automático de um PR, aplique a label `do-not-merge`.
