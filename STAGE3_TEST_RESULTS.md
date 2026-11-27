# Stage 3 Verification & Test Results

## 1. Automated Local Test Execution

| Suite | Command | Passed | Failed | Verification Method |
|-------|---------|--------|--------|---------------------|
| Stage 3 Security & Architecture Suite | `node test/stage3-security-verification.js` | 15 | 0 | Automated local tests (SQL/Edge static invariants + mocked `LeaderboardAPI` batch sync, split-retry, envelope 400, malformed 200, network error, rank parity) |
| Get-Leaderboard Validation Suite | `node test/get-leaderboard-validation.js` | 30 | 0 | Automated local tests (simulated handler) |
| Leaderboard XSS Regression Suite | `node test/leaderboard-xss.js` | 14 | 0 | Automated local tests |
| Core Game Engine Suite | `node test/suite.js` | 130 | 0 | Automated local tests |
| Supabase Security Penetration Suite | `node test/supabase-security-penetration.js` | 26 | 0 | Automated local tests (simulated RLS/Edge checks) |
| Legacy Firebase Penetration Suite | `node test/security-penetration.js` | — | — | **NOT RUN / ERROR** (`ECONNREFUSED 127.0.0.1:9099` — Firebase Auth Emulator not running) |

## 2. Runtime SQL, Deno & Staging Verification

| Check | Status | Reason |
|-------|--------|--------|
| Local PostgreSQL SQL execution (`psql` / `supabase db`) | **NOT RUN** | `psql`, `pg_query`, and `supabase` CLI are not installed in this environment. |
| Deno Edge Function runtime check (`deno check`) | **NOT RUN** | `deno` is not installed in this environment. |
| Live Staging DB & Edge Function E2E | **NOT RUN** | Out of scope / no live staging deployment performed. |
