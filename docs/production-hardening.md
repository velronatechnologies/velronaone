# Production hardening runbook

## Required provider configuration

Email verification and password reset use the Resend-compatible HTTP email
endpoint. Configure `EMAIL_PROVIDER_API_KEY` and `EMAIL_FROM` on the API service;
`EMAIL_PROVIDER_URL` is already defined by the Render blueprint and defaults to
the Resend endpoint. Provider delivery failures log only the workflow category,
reason, and HTTP status; they never log recipients, message bodies, links, or
tokens. Password reset requests always return the same public message for
existing and unknown accounts.

Set `SENTRY_DSN` on the API service to enable sanitized error reporting. The
integration excludes request, user, breadcrumb, and extra fields, and replaces
exception messages before sending. Configure a 60-second uptime check for
`/health`; it executes a database connectivity query.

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
