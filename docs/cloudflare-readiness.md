# Cloudflare readiness guide

No DNS changes have been made. Confirm both application providers and their
origin certificates first, then make the changes below in the `velrona.com`
Cloudflare zone.

## DNS and origin setup

1. In Vercel, confirm `velronaone.velrona.com` is attached to the production
   project and note the exact CNAME target shown there. In Cloudflare DNS add
   `velronaone` as a CNAME to that target. Keep it DNS-only until Vercel reports
   the domain valid and its certificate active; then enable the orange-cloud
   proxy.
2. In Render, add a custom API domain such as `api.velronaone.velrona.com` to
   the existing API service and wait for Render to issue its certificate. Add
   the exact CNAME target Render displays to Cloudflare. Keep DNS-only through
   Render verification, then enable the proxy. Set Vercel's `API_INTERNAL_URL`
   to the new HTTPS API hostname and Render's `APP_ORIGIN` to
   `https://velronaone.velrona.com`, then redeploy both services.
3. Set Cloudflare SSL/TLS encryption mode to **Full (strict)**. Do not use
   Flexible. Confirm both Vercel and Render show valid HTTPS certificates before
   turning on the proxy.
4. Leave MX records and email authentication records (SPF, DKIM, and DMARC TXT
   records) **DNS-only**. Do not proxy mail hosts.

Cloudflare cannot proxy a URL path separately. The Razorpay webhook endpoint
shares the API hostname: keep the API host proxied only if webhook delivery is
confirmed after the change, and add a cache bypass for the whole API hostname.
Do not challenge or cache `/billing/webhooks/razorpay`. If Cloudflare blocks
Razorpay deliveries, either add a narrowly scoped WAF skip for that path or
attach a separate Render custom hostname (for example `hooks.velronaone.velrona.com`)
and leave that hostname DNS-only, then update the webhook URL in Razorpay.

## WAF, bots, and rate limits

1. Enable Cloudflare's **Cloudflare Managed Ruleset** and **OWASP Core Ruleset**
   if included in the zone plan. Start in log/simulate mode, review events,
   then block high-confidence matches. Avoid broad rules that block JSON POSTs.
2. Enable **Bot Fight Mode**. After enabling, test signup, sign-in, reset,
   checkout, and Razorpay webhooks. Exempt verified Razorpay webhook traffic
   from browser challenges; do not exempt the rest of `/billing/*`.
3. Add rate-limit rules on `POST /auth/login`, `/auth/register`,
   `/auth/password-reset/request`, `/auth/password-reset/complete`,
   `/auth/accept-invite`, and `/auth/email-verification/resend`. A starting
   threshold is 20 requests per 10 minutes per source IP with a 10-minute block.
   Keep the API's stricter failed-login lockout in place.
4. Add rate-limit rules on `POST /billing/checkout` and `/billing/verify`,
   starting at 20 requests per 5 minutes per source IP. Exclude
   `/billing/webhooks/razorpay` from browser challenge and interactive bot
   controls; allow webhook retries and monitor delivery before adding any
   webhook-specific limit.
5. The API also applies process-local controls: five bad login attempts trigger
   an escalating email/IP lockout, the login endpoint has an IP window,
   checkout/verify have an IP window, and authenticated API traffic has a
   per-user/workspace ceiling. Cloudflare edge limits are still needed for
   distributed traffic and requests that never reach the application.

## Cache rules

1. Create a highest-priority **Bypass cache** rule for the API hostname on all
   paths. Do not cache API JSON, exports, or webhook responses.
2. Create a **Bypass cache** rule for all paths on `velronaone.velrona.com`.
   Vercel already serves static assets through its CDN; this avoids caching
   Next.js HTML, signed-in state, and any authenticated page. Do not add a
   blanket “cache everything” rule.
3. If static caching is later desired, only cache immutable build assets with
   hashed filenames and an explicit public cache policy. Keep HTML and all API
   hosts excluded.

## Verification after switching

1. Confirm DNS resolves to Cloudflare proxy addresses for the two proxied
   records, while MX/SPF/DKIM/DMARC records retain their expected DNS-only
   status.
2. Open `https://velronaone.velrona.com`, sign in, and confirm dashboard,
   invoice, import, and PDF flows load without stale or cached data.
3. Check `https://api.velronaone.velrona.com/health` returns 200 with `status: ok` and
   the expected deployed commit. Confirm an unauthenticated protected endpoint
   returns 401. Use an isolated branch-restricted user to verify a forbidden
   branch returns 403; never use a production customer's token for this check.
4. In Razorpay test mode, send a test webhook and verify it is delivered and
   acknowledged. Check Cloudflare Security Events and Render logs for blocked
   requests. Confirm there are no challenge pages or cache hits on API paths.
5. Check Cloudflare SSL mode is Full (strict), both origin certificates are
   valid, and the response headers still include HSTS, `X-Frame-Options`, and
   `X-Content-Type-Options`.

Use the exact DNS targets provided by Vercel and Render; provider targets are
not hard-coded here because they can differ by project/service.
