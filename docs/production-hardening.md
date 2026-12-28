# Production hardening runbook

## Required provider configuration

Email verification and password reset use the Resend-compatible HTTP email
endpoint. Configure `EMAIL_PROVIDER_API_KEY` and `EMAIL_FROM` on the API service;
`EMAIL_PROVIDER_URL` is already defined by the Render blueprint and defaults to
the Resend endpoint. Provider delivery failures log only the workflow category,
reason, and HTTP status; they never log recipients, message bodies, links, or
tokens. Password reset requests always return the same public message for
existing and unknown accounts. Passwords use scrypt with a random 16-byte salt.
JWTs expire after 12 hours. Membership deactivation and password reset bump a
database session version checked on every protected request, invalidating
existing JWTs immediately. There is no refresh-token rotation; users sign in
again after expiry.

Application rate limits are process-local: login is limited by IP, repeated
failed credentials are locked for one minute after five failures and the delay
doubles to a 30-minute cap, reset/invite/billing endpoints have their own
windows, and authenticated API calls are capped per user/workspace. Cloudflare
rate limits are still needed for distributed traffic and requests that never
reach the application. They also complement app lockout if the service is
scaled to multiple instances.

Set `SENTRY_DSN` on the API service to enable sanitized error reporting. The
integration excludes request, user, breadcrumb, and extra fields, and replaces
tags and event messages too. Configure a 60-second uptime check for
`/health`; it executes a database connectivity query.

To send a harmless synthetic event from the Render API shell after setting
`SENTRY_DSN`, run `node scripts/sentry-smoke.cjs` from the `api` directory.
The event contains only the text “Velrona One synthetic monitoring check” and
uses the same scrubber as the API. Confirm it appears in the configured Sentry
project, then remove or retain it as a clearly synthetic event.

## Live smoke check

Run `api/scripts/smoke-live.sh` with curl installed. It verifies `/health` is
200 and an unauthenticated protected route is 401. For the 403 check, use an
isolated restricted user token and a branch ID that user cannot access:

```sh
SMOKE_FORBIDDEN_TOKEN='test-user-token' \
SMOKE_FORBIDDEN_BRANCH_ID='branch-uuid-not-assigned-to-test-user' \
api/scripts/smoke-live.sh
```

Do not use a production customer's token or branch. The script does not print
the token.

## Rollback safety

Render's API build command migrates before building the application. A failed
build can therefore leave a successfully migrated schema with the previous app
still serving. Review the migration and deploy logs first. App rollback is safe
only when the new migration is backward-compatible with the old app. Otherwise
use a forward fix. Before an approved data recovery, stop writes and verify a
fresh backup by restoring it to a disposable database. Never run a restore
against production as a test.
