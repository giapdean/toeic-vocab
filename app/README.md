# AZ English — TOEIC Vocab

React/TypeScript PWA for vocabulary learning, FSRS review, and reading PDF/image/text documents.

Live app: https://giapdean.github.io/toeic-vocab/

## Development

Requires Node.js 22 or a compatible newer release.

```sh
npm ci
npm test
npm run lint
npm run build
npm run dev
```

For the GitHub Pages build:

```sh
VITE_BASE=/toeic-vocab/ npm run build
```

In PowerShell, set `$env:VITE_BASE = '/toeic-vocab/'` before `npm run build`.

The GitHub Actions workflow runs tests, lint and a production build before deploying pushes to `main`.

## Data and privacy

- Vocabulary/media shipped with the app are public project assets.
- Personal progress, review history and saved words live in browser IndexedDB. GitHub Pages does **not** synchronize this private data across devices.
- Export a backup in **Cài đặt → Sao lưu & Khôi phục** before clearing browser data or moving devices. Treat the downloaded JSON as private: it contains your learning history and saved reading excerpts.
- PDF bytes are processed locally by the reader; the app does not store the original PDF in the GitHub repository. Looking up a selected term may call external dictionary/translation services.
- Never commit personal backups, PDFs, API keys or `.env` secrets.

## Learning and recovery upgrade (2026-12-14)

- **Safe import:** choose a backup, inspect counts, then explicitly confirm replacement (not merging). Validation happens before mutation. Import stores the prior five data tables in a separate internal recovery table in the same transaction. **Khôi phục dữ liệu trước lần nhập gần nhất** restores that one-level snapshot. A failed write rolls back. The recovery snapshot is not exported and does not survive clearing browser storage.
- **Compatibility:** existing v1 backup files remain supported, including files without custom words and older placement results with fewer bands. Database version 3 adds the recovery table while retaining existing records.
- **Adaptive learning:** **Tự động theo tiến độ** starts from placement and uses recent learning/SRS evidence. Each decision needs 8 distinct words in the current evidence band; ≥85% correct suggests up one band, <60% suggests down one. Evidence is limited to the last 30 days and the latest placement. Manual band selection remains available. This is a vocabulary recommendation, not a new TOEIC score.
- **Known words:** a term-only screen precedes definitions. **Tôi đã biết — kiểm tra nhanh** asks for the meaning before skipping. A latest-action undo restores the word to the unseen pool without deleting subsequently changed review progress. Bulk band skipping was removed to avoid claiming unsupported mastery.
- **Reading context:** saved entries retain selected text, original and edited sentence, meaning, and document source/page. Repeated saves keep existing FSRS progress and deduplicate the same context. Review the evidence in the word detail card. To reopen a PDF page, select the local PDF again; only context metadata, not PDF bytes, is stored.

## Quality checks

Tests use Vitest and fake-indexeddb. The production build type-checks with TypeScript before bundling with Vite. Existing lint warnings are not treated as errors; inspect command output rather than assuming a zero exit code means zero warnings.

A dependency audit on 2026-12-14 found no reported production-dependency vulnerabilities (`npm audit --omit=dev`). The full audit reported four moderate findings in the PWA build dependency chain (`vite-plugin-pwa`, `workbox-build`, `glob`, `minimatch`). No forced major-version dependency change was made as part of the learning/data upgrade. Re-run the audit before future releases.
