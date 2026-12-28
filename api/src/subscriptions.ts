import { BadGatewayException, BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, Logger, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { AuthGuard, AuthedRequest } from "./auth";
import { query, transaction } from "./db";

type Plan = "starter" | "growth" | "multi_branch";
type Cycle = "monthly" | "annual";
const envValue = (name: string) => process.env[name]?.trim() || undefined;
const PLAN_MONTHLY_PAISE: Record<Plan, number> = { starter: 49900, growth: 99900, multi_branch: 199900 };
const isPlan = (value: unknown): value is Plan => value === "starter" || value === "growth" || value === "multi_branch";
const isCycle = (value: unknown): value is Cycle => value === "monthly" || value === "annual";
const configured = () => Boolean(envValue("RAZORPAY_KEY_ID") && envValue("RAZORPAY_KEY_SECRET") && envValue("RAZORPAY_WEBHOOK_SECRET"));
const apiBase = () => (process.env.RAZORPAY_API_BASE_URL || "https://api.razorpay.com/v1").replace(/\/$/, "");
const receipt = () => `V1-${Date.now()}-${randomBytes(3).toString("hex")}`;
const cents = (amount: number) => Math.round(amount);
const stateCodes: Record<string, string> = { "jammu and kashmir":"01", "himachal pradesh":"02", punjab:"03", chandigarh:"04", uttarakhand:"05", haryana:"06", delhi:"07", rajasthan:"08", "uttar pradesh":"09", bihar:"10", sikkim:"11", "arunachal pradesh":"12", nagaland:"13", manipur:"14", mizoram:"15", tripura:"16", meghalaya:"17", assam:"18", "west bengal":"19", jharkhand:"20", odisha:"21", chhattisgarh:"22", "madhya pradesh":"23", gujarat:"24", "daman and diu":"25", "dadra and nagar haveli":"26", maharashtra:"27", "andhra pradesh":"28", karnataka:"29", goa:"30", lakshadweep:"31", kerala:"32", "tamil nadu":"33", puducherry:"34", "andaman and nicobar islands":"35", telangana:"36", "andhra pradesh (new)":"37", ladakh:"38" };
const stateCode = (gstin?: string | null, state?: string | null) => gstin?.match(/^\d{2}/)?.[0] || (state && /^\d{2}$/.test(state.trim()) ? state.trim() : state ? stateCodes[state.trim().toLowerCase()] : undefined);

class RazorpayApiError extends Error {
  constructor(readonly statusCode: number, readonly operation: string, readonly details: { code?: string; description?: string; field?: string; source?: string; step?: string }) { super("Razorpay API request failed"); }
}
const safeProviderText = (value: unknown, maxLength = 240) => String(value ?? "")
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
  .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, "[redacted-number]")
  .replace(/\b(email|phone|contact|address|customer_name|name)\s*[:=]\s*[^,;]+/gi, "$1=[redacted]")
  .replace(/\b(?:rzp_(?:test|live)_|pay_|sub_|cus_|plan_)[A-Za-z0-9_-]{5,}\b/g, "[redacted-id]")
  .slice(0, maxLength);

async function razorpay(path: string, init: RequestInit = {}) {
  const key = envValue("RAZORPAY_KEY_ID");
  const secret = envValue("RAZORPAY_KEY_SECRET");
  if (!key || !secret) throw new Error("Payments are not configured");
  const auth = Buffer.from(`${key}:${secret}`).toString("base64");
  const response = await fetch(`${apiBase()}${path}`, { ...init, headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const payload = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) {
    const error = payload.error && typeof payload.error === "object" ? payload.error : {};
    const operation = path === "/customers" ? "customer_create" : path.startsWith("/customers?") ? "customer_list" : path === "/plans" ? "plan_create" : path === "/subscriptions" ? "subscription_create" : path.startsWith("/subscriptions/") ? "subscription_update" : path.startsWith("/payments/") ? "payment_fetch" : "provider_request";
    throw new RazorpayApiError(response.status, operation, {
      code: safeProviderText(error.code, 80),
      description: safeProviderText(error.description),
      field: safeProviderText(error.field, 80),
      source: safeProviderText(error.source, 80),
      step: safeProviderText(error.step, 80),
    });
  }
  return payload;
}

type RazorpayCustomer = { id: string; email?: string | null; contact?: string | null };
const normalizedEmail = (value?: string | null) => value?.trim().toLowerCase() || "";
const normalizedContact = (value?: string | null) => value?.replace(/\D/g, "") || "";
const emailDomain = (value?: string | null) => normalizedEmail(value).split("@")[1] || "missing";

async function getRazorpayCustomer(id: string): Promise<RazorpayCustomer> {
  return await razorpay(`/customers/${encodeURIComponent(id)}`) as RazorpayCustomer;
}

async function findExistingRazorpayCustomer(email: string, contact?: string | null): Promise<RazorpayCustomer | undefined> {
  const wantedEmail = normalizedEmail(email);
  const wantedContact = normalizedContact(contact);
  // Razorpay's customer list is merchant-wide. Reuse an existing customer only for the
  // exact billing email. Contact is a tie-breaker if the merchant has duplicate entries
  // for that same email; it must never cause reuse across different workspace emails.
  // A shared billing email across workspaces intentionally maps to the same provider
  // customer; each workspace still stores its own id in its own subscription row.
  let emailMatch: RazorpayCustomer | undefined;
  for (let skip = 0; skip < 10000; skip += 100) {
    const page = await razorpay(`/customers?count=100&skip=${skip}`) as { items?: RazorpayCustomer[] };
    const items = Array.isArray(page.items) ? page.items : [];
    const matches = wantedEmail ? items.filter(item => normalizedEmail(item.email) === wantedEmail) : [];
    const contactMatch = wantedContact ? matches.find(item => normalizedContact(item.contact) === wantedContact) : undefined;
    if (contactMatch?.id) return contactMatch;
    if (!emailMatch) emailMatch = matches.find(item => item.id);
    if (items.length < 100) break;
  }
  return emailMatch;
}

async function resolveRazorpayCustomer(email: string, name: string, contact?: string | null): Promise<RazorpayCustomer> {
  try {
    return await razorpay("/customers", { method: "POST", body: JSON.stringify({ name, email, ...(contact ? { contact: contact.replace(/^\+/, "") } : {}), fail_existing: 0 }) }) as RazorpayCustomer;
  } catch (error) {
    if (!(error instanceof RazorpayApiError) || error.operation !== "customer_create" || !/customer already exists/i.test(error.details.description || "")) throw error;
    const existing = await findExistingRazorpayCustomer(email, contact);
    if (existing?.id) return existing;
    throw error;
  }
}

async function audit(org: string, actor: string, action: string, details: Record<string, unknown>) {
  await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,$3,'subscription',$4::jsonb)", [org, actor, action, JSON.stringify(details)]);
}
function requireOwner(req: AuthedRequest) {
  if (req.principal.role !== "owner" && !req.principal.platformAdmin) throw new ForbiddenException("Only a workspace owner can manage billing.");
}

@Controller("billing")
@UseGuards(AuthGuard)
export class SubscriptionController {
  private readonly logger = new Logger(SubscriptionController.name);
  @Get("status")
  async status(@Req() req: AuthedRequest) {
    const result = await query(`SELECT plan,status,billing_cycle,trial_ends_at,period_start,period_end,grace_until,founding,cancel_at_period_end,razorpay_subscription_id,updated_at FROM core.subscriptions WHERE organization_id=$1`, [req.principal.organizationId]);
    const row = result.rows[0];
    if (!row) return { plan: "starter", status: "trialing", trialEndsAt: null, founding: false, paymentsConfigured: configured() };
    return { ...row, razorpay_subscription_id: undefined, paymentsConfigured: configured() };
  }

  @Get()
  async billing(@Req() req: AuthedRequest) {
    requireOwner(req);
    const [sub, payments, org] = await Promise.all([
      query("SELECT plan,status,billing_cycle,trial_ends_at,period_start,period_end,grace_until,founding,cancel_at_period_end,pending_plan,pending_billing_cycle,pending_effective_at,razorpay_subscription_id FROM core.subscriptions WHERE organization_id=$1", [req.principal.organizationId]),
      query("SELECT id,plan,billing_cycle,status,taxable_paise,cgst_paise,sgst_paise,igst_paise,total_paise,receipt_number,paid_at,created_at FROM core.subscription_payments WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100", [req.principal.organizationId]),
      query("SELECT name,trade_name,gstin,address_line1,address_line2,city,state,postal_code FROM core.organizations WHERE id=$1", [req.principal.organizationId]),
    ]);
    return { subscription: sub.rows[0] || null, payments: payments.rows, organization: org.rows[0] || null, business: { name: "Velrona Technologies Private Limited", gstin: process.env.BUSINESS_GSTIN || null, address: process.env.BUSINESS_ADDRESS || null }, hasRazorpaySubscription: Boolean(sub.rows[0]?.razorpay_subscription_id), paymentsConfigured: configured() };
  }

  @Post("quote")
  async quote(@Req() req: AuthedRequest, @Body() body: { plan?: string; cycle?: string }) {
    requireOwner(req);
    if (!isPlan(body.plan) || !isCycle(body.cycle)) throw new BadRequestException("Choose a valid plan and billing cycle.");
    const row = (await query<{ founding: boolean; trial_ends_at: Date | null; status: string }>("SELECT founding,trial_ends_at,status FROM core.subscriptions WHERE organization_id=$1", [req.principal.organizationId])).rows[0];
    const founding = Boolean(row?.founding);
    if (founding && body.plan !== "growth") throw new BadRequestException("Founding workspaces are locked to Growth at ₹499/month.");
    if (founding && body.cycle !== "monthly") throw new BadRequestException("Founding workspaces use the locked ₹499 monthly Growth rate.");
    const monthlyRate = founding ? 49900 : PLAN_MONTHLY_PAISE[body.plan];
    const taxablePaise = cents(monthlyRate * (body.cycle === "annual" ? 12 : founding ? 1 : 1.2));
    const usage = (await query<{ branches: number; users: number }>("SELECT (SELECT count(*)::int FROM core.branches WHERE organization_id=$1 AND is_active) branches,(SELECT count(*)::int FROM core.memberships WHERE organization_id=$1 AND is_active) users", [req.principal.organizationId])).rows[0];
    const buyer = (await query<{ gstin: string | null; state: string | null }>("SELECT gstin,state FROM core.organizations WHERE id=$1", [req.principal.organizationId])).rows[0];
    const sellerCode = stateCode(process.env.BUSINESS_GSTIN, process.env.BUSINESS_STATE_CODE);
    const buyerCode = stateCode(buyer?.gstin, buyer?.state);
    const taxStateConfigured = Boolean(sellerCode && buyerCode);
    const intraState = taxStateConfigured && sellerCode === buyerCode;
    const cgstPaise = intraState ? Math.round(taxablePaise * 9 / 100) : 0;
    const sgstPaise = intraState ? Math.round(taxablePaise * 9 / 100) : 0;
    const igstPaise = intraState ? 0 : Math.round(taxablePaise * 18 / 100);
    const limits = body.plan === "starter" ? { branches: 1, users: 3, pos: false } : body.plan === "growth" ? { branches: 1, users: 10, pos: true } : { branches: null, users: null, pos: true };
    return { plan: body.plan, cycle: body.cycle, founding, trialEndsAt: row?.status === "trialing" ? row.trial_ends_at : null, usage, limits, taxType: !taxStateConfigured ? "state_config_required" : intraState ? "intra_state" : "inter_state", taxStateConfigured, taxablePaise, cgstPaise, sgstPaise, igstPaise, totalPaise: taxablePaise + cgstPaise + sgstPaise + igstPaise, currency: "INR", configured: configured(), message: configured() ? undefined : "Payments are not configured yet. Please contact your workspace owner." };
  }

  @Post("checkout")
  async checkout(@Req() req: AuthedRequest, @Body() body: { plan?: string; cycle?: string }) {
    requireOwner(req);
    if (!isPlan(body.plan) || !isCycle(body.cycle)) throw new BadRequestException("Choose a valid plan and billing cycle.");
    const quote = await this.quote(req, body);
    this.logger.log(JSON.stringify({ event: "razorpay_checkout_attempt", plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise }));
    if (!configured()) {
      this.logger.warn(JSON.stringify({ event: "razorpay_checkout_create_failed", reason: "payments_not_configured", plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise }));
      return { configured: false, message: "Payments are not configured yet. Please contact your workspace owner." };
    }
    if (!quote.taxStateConfigured) throw new BadRequestException("Configure BUSINESS_GSTIN or BUSINESS_STATE_CODE in the API environment and complete the workspace state before starting a GST checkout.");
    const current = (await query<{ plan: string; billing_cycle: string; status: string; period_end: Date | null; trial_ends_at: Date | null; razorpay_subscription_id: string | null; razorpay_customer_id: string | null }>("SELECT plan,billing_cycle,status,period_end,trial_ends_at,razorpay_subscription_id,razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [req.principal.organizationId])).rows[0];
    if (current?.razorpay_subscription_id && ["active", "past_due"].includes(current.status) && current.plan === body.plan && current.billing_cycle === body.cycle) return { configured: true, alreadyActive: true, message: "This plan and billing cycle are already active." };
    if (current?.razorpay_subscription_id && ["active", "past_due"].includes(current.status) && (current.plan !== body.plan || current.billing_cycle !== body.cycle)) {
      const period = body.cycle === "annual" ? "yearly" : "monthly";
      try {
        const scheduledPlan = await razorpay("/plans", { method: "POST", body: JSON.stringify({ period, interval: 1, item: { name: `Velrona One ${body.plan} ${body.cycle}`, amount: quote.totalPaise, currency: "INR", description: "Velrona One workspace subscription including GST" } }) });
        this.logger.log(JSON.stringify({ event: "razorpay_plan_created", plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise, razorpayPeriod: period, change: "scheduled" }));
        await razorpay(`/subscriptions/${encodeURIComponent(current.razorpay_subscription_id)}`, { method: "POST", body: JSON.stringify({ plan_id: scheduledPlan.id, schedule_change_at: "cycle_end" }) });
      } catch (error) {
        const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
        const providerError = error instanceof RazorpayApiError ? { httpStatus: error.statusCode, operation: error.operation, ...error.details } : undefined;
        this.logger.error(JSON.stringify({ event: "razorpay_checkout_create_failed", reason, plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise, razorpayPeriod: period, change: "scheduled", providerError }));
        throw new BadGatewayException("Razorpay could not schedule this plan change. No new payment was verified. Please retry or contact support.");
      }
      await query("UPDATE core.subscriptions SET pending_plan=$2,pending_billing_cycle=$3,pending_effective_at=period_end,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, body.plan, body.cycle]);
      await audit(req.principal.organizationId, req.principal.userId, "subscription_plan_change_scheduled", { plan: body.plan, cycle: body.cycle });
      return { configured: true, scheduled: true, effectiveAt: current.period_end, message: "Plan change is scheduled for the next billing cycle." };
    }
    const org = (await query<{ name: string; trade_name: string | null; billing_email: string | null; phone_e164: string | null }>("SELECT name,trade_name,billing_email,phone_e164 FROM core.organizations WHERE id=$1", [req.principal.organizationId])).rows[0];
    const user = (await query<{ email: string }>("SELECT email FROM core.users WHERE id=$1", [req.principal.userId])).rows[0];
    const definedCustomerEmail = normalizedEmail(org.billing_email) || normalizedEmail(user.email);
    if (!definedCustomerEmail) throw new BadRequestException("Set a workspace billing email or owner email before starting checkout.");
    let customer: RazorpayCustomer;
    let plan: any;
    let subscription: any;
    const period = body.cycle === "annual" ? "yearly" : "monthly";
    try {
      let storedCustomer: RazorpayCustomer | undefined;
      if (current?.razorpay_customer_id) {
        try {
          const existing = await getRazorpayCustomer(current.razorpay_customer_id);
          if (normalizedEmail(existing.email) === definedCustomerEmail) storedCustomer = existing;
          else this.logger.warn(JSON.stringify({ event: "razorpay_checkout_customer_stale", customerIdPrefix: current.razorpay_customer_id.slice(0, 8), storedEmailDomain: emailDomain(existing.email), expectedEmailDomain: emailDomain(definedCustomerEmail) }));
        } catch (error) {
          if (!(error instanceof RazorpayApiError) || error.statusCode !== 404) throw error;
        }
      }
      customer = storedCustomer || await resolveRazorpayCustomer(definedCustomerEmail, org.trade_name || org.name, org.phone_e164);
      // Persist as soon as the customer is known. If plan/subscription creation later
      // fails, a retry reuses this id instead of issuing another create-customer call.
      if (current?.razorpay_customer_id !== customer.id) {
        await query("UPDATE core.subscriptions SET razorpay_customer_id=$2,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, customer.id]);
      }
      this.logger.log(JSON.stringify({ event: "razorpay_subscription_customer_attempt", customerIdPrefix: customer.id.slice(0, 8), emailDomain: emailDomain(definedCustomerEmail), matchedDefinedEmail: normalizedEmail(customer.email) === definedCustomerEmail, reusedWorkspaceCustomer: current?.razorpay_customer_id === customer.id }));
      plan = await razorpay("/plans", { method: "POST", body: JSON.stringify({ period, interval: 1, item: { name: `Velrona One ${body.plan} ${body.cycle}`, amount: quote.totalPaise, currency: "INR", description: "Velrona One workspace subscription including GST" } }) });
      this.logger.log(JSON.stringify({ event: "razorpay_plan_created", plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise, razorpayPeriod: period }));
      const startsAfterTrial = current?.status === "trialing" && current.trial_ends_at && current.trial_ends_at > new Date();
      const subscriptionPayload = { plan_id: plan.id, total_count: body.cycle === "annual" ? 10 : 120, quantity: 1, customer_notify: true, ...(startsAfterTrial ? { start_at: Math.floor(current.trial_ends_at!.getTime() / 1000) } : {}), notes: { organization_id: req.principal.organizationId, plan: body.plan, billing_cycle: body.cycle } };
      subscription = await razorpay("/subscriptions", { method: "POST", body: JSON.stringify(subscriptionPayload) });
      const returnedSubscriptionCustomerId = typeof subscription?.customer_id === "string" ? subscription.customer_id : "";
      this.logger.log(JSON.stringify({ event: "razorpay_subscription_customer_create", attemptCustomerIdPrefix: customer.id.slice(0, 8), subscriptionCustomerIdPrefix: returnedSubscriptionCustomerId ? returnedSubscriptionCustomerId.slice(0, 8) : "not_assigned_by_create_api", emailDomain: emailDomain(definedCustomerEmail), customerIdMatchesAttempt: returnedSubscriptionCustomerId ? returnedSubscriptionCustomerId === customer.id : null, customerIdIncludedInCreatePayload: Object.prototype.hasOwnProperty.call(subscriptionPayload, "customer_id"), payloadFields: Object.keys(subscriptionPayload) }));
    } catch (error) {
      const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
      const providerError = error instanceof RazorpayApiError ? { httpStatus: error.statusCode, operation: error.operation, ...error.details } : undefined;
      this.logger.error(JSON.stringify({ event: "razorpay_checkout_create_failed", reason, plan: body.plan, cycle: body.cycle, quoteTotalPaise: quote.totalPaise, razorpayPeriod: period, providerError }));
      throw new BadGatewayException("Razorpay could not start checkout. No payment was verified or activated. Please retry or contact support.");
    }
    const receiptNumber = receipt();
    await transaction(async client => {
      await client.query("UPDATE core.subscriptions SET razorpay_customer_id=$2,razorpay_subscription_id=$3,razorpay_plan_id=$4,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, customer.id, subscription.id, plan.id]);
      await client.query("INSERT INTO core.subscription_payments(organization_id,plan,billing_cycle,status,taxable_paise,cgst_paise,sgst_paise,igst_paise,total_paise,razorpay_customer_id,razorpay_subscription_id,receipt_number) VALUES($1,$2,$3,'created',$4,$5,$6,$7,$8,$9,$10,$11)", [req.principal.organizationId, body.plan, body.cycle, quote.taxablePaise, quote.cgstPaise, quote.sgstPaise, quote.igstPaise, quote.totalPaise, customer.id, subscription.id, receiptNumber]);
    });
    return { configured: true, keyId: envValue("RAZORPAY_KEY_ID"), subscriptionId: subscription.id, customerId: customer.id, customerEmail: definedCustomerEmail, receipt: receiptNumber, quote };
  }

  @Post("verify")
  async verify(@Req() req: AuthedRequest, @Body() body: { razorpay_payment_id?: string; razorpay_subscription_id?: string; razorpay_signature?: string; razorpay_key_id?: string }) {
    requireOwner(req);
    const { razorpay_payment_id: paymentId, razorpay_subscription_id: subscriptionId, razorpay_signature: signature } = body;
    const keySecret = envValue("RAZORPAY_KEY_SECRET");
    if (!paymentId || !subscriptionId || !signature || !keySecret) {
      this.logger.warn(`Razorpay subscription verification rejected: ${!keySecret ? "key_secret_missing" : "required_fields_missing"}`);
      throw new UnauthorizedException("Payment signature is incomplete or payments are not configured.");
    }
    // Razorpay's current Subscriptions integration guide says to use the subscription_id
    // stored by our server, not the razorpay_subscription_id echoed by Checkout.
    const local = (await query<{ current_subscription_id: string | null; stored_subscription_id: string; razorpay_plan_id: string | null; attempt_customer_id: string | null; billing_email: string | null; owner_email: string | null; trial_ends_at: Date | null; payment_id: string; plan: Plan; billing_cycle: Cycle; total_paise: string; receipt_number: string }>(
      `SELECT s.razorpay_subscription_id AS current_subscription_id,s.razorpay_plan_id,p.razorpay_customer_id AS attempt_customer_id,o.billing_email,u.email AS owner_email,s.trial_ends_at,p.razorpay_subscription_id AS stored_subscription_id,p.id AS payment_id,p.plan,p.billing_cycle,p.total_paise,p.receipt_number
       FROM core.subscriptions s JOIN core.subscription_payments p ON p.organization_id=s.organization_id JOIN core.organizations o ON o.id=s.organization_id JOIN core.users u ON u.id=$2
       WHERE s.organization_id=$1 AND p.razorpay_subscription_id=$3
       ORDER BY p.created_at DESC LIMIT 1`, [req.principal.organizationId, req.principal.userId, subscriptionId],
    )).rows[0];
    if (!local) {
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason: "subscription_workspace_or_payment_record_mismatch", paymentIdPrefix: paymentId.slice(0, 8), callbackSubscriptionIdPrefix: subscriptionId.slice(0, 8), signatureLength: signature.length, keyIdPrefix: envValue("RAZORPAY_KEY_ID")?.startsWith("rzp_test_") ? "rzp_test" : envValue("RAZORPAY_KEY_ID")?.startsWith("rzp_live_") ? "rzp_live" : "other", keySecretLength: keySecret.length }));
      throw new UnauthorizedException("Subscription does not match a pending checkout in this workspace.");
    }
    const subscriptionIdsMatch = local.stored_subscription_id === subscriptionId;
    const currentSubscriptionMatchesCallback = local.current_subscription_id === subscriptionId;
    const expected = createHmac("sha256", keySecret).update(`${paymentId}|${local.stored_subscription_id}`).digest();
    let provided: Buffer;
    try { provided = Buffer.from(signature, "hex"); } catch { throw new UnauthorizedException("Payment signature is invalid."); }
    const signatureValid = provided.length === expected.length && timingSafeEqual(provided, expected);
    const keyId = envValue("RAZORPAY_KEY_ID") || "";
    const callbackKeyId = typeof body.razorpay_key_id === "string" ? body.razorpay_key_id.trim() : "";
    const keyIdPrefix = (value: string) => value.startsWith("rzp_test_") ? "rzp_test" : value.startsWith("rzp_live_") ? "rzp_live" : value ? "other" : "missing";
    this.logger.log(JSON.stringify({ event: "razorpay_subscription_verify_signature", signatureValid, paymentIdPrefix: paymentId.slice(0, 8), callbackSubscriptionIdPrefix: subscriptionId.slice(0, 8), storedAttemptSubscriptionIdPrefix: local.stored_subscription_id.slice(0, 8), subscriptionIdsMatch, currentSubscriptionIdPrefix: local.current_subscription_id?.slice(0, 8) || "missing", currentSubscriptionMatchesCallback, signatureLength: signature.length, expectedHmacPrefix: expected.toString("hex").slice(0, 8), receivedHmacPrefix: signature.slice(0, 8).toLowerCase(), keyIdPrefix: keyIdPrefix(keyId), checkoutResponseKeyIdPrefix: keyIdPrefix(callbackKeyId), checkoutKeyIdMatchesEnv: Boolean(callbackKeyId) && callbackKeyId === keyId, keySecretLength: keySecret.length }));
    if (!subscriptionIdsMatch || !currentSubscriptionMatchesCallback) {
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason: "subscription_retry_is_not_current", subscriptionIdsMatch, currentSubscriptionMatchesCallback, callbackSubscriptionIdPrefix: subscriptionId.slice(0, 8), storedAttemptSubscriptionIdPrefix: local.stored_subscription_id.slice(0, 8), currentSubscriptionIdPrefix: local.current_subscription_id?.slice(0, 8) || "missing" }));
      throw new UnauthorizedException("This checkout was superseded by a newer subscription attempt. Reopen checkout and use the latest payment link.");
    }
    let payment: any;
    try { payment = await razorpay(`/payments/${encodeURIComponent(paymentId)}`); }
    catch (error) {
      const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
      const providerError = error instanceof RazorpayApiError ? { httpStatus: error.statusCode, operation: error.operation, ...error.details } : undefined;
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason, providerError }));
      throw new BadGatewayException("Razorpay payment confirmation failed. Your subscription was not activated by this callback. If Razorpay shows success, wait for webhook processing or contact support.");
    }
    const paymentSubscriptionIdPresent = typeof payment.subscription_id === "string" && payment.subscription_id.length > 0;
    const paymentSubscriptionMatches = paymentSubscriptionIdPresent ? payment.subscription_id === local.stored_subscription_id : null;
    const paymentStatusSupported = ["captured", "authorized", "refunded"].includes(payment.status);
    const paymentAmountPaise = Number(payment.amount) || 0;
    const mandateAuthorization = paymentAmountPaise === 500 && ["authorized", "refunded"].includes(payment.status);
    const fullChargeCaptured = payment.status === "captured" && paymentAmountPaise === Number(local.total_paise);
    this.logger.log(JSON.stringify({ event: "razorpay_subscription_verify_payment", paymentIdPrefix: paymentId.slice(0, 8), paymentStatus: payment.status || "missing", paymentAmountPaise, paymentCurrency: payment.currency || "missing", paymentSubscriptionIdPrefix: paymentSubscriptionIdPresent ? payment.subscription_id.slice(0, 8) : "missing", paymentSubscriptionIdPresent, paymentSubscriptionMatches, paymentStatusSupported, mandateAuthorization, fullChargeCaptured }));
    if (!paymentStatusSupported || paymentSubscriptionMatches === false || payment.currency !== "INR" || (!mandateAuthorization && !fullChargeCaptured)) {
      const reason = !paymentStatusSupported ? "unsupported_payment_status" : paymentSubscriptionMatches === false ? "payment_subscription_id_mismatch" : payment.currency !== "INR" ? "payment_currency_mismatch" : payment.status === "refunded" ? "full_charge_refunded" : "payment_amount_mismatch";
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason, paymentStatus: payment.status || "missing", paymentAmountPaise, paymentSubscriptionIdPresent, paymentSubscriptionMatches, paymentCurrency: payment.currency || "missing" }));
      throw new UnauthorizedException("Razorpay has not confirmed this subscription authorization.");
    }
    let verifiedProviderCustomerId: string | undefined;
    if (!signatureValid || mandateAuthorization || !paymentSubscriptionIdPresent) {
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_fallback", result: "checking_provider_records", paymentIdPrefix: paymentId.slice(0, 8), subscriptionIdPrefix: local.stored_subscription_id.slice(0, 8), paymentStatus: payment.status, paymentAmountPaise: Number(payment.amount) || 0, paymentSubscriptionMatches }));
      let providerSubscription: any;
      let providerPlan: any;
      try {
        providerSubscription = await razorpay(`/subscriptions/${encodeURIComponent(local.stored_subscription_id)}`);
        const planId = providerSubscription.plan_id;
        if (!planId) throw new UnauthorizedException("Razorpay subscription plan is missing.");
        providerPlan = await razorpay(`/plans/${encodeURIComponent(planId)}`);
      } catch (error) {
        if (error instanceof UnauthorizedException) throw error;
        const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
        const providerError = error instanceof RazorpayApiError ? { httpStatus: error.statusCode, operation: error.operation, ...error.details } : undefined;
        this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_fallback", result: "provider_lookup_failed", reason, providerError }));
        throw new BadGatewayException("Razorpay could not authoritatively confirm this payment. Your subscription was not activated; support can review the payment.");
      }
      const expectedPeriod = local.billing_cycle === "annual" ? "yearly" : "monthly";
      const expectedTotal = Number(local.total_paise);
      const fetchedPlanAmount = Number(providerPlan?.item?.amount) || 0;
      const providerCustomerId = typeof providerSubscription?.customer_id === "string" ? providerSubscription.customer_id : providerSubscription?.customer?.id;
      const planMatches = providerPlan?.id === local.razorpay_plan_id && providerPlan?.item?.currency === "INR" && fetchedPlanAmount === expectedTotal && providerPlan?.period === expectedPeriod && Number(providerPlan?.interval) === 1;
      const subscriptionMatches = providerSubscription?.id === local.stored_subscription_id && ["authenticated", "active"].includes(providerSubscription?.status) && providerSubscription?.plan_id === providerPlan?.id;
      // Razorpay may refund its ₹5 setup mandate immediately and omit subscription_id
      // from that payment. The latest server-stored subscription and customer are the
      // authority; the recurring plan must still exactly match this checkout.
      const customerMatchesAttempt = Boolean(local.attempt_customer_id) && providerCustomerId === local.attempt_customer_id;
      let providerCustomerEmail = "";
      let attemptCustomerEmail = "";
      if (providerCustomerId && !customerMatchesAttempt) {
        try { providerCustomerEmail = normalizedEmail((await getRazorpayCustomer(providerCustomerId)).email); }
        catch (error) {
          const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
          const providerError = error instanceof RazorpayApiError ? { httpStatus: error.statusCode, operation: error.operation, ...error.details } : undefined;
          this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_customer_lookup", result: "provider_customer_failed", reason, providerError }));
        }
      }
      if (local.attempt_customer_id && providerCustomerId !== local.attempt_customer_id) {
        try { attemptCustomerEmail = normalizedEmail((await getRazorpayCustomer(local.attempt_customer_id)).email); }
        catch (error) {
          if (!(error instanceof RazorpayApiError) || error.statusCode !== 404) {
            const reason = error instanceof RazorpayApiError ? `razorpay_http_${error.statusCode}` : "network_or_provider_error";
            this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_customer_lookup", result: "attempt_customer_failed", reason }));
          }
        }
      }
      const emailCandidates = [
        ["workspace_billing", normalizedEmail(local.billing_email)],
        ["owner", normalizedEmail(local.owner_email)],
        ["attempt", attemptCustomerEmail],
      ] as const;
      const emailMatchSources = providerCustomerEmail ? emailCandidates.filter(([, candidate]) => candidate && candidate === providerCustomerEmail).map(([source]) => source) : [];
      let customerMatches = customerMatchesAttempt || emailMatchSources.length > 0;
      const customerEmailMatchesWorkspace = emailMatchSources.includes("workspace_billing");
      const customerRepairNeeded = Boolean(providerCustomerId) && providerCustomerId !== local.attempt_customer_id;
      if (customerMatches && providerCustomerId) verifiedProviderCustomerId = providerCustomerId;
      const paymentAmountMatches = mandateAuthorization || fullChargeCaptured;
      this.logger.log(JSON.stringify({ event: "razorpay_subscription_verify_fallback_details", paymentStatus: payment.status || "missing", paymentAmountPaise, paymentSubscriptionIdPresent, paymentSubscriptionMatches, fetchedSubscriptionStatus: providerSubscription?.status || "missing", fetchedSubscriptionIdPrefix: typeof providerSubscription?.id === "string" ? providerSubscription.id.slice(0, 8) : "missing", customerMatchesAttempt, customerEmailMatchSources: emailMatchSources, providerCustomerEmailDomain: emailDomain(providerCustomerEmail), attemptCustomerEmailDomain: emailDomain(attemptCustomerEmail), workspaceBillingEmailDomain: emailDomain(local.billing_email), ownerEmailDomain: emailDomain(local.owner_email), customerEmailMatchesWorkspace, customerRepairNeeded, fetchedSubscriptionCustomerMatches: customerMatches, fetchedPlanId: providerPlan?.id || "missing", fetchedPlanAmountPaise: fetchedPlanAmount, expectedPlanAmountPaise: expectedTotal, fetchedPlanPeriod: providerPlan?.period || "missing", expectedPlanCycle: local.billing_cycle, expectedPlanPeriod: expectedPeriod, planMatches, subscriptionMatches, customerMatches, paymentAmountMatches }));
      if (!planMatches || !subscriptionMatches || !customerMatches || !paymentAmountMatches) {
        const reason = !subscriptionMatches ? "subscription_status_or_id_mismatch" : !customerMatches ? "subscription_customer_mismatch" : !planMatches ? "plan_amount_or_cycle_mismatch" : "authorization_amount_mismatch";
        this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_fallback", result: "rejected", reason, paymentStatus: payment.status, paymentAmountPaise, paymentSubscriptionIdPresent, paymentSubscriptionMatches, fetchedSubscriptionStatus: providerSubscription?.status || "missing", fetchedSubscriptionCustomerMatches: customerMatches, fetchedPlanId: providerPlan?.id || "missing", fetchedPlanAmountPaise: fetchedPlanAmount, expectedPlanAmountPaise: expectedTotal, fetchedPlanPeriod: providerPlan?.period || "unknown", expectedPlanCycle: local.billing_cycle, expectedPeriod }));
        throw new UnauthorizedException("Razorpay payment, subscription, or plan does not match this workspace checkout.");
      }
      if (customerRepairNeeded && emailMatchSources.length > 0) {
        this.logger.log(JSON.stringify({ event: "razorpay_subscription_customer_repaired", result: "allowed_email_match", matchedEmailSources: emailMatchSources, providerCustomerIdPrefix: String(providerCustomerId).slice(0, 8), providerCustomerEmailDomain: emailDomain(providerCustomerEmail) }));
      }
      this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_fallback", result: "accepted", signatureMismatch: !signatureValid, paymentStatus: payment.status, paymentAmountPaise, paymentSubscriptionIdPresent, paymentSubscriptionMatches, customerMatches, expectedPlanAmountPaise: expectedTotal, fetchedPlanAmountPaise: fetchedPlanAmount, expectedPlanCycle: local.billing_cycle, fetchedPlanPeriod: providerPlan.period, subscriptionStatus: providerSubscription.status }));
    }
    const result = await transaction(async client => {
      const sub = await client.query("SELECT * FROM core.subscriptions WHERE organization_id=$1 AND razorpay_subscription_id=$2 FOR UPDATE", [req.principal.organizationId, local.stored_subscription_id]);
      if (!sub.rowCount) {
        this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason: "subscription_workspace_mismatch" }));
        throw new UnauthorizedException("Subscription does not belong to this workspace.");
      }
      const pending = await client.query("SELECT * FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [req.principal.organizationId, local.stored_subscription_id]);
      const record = pending.rows[0];
      if (!record) {
        this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason: "checkout_payment_record_missing" }));
        throw new UnauthorizedException("Payment record was not found.");
      }
      const mandateAuthorization = Number(payment.amount) === 500 && ["authorized", "refunded"].includes(payment.status);
      const customerIdToSave = verifiedProviderCustomerId || record.razorpay_customer_id;
      if (!mandateAuthorization && (payment.status !== "captured" || Number(payment.amount) !== Number(record.total_paise) || payment.currency !== "INR")) {
        this.logger.warn(JSON.stringify({ event: "razorpay_subscription_verify_result", result: "failed", reason: "amount_or_currency_mismatch" }));
        throw new UnauthorizedException("Razorpay payment amount or currency does not match this workspace checkout.");
      }
      if (mandateAuthorization) {
        await client.query("UPDATE core.subscription_payments SET status='authorized',razorpay_payment_id=$2,razorpay_customer_id=$3 WHERE id=$1", [record.id, paymentId, customerIdToSave]);
        await client.query("UPDATE core.subscriptions SET razorpay_customer_id=$2,plan=$3,billing_cycle=$4,status='active',period_start=CASE WHEN trial_ends_at>now() THEN trial_ends_at ELSE now() END,period_end=CASE WHEN trial_ends_at>now() THEN trial_ends_at ELSE now() END+CASE WHEN $4='annual' THEN interval '1 year' ELSE interval '1 month' END,grace_until=NULL,cancel_at_period_end=false,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, customerIdToSave, record.plan, record.billing_cycle]);
        await client.query("UPDATE core.licenses SET status='active',expires_at=CASE WHEN (SELECT trial_ends_at FROM core.subscriptions WHERE organization_id=$1)>now() THEN (SELECT trial_ends_at FROM core.subscriptions WHERE organization_id=$1) ELSE now() END+CASE WHEN $2='annual' THEN interval '1 year' ELSE interval '1 month' END WHERE organization_id=$1", [req.principal.organizationId, record.billing_cycle]);
        return { receipt: record.receipt_number as string, status: "authorized" };
      }
      await client.query("UPDATE core.subscription_payments SET status='captured',razorpay_payment_id=$2,razorpay_customer_id=$3,paid_at=now() WHERE id=$1", [record.id, paymentId, customerIdToSave]);
      await client.query("UPDATE core.subscriptions SET razorpay_customer_id=$2,plan=$3,billing_cycle=$4,status='active',period_start=CASE WHEN trial_ends_at>now() THEN trial_ends_at ELSE now() END,period_end=CASE WHEN trial_ends_at>now() THEN trial_ends_at ELSE now() END+CASE WHEN $4='annual' THEN interval '1 year' ELSE interval '1 month' END,grace_until=NULL,cancel_at_period_end=false,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, customerIdToSave, record.plan, record.billing_cycle]);
      await client.query("UPDATE core.licenses SET status='active',expires_at=CASE WHEN (SELECT trial_ends_at FROM core.subscriptions WHERE organization_id=$1)>now() THEN (SELECT trial_ends_at FROM core.subscriptions WHERE organization_id=$1) ELSE now() END+CASE WHEN $2='annual' THEN interval '1 year' ELSE interval '1 month' END WHERE organization_id=$1", [req.principal.organizationId, record.billing_cycle]);
      return { receipt: record.receipt_number as string, status: "captured" };
    });
    this.logger.log(JSON.stringify({ event: "razorpay_subscription_verify_result", result: result.status === "authorized" ? "authorized_and_activated" : "verified_and_activated" }));
    return { verified: true, receipt: result.receipt, paymentStatus: result.status };
  }

  @Post("cancel")
  async cancel(@Req() req: AuthedRequest) {
    requireOwner(req);
    const sub = (await query<{ razorpay_subscription_id: string | null; status: string }>("SELECT razorpay_subscription_id,status FROM core.subscriptions WHERE organization_id=$1", [req.principal.organizationId])).rows[0];
    if (!sub?.razorpay_subscription_id) throw new BadRequestException("There is no paid subscription to cancel.");
    if (!configured()) throw new BadRequestException("Payments are not configured. Automatic renewal could not be cancelled; contact support before your renewal date.");
    await razorpay(`/subscriptions/${encodeURIComponent(sub.razorpay_subscription_id)}/cancel`, { method: "POST", body: JSON.stringify({ cancel_at_cycle_end: 1 }) });
    await query("UPDATE core.subscriptions SET status='cancelled',period_end=COALESCE(period_end,trial_ends_at,now()),cancel_at_period_end=true,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId]);
    await audit(req.principal.organizationId, req.principal.userId, "subscription_cancel_scheduled", {});
    return { cancelAtPeriodEnd: true };
  }

  @Post("trial-extension")
  async extendTrial(@Req() req: AuthedRequest, @Body() body: { days?: number }) {
    requireOwner(req);
    const days = Number(body.days);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException("Trial extension must be 1 to 90 days.");
    await query("UPDATE core.subscriptions SET trial_ends_at=GREATEST(COALESCE(trial_ends_at,now()),now()) + ($2::text || ' days')::interval,status='trialing',updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, days]);
    await query("UPDATE core.licenses SET status='trial',expires_at=GREATEST(expires_at,now()) + ($2::text || ' days')::interval WHERE organization_id=$1", [req.principal.organizationId, days]);
    await audit(req.principal.organizationId, req.principal.userId, "subscription_trial_extended", { days });
    return { extendedByDays: days };
  }

  @Post("founding")
  async founding(@Req() req: AuthedRequest, @Body() body: { enabled?: boolean }) {
    requireOwner(req);
    if (typeof body.enabled !== "boolean") throw new BadRequestException("Choose whether founding pricing is enabled.");
    await query("UPDATE core.subscriptions SET founding=$2,plan=CASE WHEN $2 THEN 'growth' ELSE plan END,billing_cycle=CASE WHEN $2 THEN 'monthly' ELSE billing_cycle END,trial_ends_at=CASE WHEN $2 THEN now()+interval '1 month' ELSE trial_ends_at END,status=CASE WHEN $2 THEN 'trialing' ELSE status END,updated_at=now() WHERE organization_id=$1", [req.principal.organizationId, body.enabled]);
    await audit(req.principal.organizationId, req.principal.userId, body.enabled ? "subscription_founding_enabled" : "subscription_founding_disabled", {});
    return { founding: body.enabled, plan: body.enabled ? "growth" : undefined, trialEndsAt: body.enabled ? "one month from now" : undefined };
  }
}

@Controller("billing/webhooks")
export class RazorpayWebhookController {
  private readonly logger = new Logger(RazorpayWebhookController.name);
  @Post("razorpay")
  @HttpCode(200)
  async receive(@Req() req: Request, @Headers("x-razorpay-signature") signature?: string, @Headers("x-razorpay-event-id") eventId?: string) {
    const secret = envValue("RAZORPAY_WEBHOOK_SECRET");
    const rawSignatureHeader = req.headers["x-razorpay-signature"];
    const signatureValue = signature || (typeof rawSignatureHeader === "string" ? rawSignatureHeader : Array.isArray(rawSignatureHeader) ? rawSignatureHeader[0] : "");
    const headerNames = Object.keys(req.headers).map(name => name.toLowerCase()).sort();
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    let event: any;
    try { event = JSON.parse(raw.toString("utf8")); } catch { event = {}; }
    if (!event || typeof event !== "object") event = {};
    const kind = /^[a-zA-Z0-9._-]{1,80}$/.test(String(event.event || "")) ? String(event.event) : "unknown";
    // Health probes and CDN-generated requests are not Razorpay deliveries. Acknowledge
    // them without logging noisy warnings; only recognized event types enter validation.
    if (kind === "unknown") return { received: true, ignored: true };
    const subEntity = event.payload?.subscription?.entity || event.payload?.payment?.entity;
    const razorpaySubscriptionId = subEntity?.id?.startsWith?.("sub_") ? subEntity.id : subEntity?.subscription_id;
    const org = razorpaySubscriptionId ? (await query<{ organization_id: string }>("SELECT organization_id FROM core.subscriptions WHERE razorpay_subscription_id=$1", [razorpaySubscriptionId])).rows[0]?.organization_id : undefined;
    if (!secret) {
      this.logger.warn(JSON.stringify({ event: "razorpay_webhook_validation", eventType: kind, signatureValid: false, signatureHeaderPresent: headerNames.includes("x-razorpay-signature"), headerNames, contentType: req.headers["content-type"] || "missing", signatureIdPrefix: signatureValue ? signatureValue.slice(0, 8) : "missing", signatureLength: signatureValue.length, subscriptionIdPrefix: typeof razorpaySubscriptionId === "string" ? razorpaySubscriptionId.slice(0, 8) : "missing", subscriptionMatch: org ? "found" : "not_found", reason: "webhook_secret_missing" }));
      throw new UnauthorizedException("Webhook verification is not configured.");
    }
    const expected = createHmac("sha256", secret).update(raw).digest();
    let provided: Buffer;
    try { provided = Buffer.from(signatureValue, "hex"); } catch { throw new UnauthorizedException("Invalid webhook signature."); }
    const signatureValid = provided.length === expected.length && timingSafeEqual(provided, expected);
    this.logger[signatureValid ? "log" : "warn"](JSON.stringify({ event: "razorpay_webhook_validation", eventType: kind, signatureValid, signatureHeaderPresent: headerNames.includes("x-razorpay-signature"), headerNames, contentType: req.headers["content-type"] || "missing", signatureIdPrefix: signatureValue ? signatureValue.slice(0, 8) : "missing", signatureLength: signatureValue.length, subscriptionIdPrefix: typeof razorpaySubscriptionId === "string" ? razorpaySubscriptionId.slice(0, 8) : "missing", subscriptionMatch: org ? "found" : "not_found" }));
    if (!signatureValid) throw new UnauthorizedException("Invalid webhook signature.");
    if (!Object.keys(event).length) throw new UnauthorizedException("Invalid webhook payload.");
    const key = eventId || createHash("sha256").update(raw).digest("hex");
    const accepted = await transaction(async client => {
      const inserted = await client.query("INSERT INTO core.razorpay_webhook_events(event_key,organization_id,event_type,raw_event) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(event_key) DO NOTHING RETURNING event_key", [key, org || null, kind, JSON.stringify(event)]);
      if (!inserted.rowCount) return false;
      if (!org) { await client.query("UPDATE core.razorpay_webhook_events SET processing_result='unmatched' WHERE event_key=$1", [key]); return true; }
      if (["payment.captured", "subscription.charged"].includes(kind)) {
        const payment = event.payload?.payment?.entity || {};
        await client.query("UPDATE core.subscriptions SET plan=COALESCE(pending_plan,plan),billing_cycle=COALESCE(pending_billing_cycle,billing_cycle),status='active',period_start=now(),period_end=now()+CASE WHEN COALESCE(pending_billing_cycle,billing_cycle)='annual' THEN interval '1 year' ELSE interval '1 month' END,pending_plan=NULL,pending_billing_cycle=NULL,pending_effective_at=NULL,grace_until=NULL,cancel_at_period_end=false,updated_at=now() WHERE organization_id=$1", [org]);
        await client.query("UPDATE core.licenses SET status='active',expires_at=now()+CASE WHEN (SELECT billing_cycle FROM core.subscriptions WHERE organization_id=$1)='annual' THEN interval '1 year' ELSE interval '1 month' END WHERE organization_id=$1", [org]);
        if (payment.id) {
          const known = await client.query("SELECT id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_payment_id=$2", [org, payment.id]);
          if (!known.rowCount) {
            const pending = await client.query("SELECT id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2 AND status IN ('created','authorized') ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [org, razorpaySubscriptionId]);
            if (pending.rowCount) await client.query("UPDATE core.subscription_payments SET status='captured',razorpay_payment_id=$2,paid_at=now() WHERE id=$1", [pending.rows[0].id, payment.id]);
            else {
              const total = Math.max(0, Number(payment.amount) || 0);
              const sub = (await client.query<{ plan: Plan; billing_cycle: Cycle; founding: boolean; razorpay_customer_id: string | null }>("SELECT plan,billing_cycle,founding,razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [org])).rows[0];
              const buyer = (await client.query<{ gstin: string | null; state: string | null }>("SELECT gstin,state FROM core.organizations WHERE id=$1", [org])).rows[0];
              const taxable = Math.round(total * 100 / 118), tax = total - taxable;
              const sameState = stateCode(process.env.BUSINESS_GSTIN, process.env.BUSINESS_STATE_CODE) === stateCode(buyer?.gstin, buyer?.state) && Boolean(stateCode(process.env.BUSINESS_GSTIN, process.env.BUSINESS_STATE_CODE));
              const cgst = sameState ? Math.round(tax / 2) : 0, sgst = sameState ? tax - cgst : 0, igst = sameState ? 0 : tax;
              await client.query("INSERT INTO core.subscription_payments(organization_id,plan,billing_cycle,status,taxable_paise,cgst_paise,sgst_paise,igst_paise,total_paise,razorpay_customer_id,razorpay_subscription_id,razorpay_payment_id,receipt_number,paid_at) VALUES($1,$2,$3,'captured',$4,$5,$6,$7,$8,$9,$10,$11,$12,now()) ON CONFLICT DO NOTHING", [org, sub.plan, sub.billing_cycle, taxable, cgst, sgst, igst, total, sub.razorpay_customer_id, razorpaySubscriptionId, payment.id, receipt()]);
            }
          }
        }
      } else if (kind === "payment.failed") {
        await client.query("UPDATE core.subscriptions SET status='past_due',grace_until=now()+interval '7 days',updated_at=now() WHERE organization_id=$1 AND status<>'cancelled'", [org]);
        const payment = event.payload?.payment?.entity || {};
        if (payment.id) {
          const known = await client.query("SELECT id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_payment_id=$2", [org, payment.id]);
          if (!known.rowCount) {
            const pending = await client.query("SELECT id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2 AND status IN ('created','authorized') ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [org, razorpaySubscriptionId]);
            if (pending.rowCount) await client.query("UPDATE core.subscription_payments SET status='failed',razorpay_payment_id=$2 WHERE id=$1", [pending.rows[0].id, payment.id]);
            else {
              const total = Math.max(0, Number(payment.amount) || 0);
              const sub = (await client.query<{ plan: Plan; billing_cycle: Cycle; razorpay_customer_id: string | null }>("SELECT plan,billing_cycle,razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [org])).rows[0];
              const taxable = Math.round(total * 100 / 118), tax = total - taxable;
              await client.query("INSERT INTO core.subscription_payments(organization_id,plan,billing_cycle,status,taxable_paise,igst_paise,total_paise,razorpay_customer_id,razorpay_subscription_id,razorpay_payment_id,receipt_number) VALUES($1,$2,$3,'failed',$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING", [org, sub.plan, sub.billing_cycle, taxable, tax, total, sub.razorpay_customer_id, razorpaySubscriptionId, payment.id, receipt()]);
            }
          }
        }
      } else if (kind === "subscription.halted") {
        await client.query("UPDATE core.subscriptions SET status='past_due',grace_until=COALESCE(grace_until,now()+interval '7 days'),updated_at=now() WHERE organization_id=$1", [org]);
      } else if (kind === "subscription.cancelled") {
        await client.query("UPDATE core.subscriptions SET status='cancelled',period_end=COALESCE(period_end,trial_ends_at,now()),cancel_at_period_end=true,updated_at=now() WHERE organization_id=$1", [org]);
      }
      await client.query("UPDATE core.razorpay_webhook_events SET processing_result='processed' WHERE event_key=$1", [key]);
      return true;
    });
    return { received: true, duplicate: !accepted };
  }
}
