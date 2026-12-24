# Public deployment setup

This project uses a Next.js web app, a separate NestJS API, and PostgreSQL. The
recommended first deployment is Vercel for the web app, Render for the API, and
Supabase for PostgreSQL.

## Render API

1. In Render, create a Blueprint from this GitHub repository and select the
   root `render.yaml` file.
2. Provide `DATABASE_URL` as a private environment variable. Use a newly rotated
   Supabase Session Pooler URI. Do not use Supabase browser/API keys here.
3. Render generates a private `JWT_SECRET` from the Blueprint. Keep it in
   Render's environment settings.
4. Deploy the API and note its HTTPS service URL. Check that `/health` responds
   with status `ok` before configuring the web app.
   The Blueprint uses Render's free service plan for preview; it can sleep when
   idle and should not be treated as production availability.

## Vercel web app

1. Import the repository into Vercel and set the project root directory to
   `web`. Vercel should detect Next.js automatically.
2. Add `API_INTERNAL_URL` for Production, Preview, and Development as needed;
   set it to the Render HTTPS service origin, without a trailing slash or path.
   The Next.js rewrite sends browser `/api/*` requests to the API.
3. Deploy and use the temporary Vercel-provided domain first. Add a custom
   domain later if desired.

## Before accepting paying customers

The current repository is a development foundation. It stores login tokens in
browser local storage, grants every new workspace a 30-day trial, and has no
purchase or subscription billing flow. Do not represent a workspace as paid or
accept customer data as a production ERP until authentication is moved to
secure HTTP-only cookies, a payment provider and subscription lifecycle are
implemented, and the production security review is complete.

The Render API build runs the idempotent database migration before compiling,
using the service's `DATABASE_URL`. This adds the organization billing profile
columns used by signup and invoice printing. Existing organizations keep their
current records; add their billing details before issuing new invoices that
need complete company identity information. For local deployments, run
`npm run db:migrate` from `api` before starting the API.
Protect production data with Supabase backups and use a dedicated production
database credential. Never commit `.env` files or include secrets in Vercel
client-side environment variables.
