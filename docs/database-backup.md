# Velrona One database backup

The API repository contains a Render Cron Job definition in `render.yaml` on
the Starter plan. It runs daily at 21:30 UTC (03:00 India Standard Time) and writes encrypted
PostgreSQL custom-format dumps to an owner-controlled S3 bucket. The job keeps
14 daily dumps. The app database is not used as backup storage. Render will
bill the Cron Job separately; keep it enabled only after its cost and backup
configuration are reviewed by the owner.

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
   Job's private environment. Never paste these values into a repository or
   support message.
4. Run the job once from Render and confirm the job succeeds and a dated
   `velrona-one-YYYY-MM-DD.dump` object exists in the bucket. The service
   definition alone does not prove that the production job has run.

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

## Verification limits

The job needs a configured S3 bucket, IAM key, and production `DATABASE_URL`.
Those are intentionally not present in this checkout. A local dump/restore
check can validate the script and format, but the owner must confirm the first
production Cron Job run and object presence in Render and S3.
