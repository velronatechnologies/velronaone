#!/bin/sh
set -eu
umask 077

stage=configuration
path=
marker=
on_exit() {
  rc=$?
  [ -z "$path" ] || rm -f "$path"
  [ -z "$marker" ] || rm -f "$marker"
  if [ "$rc" -ne 0 ]; then
    timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    printf '{"event":"database_backup_failed","stage":"%s","exit_code":%s,"timestamp_utc":"%s"}\n' "$stage" "$rc" "$timestamp" >&2
    if [ -n "${BACKUP_ALERT_WEBHOOK:-}" ]; then
      payload=$(printf '{"event":"database_backup_failed","stage":"%s","exit_code":%s,"timestamp_utc":"%s"}' "$stage" "$rc" "$timestamp")
      if ! curl --silent --show-error --fail --max-time 10 -H 'content-type: application/json' --data "$payload" "$BACKUP_ALERT_WEBHOOK" >/dev/null 2>&1; then
        printf '{"event":"database_backup_alert_failed"}\n' >&2
      fi
    fi
  fi
}
trap on_exit EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

: "${DATABASE_URL:?DATABASE_URL must point to the production PostgreSQL service}"
: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET must be set}"
: "${AWS_ACCESS_KEY_ID:?AWS_ACCESS_KEY_ID must be set}"
: "${AWS_SECRET_ACCESS_KEY:?AWS_SECRET_ACCESS_KEY must be set}"
: "${AWS_REGION:?AWS_REGION must be set}"

prefix=${BACKUP_S3_PREFIX:-velrona-one/database}
prefix=${prefix#/}
prefix=${prefix%/}
day=$(date -u +%Y-%m-%d)
file="velrona-one-${day}.dump"
path="/tmp/${file}"
marker="/tmp/velrona-backup-latest-success.json"

stage=dump
pg_dump --no-owner --no-acl --format=custom --file="$path" "$DATABASE_URL"
size_bytes=$(wc -c < "$path" | tr -d ' ')
stage=upload_dump
aws s3 cp "$path" "s3://${BACKUP_S3_BUCKET}/${prefix}/${file}" --only-show-errors --sse AES256

# Keep the most recent 14 dated dumps in the configured prefix.
stage=retention
cutoff=$(date -u -d '13 days ago' +%Y-%m-%d)
listing=$(aws s3 ls "s3://${BACKUP_S3_BUCKET}/${prefix}/" --recursive)
printf '%s\n' "$listing" | while read -r object_day object_time object_size object_key; do
  case "$object_key" in
    "$prefix"/velrona-one-*.dump)
      if [ "$object_day" \< "$cutoff" ]; then
        aws s3 rm "s3://${BACKUP_S3_BUCKET}/${object_key}" --only-show-errors
      fi
      ;;
    esac
  done

stage=write_success_marker
timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"status":"success","timestamp_utc":"%s","object":"%s/%s","size_bytes":%s,"encryption":"SSE-S3-AES256","retention_days":14}\n' "$timestamp" "$prefix" "$file" "$size_bytes" > "$marker"
aws s3 cp "$marker" "s3://${BACKUP_S3_BUCKET}/${prefix}/latest-success.json" --only-show-errors --content-type application/json --sse AES256
stage=complete
printf '{"event":"database_backup_succeeded","timestamp_utc":"%s","object":"%s/%s","size_bytes":%s,"retention_days":14}\n' "$timestamp" "$prefix" "$file" "$size_bytes"
