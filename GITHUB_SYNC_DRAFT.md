# GitHub sync draft — NOT a production release

This branch checkpoints work interrupted by agent quota exhaustion. Do not merge or deploy as a completed sync feature yet. Existing main/GitHub Pages remains unchanged.

## Implemented draft
- Stateless GitHub App OAuth broker under auth-worker, with state/PKCE contract, exact-origin checks, bounded auth requests, token exchange/refresh and safe error handling.
- Memory-only browser auth, private-repo connection UI, progress synchronization helpers, PDF upload/download/list and a memory-only Reader handoff.
- IndexedDB version4 adds internal syncMeta; secrets and sync metadata are excluded from backups.

## Before release
- Finish tests for sync initialization, two-device conflicts, atomic downloads, upload races, account switching, backup/reset gates, remote deletion and cancellation. Existing githubSync tests cover serialization only.
- Review success reporting when local state changes or disconnects while a remote upload is in flight. Uploaded snapshot must not imply all current local state is synchronized.
- Verify background auto-sync lifecycle; do not call manual sync UI automatic synchronization.
- Audit session logout/expiry, pending PDF cancellation and sensitive logging.
- Run all app tests, Worker tests, TypeScript, lint, production build and browser tests. Browser testing was previously quota-blocked; no real OAuth flow or live upload has passed yet.
- Cloudflare account is connected but workers.dev was not initialized at the last API check. Owner must complete Workers & Pages onboarding on the Free plan.
- Create shared GitHub App (Contents read/write, Metadata read, no Administration), configure Worker callback, provision secret directly in Cloudflare, never through chat/source.
- Deploy broker with query-string log redaction, set public VITE_GITHUB_AUTH_URL in GitHub Actions, validate readiness and complete a real consenting private-test-repo OAuth/sync/PDF scenario.
- Only then publish to main. No paid services, LFS or arbitrary20MB upload cap.

The local project is temporary and is removed after this draft is safely pushed. Continue by cloning the draft branch rather than rebuilding work from main.
