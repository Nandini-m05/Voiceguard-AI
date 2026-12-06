# Optional demonstration deployment

Vercel serves the static Vite frontend. One Render Free web service runs Express and its PostgreSQL-backed worker together. Supabase hosts the private audit database. Use fictional data and short-lived demonstration credentials. The local Compose evaluation uses its own database and generated token.

## 1. Prepare PostgreSQL on Supabase

1. Create a Free project and choose a region close to the Render service. In Connect, copy the **Session pooler** endpoint if your network requires IPv4. It uses port 5432. Use the dashboard-provided host and a URL-encoded password. For the pooler, the owner username is typically `postgres.<project-ref>` and the runtime username is `voiceguard_runtime.<project-ref>`. [Supabase connection and custom role reference](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Use verified TLS and the trust chain for the selected endpoint. With node-postgres, supply `sslmode=verify-full` and, when using a provider-supplied CA file, `sslrootcert` in the connection string. Download the certificate from Supabase's database settings and use its path on the machine making that connection. For Render, upload the verified CA as a secret file and use `/etc/secrets/supabase-ca.pem` if that is the filename you chose. Test the selected endpoint and CA before deployment. [Supabase SSL guidance](https://supabase.com/docs/guides/database/connecting-to-postgres#ssl) · [node-postgres TLS settings](https://node-postgres.com/features/ssl) · [Render secret files](https://render.com/docs/configure-environment-variables)
3. From an authorized workstation, set `MIGRATION_DATABASE_URL` in the local environment to the owner connection. Run the commands below. If you want the benchmark dashboard populated, import the included measured reports as owner.
4. In an owner psql session, create the dedicated login with `CREATE ROLE voiceguard_runtime LOGIN;` on its first setup. Use the interactive `\password voiceguard_runtime` prompt to set its password. Apply `db/deploy/grant_runtime.sql` as owner. The application role receives only the grants in that file and cannot update audit results or review history. Follow the same migration and grant sequence on upgrades. Keep the audit schema private and out of Data API exposure settings.

```sh
npm ci
npm run db:migrate
npm run db:agent -- synthetic-agent synthetic-gateway
npm run db:benchmarks
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/deploy/grant_runtime.sql
```

Example runtime DSN shape. The placeholder contains no real password or project identifiers.

```text
postgresql://voiceguard_runtime.<project-ref>:<url-encoded-password>@<session-pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.pem
```

## 2. Deploy the API and worker on Render

Connect Render to the repository and use the root `render.yaml`. It defines a Free Docker web service on the repository Dockerfile with `/ready` as the health check. Complete the database steps first. The migration owner connection stays on the workstation. Render provides `PORT`; the service binds to `0.0.0.0`. Deploy the Git revision you intend to demonstrate. [Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Render web service ports](https://render.com/docs/web-services#port-binding)

| Setting | Value |
| --- | --- |
| `DATABASE_URL` | Verified-TLS DSN for the restricted runtime PostgreSQL role |
| `VG_AUTH_KEYS` | Server-only JSON array of separately generated Principals. Use ingest, reviewer, and reader roles for the smoke test, plus a separate optional admin principal. |
| `CORS_ORIGIN` | Exact Vercel production origin, such as `https://<project>.vercel.app`. If the final URL differs, update the allowlist and redeploy. |
| `NODE_ENV`, `HOST` | `production`, `0.0.0.0` |
| `AUDIT_WORKERS`, `DATABASE_POOL_MAX` | `1`, `4` for the demonstration |
| `TRUST_PROXY_HOPS` | `1` for the supplied Render ingress configuration. Confirm the path for a custom proxy before changing this value. |
| `SIMULATIONS_ENABLED`, `BENCHMARK_TELEMETRY` | `false`, `false` |

Generate a different random token for each principal. Give the ingest principal the `synthetic-agent` grant for `synthetic-gateway`, with `completeCoverage: true` and event permissions for `CALL_STARTED`, `CALL_ENDED`, `IDENTITY_VERIFIED`, and `SENSITIVE_DISCLOSURE`. Reader and reviewer credentials omit ingest properties. Give a reviewer their own token through a private channel. The dashboard holds it in memory. No Supabase public API or service key is needed. [Principal JSON example](backend.md#local-setup)

Check public liveness at `/health` and database/migration readiness at `/ready`. The worker runs within the same process. Use synthetic HTTP submissions for the hosted demo since the Simulation Lab deliberately disables writes in production.

## 3. Deploy the frontend on Vercel

Import the repository into a Vercel project eligible for Hobby. Keep the project root at the repository root and select Node 24.x for the build. The root `vercel.json` installs with `npm ci`, builds the frontend workspace, serves `src/frontend/dist`, and rewrites SPA routes to the entry document. Set **only** the public `VITE_API_BASE_URL` to the Render HTTPS origin, with no path. A change to this value requires a frontend rebuild. Add the exact resulting frontend origin to Render's CORS allowlist, including any preview origins you plan to test. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite) · [Vercel Hobby terms](https://vercel.com/docs/limits/fair-use-guidelines)

## 4. Verify the demonstration

From the repository root, supply the values below through your local environment and run `npm run --silent deployment:verify`. The script creates two fictional audits and appends one review. It uses fresh call IDs on each run. Wait for the hosted `/ready` endpoint before running the smoke test.

| Variable | Purpose |
| --- | --- |
| `VG_VERIFY_API_URL` | Exact Render API origin |
| `VG_VERIFY_FRONTEND_URL` | Exact Vercel frontend origin |
| `VG_VERIFY_INGEST_TOKEN` | Agent-scoped synthetic ingest credential |
| `VG_VERIFY_REVIEW_TOKEN` | Reviewer credential |
| `VG_VERIFY_READ_TOKEN` | Reader-only credential |

The smoke script tests frontend assets and a direct SPA audit route, CORS acceptance and rejection, API/database readiness, authentication, safe and unsafe submissions, finding retrieval, denial of a reader write, and an append-only review. For browser verification, open the returned audit IDs in the frontend, sign in as reviewer, inspect the timeline and original verdict, and confirm review history. Repeat on a narrow viewport with the read-only token and check navigation and horizontal overflow. Record provider URLs and results privately, without secrets.

The deployment check is additive. A local production-mode verification uses a built Vite frontend on a separate origin, Express and worker, and actual PostgreSQL under the restricted runtime login. Hosted status requires a separate run after provider provisioning.

## Free hosting limitations

- **Render Free** spins down after 15 minutes with no inbound traffic and can take about a minute to wake. While the web service sleeps, its embedded worker also sleeps. Its local disk is ephemeral, monthly instance hours and bandwidth/build limits apply, and high outbound usage to an external database may trigger suspension. Pending jobs remain in PostgreSQL and resume after the service returns. [Render free-service limits](https://render.com/docs/free)
- **Supabase Free** has a 500 MB database quota, shared compute and egress limits, and can pause inactive projects after a week. Keep the demonstration dataset small, monitor storage and connections, and restart a paused project ahead of the demo. [Supabase pricing and quotas](https://supabase.com/pricing)
- **Vercel Hobby** is for eligible personal, non-commercial use. Usage limits and Git organization restrictions apply. Confirm eligibility and the current quotas for your account. [Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines) · [Vercel limits](https://vercel.com/docs/limits)

This topology is intended for an optional demonstration. Local benchmark results do not represent free-tier capacity, and the providers can change their limits.
