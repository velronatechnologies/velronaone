# Velrona One

Velrona One is a separate ERP application intended for a subdomain of the Velrona website. This first milestone implements a Next.js browser app, NestJS API, local PostgreSQL, organization scoped access, trial license validation, and a billing workflow for accounts, customers, invoices, and payments. The remaining module schemas are reserved for future work.

## Local setup

1. Start PostgreSQL: `docker compose up -d db` from this directory.
2. Copy `api/.env.example` to `api/.env`, then set `JWT_SECRET` to a random value of at least 32 characters. The example database password is for local development only.
3. In `api`, run `npm ci`, `npm run db:migrate`, then `npm run dev`.
4. In a second terminal, run `npm ci` and `npm run dev` from `web`.
5. Open `http://127.0.0.1:3000` locally. Request `GET http://127.0.0.1:3000/api/health` to check the full browser to API to database route.

The Next.js app routes `/api/*` to the NestJS API. Set `API_INTERNAL_URL` to the API's internal address when deploying them on different hosts or containers.

For production, use managed PostgreSQL, set unique database and JWT credentials, deploy behind TLS, and run migrations before starting the API. Do not use the local development credentials in production. The current browser prototype stores its access token in local storage; move authentication to secure, HTTP only cookies before a public deployment.

## Billing API flow

Register with `POST /auth/register` (`organizationName`, business address fields, `countryCode`, `email`, `password`; Indian businesses also provide `gstin` or set `gstNotRegistered`). Use the returned token as a Bearer token. Create a customer with `POST /parties` (`kind: customer`, `name`). Create an account with `POST /finance/accounts` (`code`, `name`, `type`). Create an invoice with `POST /finance/invoices` (`customerId`, `number`, `currency`, `dueAt`, `lines` containing `description`, `quantity`, `unitPriceMinor`). Optional invoice fields include `billingPeriod` (`YYYY-MM`), `sacCode`, `reverseCharge`, `discountMinor`, `cgstRateBps`, and `sgstRateBps` (250 means 2.5%). Issue it with `POST /finance/invoices/:id/issue`. Record a payment with `POST /finance/invoices/:id/payments` (`amountMinor`, `reference`, `paymentMode`, such as `cash` or `upi`). Monetary amounts use the smallest currency unit, such as paise or cents.

This is a development foundation, not production accounting software. The account list is a chart of accounts and is not yet connected to invoice or payment postings. Invoice totals apply the entered discount, CGST, and SGST rates; IGST, place-of-supply validation, balanced journal entries, refunds, and payment gateway processing are not implemented. Payments are recorded as received; they are not processed by a gateway.

## WhatsApp invoice messaging

The billing screen can send an issued invoice, an outstanding balance reminder, and a payment receipt through the WhatsApp Cloud API. The customer must have a valid E.164 phone number and a recorded opt-in. Add the number and check the consent box when creating a customer. Draft invoices cannot be sent, and reminders are blocked when the balance is zero.

To enable sending, create/configure a Meta WhatsApp Business Cloud API app and provide its phone number ID, an access token with messaging permission, and approved WhatsApp message template names. Put these values in the API's private environment (`api/.env` locally; runtime secrets in hosted environments), using the names shown in `api/.env.example`. Never put the access token in the web app or commit it. Set the template language to the language code approved in Meta. The three templates must have four body text parameters in this order:

- Invoice: customer name, invoice number, currency and total, due date.
- Reminder: customer name, invoice number, currency and outstanding balance, due date.
- Receipt: customer name, invoice number, currency and payment amount, payment reference.

The authenticated API routes are `POST /finance/invoices/:id/whatsapp/invoice`, `POST /finance/invoices/:id/whatsapp/reminder`, and `POST /finance/invoices/:id/whatsapp/receipt` (receipt JSON includes `paymentId`). `POST /parties/:id/whatsapp-consent` records or clears consent. `GET /finance/invoices/:id/whatsapp` returns send history, and `GET /finance/whatsapp/status` reports which configuration variables are missing without exposing secret values. The invoice screen shows consent state, send readiness, and whether WhatsApp accepted or rejected a send. An accepted send is not a delivery confirmation. This is outbound template messaging; inbound replies and delivery-status webhooks are not implemented yet. Real sends require Meta credentials and approved templates, and must be tried with a consenting test recipient.

For a Meta review recording, wait until the database migration, Meta credentials, and approved templates are configured. Use a test workspace and consenting test number. Record the customer form with WhatsApp consent, create and issue an invoice, show the invoice's consent and send readiness, send the invoice template, then show it arriving on the test recipient's phone. Keep tokens and real customer data out of the recording.

## Checks

Run `npm run typecheck` and `npm run build` in both `api` and `web`. With the API and PostgreSQL running, `npm run test:integration` in `api` checks registration, tenant isolation, issuing, partial payment, overpayment rejection, and final payment.
