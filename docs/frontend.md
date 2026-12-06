# VoiceGuard dashboard

The dashboard uses React Router for navigation and Apache ECharts for live audit trends and recorded benchmark charts. The browser uses the API's bearer-token roles. Tokens stay in page memory and signing out or reloading clears the session. Use individual read, review, or administrator credentials.

## Local startup

1. Follow [backend setup](backend.md) to configure PostgreSQL, run migrations, and create a principal with a reader, reviewer, or admin role.
2. Import the supplied measured benchmark records with `npm run db:benchmarks`. The source k6 and held-out reports are preserved under docs/benchmarks/reference. Importing the same report pair is idempotent. To import other reports, run `npm run db:benchmarks -- path/to/k6-summary.json path/to/held-out-evaluation.json`.
3. Run `npm start` for the API and worker and `npm run dev` for Vite. Open the URL printed by Vite and sign in. The local proxy forwards /api to http://127.0.0.1:8080. Set VOICEGUARD_API_PROXY when using a different backend address. Keep the exact browser origin in CORS_ORIGIN, including when requests use the Vite proxy, which forwards the Origin header on writes.
4. For a production build, run `npm run build`. Serve the frontend dist directory with HTML history fallback and proxy /api to the backend. To use a separate origin, set VITE_API_BASE_URL at build time and configure the exact frontend origin in the backend CORS allowlist.

Use an administrator token on a development deployment with SIMULATIONS_ENABLED=true and the synthetic agent registered to exercise the Simulation Lab. The lab links to persisted audit results and reports rejected submissions and technical failures separately.

## Privacy and reporting

The audit timeline shows sequence, event type, available timestamps, and attested structured-event status. Transcript turns display only exact, allowlisted non-sensitive phrases. All other transcript content is withheld from the browser. Verification status describes the latest trusted identity event. The engine still evaluates verification scope at each protected action.

Overview counts are derived from stored audit results, including re-audits. Critical counts include persisted visible findings. The dashboard flags periods with truncated findings. Queue health is a current snapshot. The Benchmarks page reads imported measured records from PostgreSQL. Load latency and held-out quality metrics describe separate measurement populations.

## Verification workflows

Exercise valid and invalid sign-in, overview date ranges, call search and pagination, filtered evidence, outstanding and reviewed queue views, decision history, admin-only policy publication and activation, seeded simulation polling, stored benchmark display, and read-only access. Check keyboard focus and mobile menu/table layouts at narrow viewport sizes. The backend regression suite includes the dashboard data endpoints and scoped job polling.
