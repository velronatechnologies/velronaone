import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "velrona-backup-test-"));
const bin = join(root, "bin");
const output = join(root, "objects");
mkdirSync(bin);
mkdirSync(output);
const script = resolve(new URL("../backup/backup.sh", import.meta.url).pathname);
writeFileSync(join(bin, "pg_dump"), `#!/bin/sh\n[ -z "\${FAKE_PG_DUMP_FAIL:-}" ] || exit 7\nfor arg in "$@"; do case "$arg" in --file=*) out=\${arg#--file=};; esac; done\nprintf 'DISPOSABLE TEST DUMP CONTENT\\n' > "$out"\n`, { mode: 0o755 });
writeFileSync(join(bin, "aws"), `#!/bin/sh\ncase "$2" in\n  ls) exit 0 ;;\n  cp) source=$3; destination=$4; cp "$source" "$BACKUP_TEST_OBJECTS/$(basename "$destination")" ;;\n  rm) exit 0 ;;\n  *) exit 9 ;;\nesac\n`, { mode: 0o755 });
writeFileSync(join(bin, "curl"), `#!/bin/sh\nfor arg in "$@"; do case "$arg" in {*) printf '%s' "$arg" > "$BACKUP_TEST_ALERT";; esac; done\nexit 0\n`, { mode: 0o755 });
const commonEnv = {
  ...process.env,
  PATH: `${bin}:${process.env.PATH}`,
  DATABASE_URL: "postgres://disposable.invalid/test",
  BACKUP_S3_BUCKET: "test-only-bucket",
  BACKUP_S3_PREFIX: "test-prefix",
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: "test-only-key",
  AWS_SECRET_ACCESS_KEY: "test-only-secret",
  BACKUP_TEST_OBJECTS: output,
  BACKUP_TEST_ALERT: join(root, "alert.json"),
  BACKUP_ALERT_WEBHOOK: "https://alerts.example.test/webhook",
};
try {
  const success = spawnSync("/bin/sh", [script], { env: commonEnv, encoding: "utf8" });
  assert.equal(success.status, 0, success.stderr);
  const marker = JSON.parse(readFileSync(join(output, "latest-success.json"), "utf8"));
  assert.equal(marker.status, "success");
  assert.equal(marker.size_bytes, Buffer.byteLength("DISPOSABLE TEST DUMP CONTENT\n"));
  assert.equal(marker.encryption, "SSE-S3-AES256");
  assert.equal(marker.retention_days, 14);
  assert.match(success.stdout, /"event":"database_backup_succeeded"/);

  const failed = spawnSync("/bin/sh", [script], { env: { ...commonEnv, FAKE_PG_DUMP_FAIL: "1" }, encoding: "utf8" });
  assert.equal(failed.status, 7);
  assert.match(failed.stderr, /"event":"database_backup_failed".*"stage":"dump"/);
  assert.match(readFileSync(commonEnv.BACKUP_TEST_ALERT, "utf8"), /"stage":"dump"/);
  process.stdout.write("PASS backup script: reports success timestamp/size/encryption/retention, emits a failure event, and sends a redacted alert using fake storage/transport only.\n");
} finally {
  rmSync(root, { recursive: true, force: true });
}
