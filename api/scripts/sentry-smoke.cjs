const Sentry = require("@sentry/node");
const { scrubSentryEvent } = require("../dist/sentry-scrub.js");

const dsn = process.env.SENTRY_DSN?.trim();
if (!dsn) {
  process.stderr.write("SENTRY_DSN is not configured.\n");
  process.exit(1);
}

Sentry.init({ dsn, environment: "production-smoke", beforeSend: scrubSentryEvent });
Sentry.captureException(new Error("Velrona One synthetic monitoring check"));
Sentry.flush(5000).then((sent) => {
  process.stdout.write(sent ? "Synthetic Sentry event flushed. Check the Sentry project.\n" : "Sentry event did not flush before timeout.\n");
  process.exitCode = sent ? 0 : 1;
});
