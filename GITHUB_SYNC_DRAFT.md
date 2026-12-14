# GitHub sync draft — NOT a production release

This branch checkpoints work interrupted by agent quota exhaustion. Do not merge or deploy as a completed sync feature yet. Existing main/GitHub Pages remains unchanged.

## Implemented draft
- Stateless GitHub App OAuth broker under auth-worker, with state/PKCE contract, exact-origin checks, bounded auth requests, token exchange/refresh and safe error handling.
- Memory-only browser auth, private-repo connection UI, progress synchronization helpers, PDF upload/download/list and a memory-only Reader handoff.
- IndexedDB version4 adds internal syncMeta; secrets and sync metadata are excluded from backups.

## Before release
- Mocked sync regression coverage includes initial explicit choice, stale previews, simultaneous edits, remote-only restore, edits/reset during upload and cross-account recovery. Still verify remote deletion, cancellation across browser sessions and cross-tab behavior end to end.
- When an upload completes after local changes, report that the uploaded snapshot is saved but local work may still be pending.
- Verify background auto-sync lifecycle; do not call manual sync UI automatic synchronization.
- Audit session logout/expiry, pending PDF cancellation and sensitive logging.
- Run all app tests, Worker tests, TypeScript, lint, production build and browser tests. Browser testing was previously quota-blocked; no real OAuth flow or live upload has passed yet.
- Cloudflare account is connected but workers.dev was not initialized at the last API check. Owner must complete Workers & Pages onboarding on the Free plan.
- Create shared GitHub App (Contents read/write, Metadata read, no Administration), configure Worker callback, provision secret directly in Cloudflare, never through chat/source.
- Deploy broker with query-string log redaction, set public VITE_GITHUB_AUTH_URL in GitHub Actions, validate readiness and complete a real consenting private-test-repo OAuth/sync/PDF scenario.
- Only then publish to main. No paid services, LFS or arbitrary20MB upload cap.

The local project is temporary and is removed after this draft is safely pushed. Continue by cloning the draft branch rather than rebuilding work from main.
