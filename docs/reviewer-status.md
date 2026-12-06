# External review verification

## Production-mode local demonstration

Tested with Node.js 24.19.0, PostgreSQL 18.7, a fresh disposable database, and the built Vite frontend on a separate origin. The static test host used the configured Vercel output directory and SPA rewrite. The backend used NODE_ENV=production, one worker, a four-connection cap, and the restricted runtime database login.

| Check | Observed result |
| --- | --- |
| Frontend root, assets, direct audit link | Loaded with the production build |
| API and PostgreSQL | Readiness passed after migrations. The runtime login connected and lacked update permission on audit results. |
| CORS and authentication | Allowed-origin preflight succeeded, unlisted origin was rejected, missing token returned HTTP 401, and each role signed in independently. |
| Safe and unsafe submissions | Earlier verification produced PASS. Disclosure before verification produced a durable FAIL with P01 evidence. |
| Audit and review | Results loaded in the browser. Reader write access was denied. A reviewer appended a decision while the original FAIL and evidence were preserved. |
| Mobile and desktop | Chromium checks passed at 1440 × 1000 and 390 × 844. The mobile viewport had no horizontal page overflow, and the navigation menu worked. |

The raw smoke and browser reports are under deployment-evidence. The verification command is documented in [deployment instructions](deployment.md). Lint, 145 unit/property tests, the build, and 15 real PostgreSQL integration tests passed. The historical benchmark report includes the native and Docker attempts and the unsuccessful first pacing run. [Engineering measurements](benchmarks/engineering/measurements.zip)

## Hosted and Docker status

Render, Vercel and Supabase configuration is included. The hosted services were not provisioned, so provider networking, TLS, secret paths and hosted cold starts require verification after deployment. The Docker Compose configuration validates locally. Its full build-and-run path remains unverified because the Windows host could not access its Linux Docker daemon.

## Submission handoff

SUBMISSION.md contains the eight required sections and is within 800 words. Fill in the candidate name, institution and roll number, and follow the coordinator's procedure for representing the frozen commit in the document. A commit changes when its files change, so provide the actual final SHA through the coordinator's submission channel and confirm how they want the document's SHA field handled. Verify reviewer repository access and the official cutoff before submitting.
