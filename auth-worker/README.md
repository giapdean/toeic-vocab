# Stateless GitHub App OAuth broker

This dependency-free Cloudflare module only handles GitHub App OAuth. It does **not** proxy GitHub repository APIs, accept PDFs, persist tokens, or require a database. Browser access and refresh tokens must remain in memory, never localStorage, IndexedDB, service-worker caches, backup JSON, logs, or URL parameters. Reloading the app requires signing in again.

## Operator setup (one shared app, not one per user)

1. Create a **public GitHub App** (public means others can install it, not that their repositories become public). Set its homepage to the deployed frontend. Set the user authorization callback to exactly `https://<worker-host>/callback`. Do not use a frontend callback or arbitrary redirect input. Webhooks are not used and should be disabled. Request only repository **Contents: read and write** and the required **Metadata: read**. Do not grant Administration, organization, account, workflow, or issue permissions. Keep user token expiration enabled; the broker requests `scope=offline_access`.
2. Publish `worker.mjs` as an ES module Worker using the sanctioned Cloudflare deployment UI/API or official CLI, with compatibility date `2026-12-14`. No build step or Node.js compatibility flag is needed. Deployment is separate from the frontend.
3. Set non-secret Worker variables: `GITHUB_CLIENT_ID` (the App's client ID, not numeric App ID), `GITHUB_APP_SLUG`, `FRONTEND_URL` (for example `https://giapdean.github.io/toeic-vocab/`), and `WORKER_URL` (HTTPS origin only, no path/query).
4. Generate the GitHub App client secret and enter it **directly into Cloudflare's encrypted Worker secret binding** named `GITHUB_CLIENT_SECRET`. Never put the value into source, frontend environment variables, deployment metadata plaintext, shell history, chat, or backup files. This broker does not need a GitHub App private key. The operator is responsible for rotating/revoking the secret if exposed.
5. Enable Workers observability logs and traces, with query-string redaction enabled before serving OAuth traffic. For API deployments verify supported metadata fields against the current Cloudflare schema: `observability.enabled: true`, `observability.logs.enabled: true`, `observability.traces.enabled: true`, `observability.redact_query_string: true`. Use conservative sampling, e.g. traces `head_sampling_rate: 0.01`. Do not log request/response bodies, authorization codes, state, verifiers, secrets, access/refresh tokens, or raw upstream errors. The module itself emits no token/request logs. If the chosen deployment surface cannot enforce URL-query redaction, stop and resolve that before live sign-in rather than enabling unredacted OAuth telemetry.
6. Set the frontend's public broker URL to the Worker origin. `/health` and `/config` are safe readiness checks. Until all five bindings are valid, `/config` returns `configured:false` and OAuth routes return `auth_not_configured` (503). Never describe this as a working live integration until a real authorized roundtrip has been tested.

Each end user manually creates their own **private repository**, then installs this GitHub App for **Only select repositories**, selecting only that backup repository. Private repository creation is intentionally not automated: that would require broader Administration permissions. The frontend must confirm the chosen repository is private and accessible, and must never silently fall back to public storage. GitHub App tokens only reach the intersection of the user's permissions and the App's installation permissions. Revocation is available in GitHub Settings → Applications.

The free Workers plan is subject to Cloudflare quotas and policy changes; no unlimited/free-forever guarantee is implied. Add platform-level rate limiting if necessary. An Origin header is a browser CSRF boundary, not authentication against non-browser clients; a successful exchange still requires a valid GitHub one-time code and its PKCE verifier.

## Endpoint contract

All responses are `Cache-Control: no-store`. No cookies are used.

| Endpoint | Input | Output |
| --- | --- | --- |
| `GET /health` | None | `{ok:true,configured:boolean}` |
| `GET /config` | None | `{configured,clientId,installationUrl}`; only public values |
| `GET /authorize` | `state` (43–128 base64url characters), `code_challenge` (43 base64url characters), optional `code_challenge_method=S256` | 302 to GitHub with fixed client ID/callback and S256; no user redirect override |
| `GET /callback` | GitHub `code,state` or `error,state` | CSP nonce-protected HTML, exact-origin `postMessage`, clears callback URL query, closes popup |
| `POST /exchange` | JSON `{code,code_verifier}`; verifier 43–128 RFC7636 unreserved characters | Allowlisted GitHub token response |
| `POST /refresh` | JSON `{refresh_token}` | Rotated token response; replace both tokens in browser memory |

Token response uses GitHub snake_case: `access_token`, `token_type` (`bearer`), optional `expires_in`, `refresh_token`, `refresh_token_expires_in`. Errors are `{error:<safe machine code>}` with no raw upstream details. Auth JSON body limit is 4096 bytes, enforced while streaming even without Content-Length. This limit **does not concern PDFs**, which never go through this broker. Upstream exchange timeout is 10 seconds; redirects are rejected.

POST routes require an exact `Origin` equal to the configured frontend URL's origin and `Content-Type: application/json`. Preflight permits POST and Content-Type only. CORS does not include credentials. Unknown extra request body keys are rejected.

### Required browser protocol

- Generate at least 32 cryptographically random bytes each for state and verifier. Base64url encode without padding; hash verifier with SHA-256 to produce the S256 challenge. Keep state/verifier in memory for one login attempt only.
- Open `/authorize` in a popup from a user gesture; retain the popup WindowProxy. Do not use a popup option that removes `window.opener`. The frontend must not use a Cross-Origin-Opener-Policy configuration that severs the OAuth popup opener.
- Accept a callback message only if **all three** match: `event.origin === brokerOrigin`, `event.source === popup`, and the message's `state === savedState`. Also validate `type === 'az-github-code'` and payload types. Unregister the handler and consume state once. A broker cannot validate browser-owned state because it is deliberately stateless.
- Success payload: `{type:'az-github-code',code,state}`. Denied payload: `{type:'az-github-code',error:'authorization_denied',state}`. Never exchange on a denied or mismatched callback.
- Exchange with the saved verifier, then discard code/state/verifier. A closed popup or missing callback should time out with a retry message, not create a logged-in state.
- Tokens are returned in the JSON body only, never query strings. Browser backup/export must use an explicit field allowlist excluding OAuth state and credentials.

## Tests and review

From the repository root:

```sh
node --test auth-worker/test/*.test.mjs
```

Tests use Node's web-platform APIs and mocked GitHub responses; they make no network calls or deployments. They cover fail-closed readiness, exact origin checks, PKCE syntax, redirect injection, hostile callback HTML, safe error responses, body bounds, refresh, and token field allowlisting. They do not replace Workers-runtime smoke testing or a real GitHub App authorization roundtrip after operator provisioning.

Review completed: no shared mutable request state, no cookies/storage or private key dependency, no additional frontend/repository permissions, fixed upstream endpoints, bounded parsing, no reflected GitHub error HTML, nonce CSP, safe JSON encoding, no general proxy/upload routes. Recovery: disable the frontend sync entry point or revert the Worker version without affecting local study data; rotate the secret through the Cloudflare secret UI if compromised.

## Official references

- [GitHub App user access token and PKCE](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [Refreshing user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
- [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)
- [Workers observability](https://developers.cloudflare.com/workers/observability/)

The GitHub documentation was checked during implementation: GitHub Apps support S256 PKCE and still require `client_secret` at the token exchange; `offline_access` requests expiring user access/refresh tokens. Browser-only token exchange is not a substitute for secret provisioning.
