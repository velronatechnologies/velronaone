# Velrona One database backup

The API repository contains a Render Cron Job definition in `render.yaml` on
the Starter plan. It runs daily at 21:30 UTC (03:00 India Standard Time) and writes
PostgreSQL custom-format dumps to an owner-controlled S3 bucket using SSE-S3
AES-256, then writes `latest-success.json` with UTC success time and object
size. The job keeps 14 daily dumps. Render's Cron Job run history is the
failure record; an optional `BACKUP_ALERT_WEBHOOK` posts a redacted failure
event to the owner's alert endpoint. The app database is not used as backup
storage. Render bills the Cron Job separately; keep it enabled only after its
cost and backup configuration are reviewed by the owner.

## Configure the backup job

1. Create a private S3 bucket in the region you choose and enable bucket
   versioning plus default server-side encryption. Configure an S3 lifecycle
   rule to expire noncurrent versions after 14 days.
2. Create a dedicated S3 access key with only `s3:ListBucket`, `s3:PutObject`,
   and `s3:DeleteObject` for this bucket and the `velrona-one/database/*`
   prefix. Do not reuse the application role or commit the credentials.
3. In Render, apply the `render.yaml` Cron Job on the `work` branch. Set
   `DATABASE_URL` to the same private production database URL used by
   `velronaone-api`; set `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX` (optional),
   `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` in the Cron
   Job's private environment. Optionally set `BACKUP_ALERT_WEBHOOK` to a private
   HTTPS webhook that accepts a JSON POST. Never paste these values into a
   repository or support message.
4. Run the job once from Render and confirm the job succeeds, the log includes
   `database_backup_succeeded`, and both a dated `velrona-one-YYYY-MM-DD.dump`
   object and `latest-success.json` exist in the bucket. The service definition
   alone does not prove that the production job has run. Check the Cron Job's
   latest successful run timestamp and object size in these two places.

## Restore procedure

Restore only to a disposable PostgreSQL database first. Obtain a dump from the
private bucket, then use PostgreSQL client tools matching the server major
version:

```sh
aws s3 cp s3://YOUR_PRIVATE_BUCKET/velrona-one/database/velrona-one-YYYY-MM-DD.dump ./velrona-one.dump
createdb --maintenance-db "$DISPOSABLE_ADMIN_DATABASE_URL" velrona_restore_check
pg_restore --no-owner --no-acl --dbname="$DISPOSABLE_RESTORE_DATABASE_URL" ./velrona-one.dump
```

Set both database URL variables to disposable restore-check databases, not
the production database. Verify the restored schema with `psql
"$DISPOSABLE_RESTORE_DATABASE_URL" -c '\\dn'` and check restored organization
and ledger counts with read-only queries before any real recovery. A production
restore should be coordinated with the owner and database provider after
confirming the target and point-in-time requirements.

## Deployment rollback and monitoring

The API build runs migrations before compiling the new application. If a build
fails after a migration succeeds, do not restore production automatically and
do not redeploy an older app against a schema it may not understand. First
inspect the migration's changes and Render logs. Roll back the application
only when the migration is backward-compatible; otherwise deploy a forward
fix. Before any non-backward-compatible recovery, stop writes, take a fresh
backup, restore that backup into a disposable database, and have the owner
approve the production recovery target. Migrations in this repo are forward
only; there is no automatic destructive down-migration.

Configure an external uptime monitor to request `https://velronaone-api.onrender.com/health`
every 60 seconds, alert after two failures, and recover after a successful
check. `/health` executes `SELECT 1` against PostgreSQL. With Render's Free web
service plan, the API can spin down after inactivity and the next request can
wait for cold start; use a paid always-on web plan (Starter or above in Render)
to avoid that idle spin-down. Confirm the exact current plan and pricing in the
Render dashboard before changing it. Keep the Cron Job on its separately
configured Starter plan.

## Verification limits

The job needs `BACKUP_S3_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, and the production `DATABASE_URL`; the optional failure
alert needs `BACKUP_ALERT_WEBHOOK`. Those values are intentionally not present
in this checkout. A local dump/restore check validates the script and format,
but the owner must confirm the Cron Job exists, its first production run, its
last-success marker and dump object in S3, and any configured alert delivery.
