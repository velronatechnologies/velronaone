#!/bin/sh
set -eu
umask 077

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
trap 'rm -f "$path"' EXIT HUP INT TERM

pg_dump --no-owner --no-acl --format=custom --file="$path" "$DATABASE_URL"
aws s3 cp "$path" "s3://${BACKUP_S3_BUCKET}/${prefix}/${file}" --only-show-errors --sse AES256

# Keep the most recent 14 dated dumps in the configured prefix.
cutoff=$(date -u -d '13 days ago' +%Y-%m-%d)
aws s3 ls "s3://${BACKUP_S3_BUCKET}/${prefix}/" --recursive | while read -r object_day object_time object_size object_key; do
  case "$object_key" in
    "$prefix"/velrona-one-*.dump)
      if [ "$object_day" \< "$cutoff" ]; then
        aws s3 rm "s3://${BACKUP_S3_BUCKET}/${object_key}" --only-show-errors
      fi
      ;;
  esac
done
