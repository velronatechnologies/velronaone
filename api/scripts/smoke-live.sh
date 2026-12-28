#!/bin/sh
set -eu

API_BASE=${API_BASE:-https://velronaone-api.onrender.com}
API_BASE=${API_BASE%/}

expect_status() {
  label=$1
  expected=$2
  shift 2
  actual=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$@")
  if [ "$actual" != "$expected" ]; then
    printf 'FAIL %s: expected %s, got %s\n' "$label" "$expected" "$actual" >&2
    exit 1
  fi
  printf 'PASS %s: %s\n' "$label" "$actual"
}

expect_status health 200 "$API_BASE/health"
expect_status unauthenticated-route 401 "$API_BASE/billing/status"

if [ -n "${SMOKE_FORBIDDEN_TOKEN:-}" ] && [ -n "${SMOKE_FORBIDDEN_BRANCH_ID:-}" ]; then
  expect_status forbidden-branch 403 \
    --header "Authorization: Bearer ${SMOKE_FORBIDDEN_TOKEN}" \
    --header "x-branch-id: ${SMOKE_FORBIDDEN_BRANCH_ID}" \
    "$API_BASE/inventory/products"
else
  printf 'SKIP forbidden-branch: set SMOKE_FORBIDDEN_TOKEN and SMOKE_FORBIDDEN_BRANCH_ID from an isolated restricted test user.\n'
fi
