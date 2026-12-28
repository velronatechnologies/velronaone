import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { Client } from "pg";

const databaseUrl = process.env.DATABASE_URL;
const testPaymentId = `pay_test_${randomUUID()}`;
const testAuthorizationPaymentId = `pay_auth_${randomUUID()}`;
const testMismatchedPaymentId = `pay_mismatch_${randomUUID()}`;
const testRefundedAuthorizationPaymentId = `pay_refunded_auth_${randomUUID()}`;
const testFullRefundPaymentId = `pay_refunded_full_${randomUUID()}`;
const testCustomerMismatchPaymentId = `pay_customer_mismatch_${randomUUID()}`;
const testOwnerEmailPaymentId = `pay_owner_email_${randomUUID()}`;
let testSubscriptionId = `sub_test_${randomUUID()}`;
let subscriptionCreateCount = 0;
let subscriptionRequestBody;
const createdPlanBodies = [];
const createdPlans = new Map();
const subscriptionPlanIds = new Map();
const subscriptionCustomerIds = new Map();
const subscriptionStatuses = new Map();
const paymentFixtures = new Map();
const scheduledPlanBodies = [];
const razorpayCustomers = [];
const createdCustomerEmails = [];
let customerCreateRequests = 0;
let failGatewayPath = null;
const vectorSignature = createHmac("sha256", "secret").update("pay_29QQoUBi1t5a6Y|sub_8t8xXXL3fGt6Ag").digest("hex");
assert.equal(vectorSignature, "81e566ca93540c3d614fe4cac1f51bd64e1c9e6fd287eeddb7da3a71f7a05a66");
if (!databaseUrl || !/127\.0\.0\.1|localhost/.test(databaseUrl)) throw new Error("Subscription tests require a disposable localhost DATABASE_URL.");
const gateway = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  res.setHeader("content-type", "application/json");
  const path = req.url || "";
  const parsedBody = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
  if (path === failGatewayPath) { failGatewayPath = null; res.statusCode = 400; res.end(JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "mock provider rejected customer email owner-private@example.test", field: "test_field", source: "business", step: "payment_initiation" } })); }
  else if (path.startsWith("/customers?") && req.method === "GET") {
    const url = new URL(path, "http://127.0.0.1"); const skip = Number(url.searchParams.get("skip") || 0); const count = Number(url.searchParams.get("count") || 100);
    res.end(JSON.stringify({ entity: "collection", count: razorpayCustomers.length, items: razorpayCustomers.slice(skip, skip + count) }));
  }
  else if (path === "/customers" && req.method === "POST") {
    customerCreateRequests++;
    const contact = String(parsedBody.contact || "").replace(/\D/g, "");
    const existing = razorpayCustomers.find(item => item.email?.toLowerCase() === String(parsedBody.email || "").toLowerCase() || (contact && String(item.contact || "").replace(/\D/g, "") === contact));
    if (existing) { res.statusCode = 400; res.end(JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "Customer already exists for the merchant", field: "email", source: "business", step: "customer_create" } })); }
    else {
      const customer = { id: `cus_test_${randomUUID()}`, email: parsedBody.email, contact: parsedBody.contact };
      razorpayCustomers.push(customer); createdCustomerEmails.push(customer.email); res.end(JSON.stringify(customer));
    }
  }
  else if (path.startsWith("/customers/") && req.method === "GET") { const customerId = decodeURIComponent(path.slice("/customers/".length)); const customer = razorpayCustomers.find(item => item.id === customerId); if (customer) res.end(JSON.stringify(customer)); else { res.statusCode = 404; res.end(JSON.stringify({ error: { description: "customer not found" } })); } }
  else if (path === "/plans" && req.method === "POST") { const planId = `plan_test_${randomUUID()}`; createdPlanBodies.push(parsedBody); createdPlans.set(planId, { id: planId, ...parsedBody }); res.end(JSON.stringify({ id: planId })); }
  else if (path.startsWith("/plans/") && req.method === "GET") { const plan = createdPlans.get(decodeURIComponent(path.slice("/plans/".length))); if (plan) res.end(JSON.stringify(plan)); else { res.statusCode = 404; res.end(JSON.stringify({ error: { description: "plan not found" } })); } }
  else if (path.startsWith("/subscriptions/") && !path.endsWith("/cancel") && req.method === "POST") { scheduledPlanBodies.push(parsedBody); res.end(JSON.stringify({ id: testSubscriptionId, status: "active" })); }
  else if (path === "/subscriptions" && req.method === "POST") {
    if (parsedBody.customer_notify !== true || parsedBody.quantity !== 1) {
      res.statusCode = 400; res.end(JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "customer_notify must be boolean", field: "customer_notify", source: "business", step: "payment_initiation" } }));
    } else { subscriptionCreateCount++; if (subscriptionCreateCount > 1) testSubscriptionId = `sub_test_${randomUUID()}`; subscriptionPlanIds.set(testSubscriptionId, parsedBody.plan_id); subscriptionRequestBody = parsedBody; res.end(JSON.stringify({ id: testSubscriptionId, plan_id: parsedBody.plan_id, status: "authenticated", short_url: `https://rzp.test/${testSubscriptionId}` })); }
  }
  else if (path.startsWith("/subscriptions/") && req.method === "GET") { const subId = decodeURIComponent(path.slice("/subscriptions/".length)); const planId = subscriptionPlanIds.get(subId); if (planId) res.end(JSON.stringify({ id: subId, plan_id: planId, customer_id: subscriptionCustomerIds.get(subId), status: subscriptionStatuses.get(subId) || "authenticated" })); else { res.statusCode = 404; res.end(JSON.stringify({ error: { description: "subscription not found" } })); } }
  else if (path === `/subscriptions/${testSubscriptionId}/cancel`) res.end(JSON.stringify({ id: testSubscriptionId, status: "cancelled" }));
  else if (path === `/subscriptions/${testSubscriptionId}` && req.method === "POST") res.end(JSON.stringify({ id: testSubscriptionId, status: "active" }));
  else if (path.startsWith("/payments/")) { const paymentId = decodeURIComponent(path.slice("/payments/".length)); const fixture = paymentFixtures.get(paymentId); if (fixture) res.end(JSON.stringify({ id: paymentId, currency: "INR", ...fixture })); else { res.statusCode = 404; res.end(JSON.stringify({ error: { description: "payment not found" } })); } }
  else { res.statusCode = 404; res.end(JSON.stringify({ error: "not found" })); }
});
await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
const gatewayPort = gateway.address().port;
const portServer = createServer(); await new Promise(resolve => portServer.listen(0, "127.0.0.1", resolve)); const apiPort = portServer.address().port; await new Promise(resolve => portServer.close(resolve));
const jwtSecret = randomBytes(48).toString("base64url");
  const keySecret = `test_${randomBytes(20).toString("hex")}`;
const webhookSecret = `test_${randomBytes(20).toString("hex")}`;
  let serverLogs = "";
  const server = spawn("node", ["-r", "ts-node/register/transpile-only", "src/main.ts"], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, HOST: "127.0.0.1", PORT: String(apiPort), NODE_ENV: "test", RAZORPAY_KEY_ID: "rzp_test_local_only", RAZORPAY_KEY_SECRET: `  ${keySecret}  `, RAZORPAY_WEBHOOK_SECRET: `  ${webhookSecret}  `, RAZORPAY_API_BASE_URL: `http://127.0.0.1:${gatewayPort}`, BUSINESS_STATE_CODE: "33" } });
  server.stdout.on("data", chunk => { serverLogs += chunk.toString(); });
  server.stderr.on("data", chunk => { serverLogs += chunk.toString(); });
const base = `http://127.0.0.1:${apiPort}`;
async function request(path, method = "GET", body, token, headers = {}) {
  const response = await fetch(base + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
async function wait() { for (let i=0;i<80;i++) { try { if ((await fetch(`${base}/health`)).ok) return; } catch {} await new Promise(resolve=>setTimeout(resolve,250)); } throw new Error("Disposable subscription API did not start."); }
try {
  await wait();
  const healthResponse = await fetch(`${base}/health`);
  assert.equal(healthResponse.status, 200);
  assert.equal(healthResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(healthResponse.headers.get("x-frame-options"), "DENY");
  assert.equal(healthResponse.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  const id = randomUUID();
  const ownerEmail = `owner-${id}@example.test`;
  const workspaceBillingEmail = `billing-${id}@example.test`;
  const owner = await request("/auth/register", "POST", { organizationName: "Subscription TEST", email: ownerEmail, billingEmail: workspaceBillingEmail, password: "subscription-test-password-123", gstNotRegistered: true, countryCode: "IN", addressLine1: "Test only", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" });
  assert.equal(owner.status, 201, JSON.stringify(owner.data));
  const token = owner.data.token;
  const other = await request("/auth/register", "POST", { organizationName: "Other Subscription TEST", email: `other-${id}@example.test`, password: "subscription-test-password-123", gstNotRegistered: true, countryCode: "IN", addressLine1: "Test only", city: "Ahmedabad", state: "Gujarat", postalCode: "380001" });
  assert.equal(other.status, 201);
  const otherQuote = await request("/billing/quote", "POST", { plan: "starter", cycle: "annual" }, other.data.token);
  assert.equal(otherQuote.data.taxType, "inter_state"); assert.deepEqual([otherQuote.data.cgstPaise, otherQuote.data.sgstPaise, otherQuote.data.igstPaise], [0,0,107784]);
  assert.equal((await request("/billing", "GET", undefined, token)).data.organization.name, "Subscription TEST");
  const initial = await request("/billing/status", "GET", undefined, token);
  assert.equal(initial.data.status, "trialing");
  const db = new Client({ connectionString: databaseUrl }); await db.connect();
  const resetTrialForCheckoutRetry = () => db.query("UPDATE core.subscriptions SET status='trialing',razorpay_subscription_id=NULL,razorpay_plan_id=NULL WHERE organization_id=$1", [owner.data.organizationId]);
  const trial = await db.query("SELECT trial_ends_at FROM core.subscriptions WHERE organization_id=$1", [owner.data.organizationId]);
  assert.ok(new Date(trial.rows[0].trial_ends_at).getTime() > Date.now() + 13 * 86400000);
  const quote = await request("/billing/quote", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(quote.status, 201); assert.deepEqual([quote.data.taxablePaise, quote.data.cgstPaise, quote.data.sgstPaise, quote.data.totalPaise], [598800, 53892, 53892, 706584]);
  const monthlyQuote = await request("/billing/quote", "POST", { plan: "starter", cycle: "monthly" }, token);
  assert.deepEqual([monthlyQuote.data.taxablePaise, monthlyQuote.data.cgstPaise, monthlyQuote.data.sgstPaise, monthlyQuote.data.totalPaise], [59880, 5389, 5389, 70658]);
  const expectedPlans = {
    starter: { annual: [598800, 53892, 53892, 0, 706584], monthly: [59880, 5389, 5389, 0, 70658] },
    growth: { annual: [1198800, 107892, 107892, 0, 1414584], monthly: [119880, 10789, 10789, 0, 141458] },
    multi_branch: { annual: [2398800, 215892, 215892, 0, 2830584], monthly: [239880, 21589, 21589, 0, 283058] },
  };
  for (const plan of ["starter", "growth", "multi_branch"]) for (const cycle of ["annual", "monthly"]) {
    const planQuote = await request("/billing/quote", "POST", { plan, cycle }, token);
    assert.deepEqual([planQuote.data.taxablePaise, planQuote.data.cgstPaise, planQuote.data.sgstPaise, planQuote.data.igstPaise, planQuote.data.totalPaise], expectedPlans[plan][cycle], `${plan} ${cycle} paise quote`);
  }
  assert.equal((await request("/branches", "POST", { name: "Starter extra branch", code: `S${id.slice(0,5)}`, type: "shop" }, token)).status, 403);
  const founding = await request("/billing/founding", "POST", { enabled: true }, token); assert.equal(founding.status, 201);
  const foundingQuote = await request("/billing/quote", "POST", { plan: "growth", cycle: "monthly" }, token);
  assert.deepEqual([foundingQuote.data.taxablePaise, foundingQuote.data.cgstPaise, foundingQuote.data.sgstPaise, foundingQuote.data.totalPaise], [49900, 4491, 4491, 58882]);
  await request("/billing/founding", "POST", { enabled: false }, token);
  failGatewayPath = "/subscriptions";
  const createFailure = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(createFailure.status, 502); assert.match(createFailure.data.message, /could not start checkout/i);
  for (let attempt=0; attempt<20 && !serverLogs.includes("razorpay_checkout_create_failed"); attempt++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.match(serverLogs, /"httpStatus":400/); assert.match(serverLogs, /"operation":"subscription_create"/); assert.match(serverLogs, /"code":"BAD_REQUEST_ERROR"/); assert.match(serverLogs, /"field":"test_field"/); assert.match(serverLogs, /"source":"business"/); assert.match(serverLogs, /"step":"payment_initiation"/); assert.match(serverLogs, /\[redacted-email\]/); assert.doesNotMatch(serverLogs, /owner-private@example\.test/);
  const checkout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(checkout.status, 201, JSON.stringify(checkout.data)); assert.equal(checkout.data.subscriptionId, testSubscriptionId);
  assert.equal(checkout.data.customerEmail, workspaceBillingEmail, "workspace billing email is the defined checkout email");
  assert.equal(createdCustomerEmails.length, 1, "first checkout creates one Razorpay customer");
  const storedCustomer = await db.query("SELECT razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal(storedCustomer.rows[0].razorpay_customer_id, checkout.data.customerId, "customer id is persisted even after a failed subscription attempt");
  const customerRequestsAfterFirstCheckout = customerCreateRequests;
  const repeatedCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(repeatedCheckout.status, 201, JSON.stringify(repeatedCheckout.data));
  assert.notEqual(repeatedCheckout.data.subscriptionId, checkout.data.subscriptionId, "retry creates a new provider subscription");
  assert.equal(repeatedCheckout.data.customerId, checkout.data.customerId, "second checkout reuses the workspace customer id");
  assert.equal(customerCreateRequests, customerRequestsAfterFirstCheckout, "second checkout does not create a Razorpay customer again");
  const currentSubscription = await db.query("SELECT razorpay_subscription_id FROM core.subscriptions WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal(currentSubscription.rows[0].razorpay_subscription_id, repeatedCheckout.data.subscriptionId, "the newest retry subscription is persisted before checkout returns");
  subscriptionCustomerIds.set(repeatedCheckout.data.subscriptionId, checkout.data.customerId);
  assert.equal(subscriptionRequestBody.customer_id, undefined, "Razorpay Subscription Create schema does not accept customer_id");
  assert.deepEqual(Object.keys(subscriptionRequestBody).sort(), ["customer_notify", "notes", "plan_id", "quantity", "start_at", "total_count"].sort(), "only documented subscription-create fields are sent");
  assert.match(serverLogs, /"event":"razorpay_subscription_customer_attempt".*"customerIdPrefix":"cus_test".*"emailDomain":"example\.test"/);
  assert.match(serverLogs, /"event":"razorpay_subscription_customer_create".*"attemptCustomerIdPrefix":"cus_test".*"customerIdIncludedInCreatePayload":false/);

  assert.equal(createdPlanBodies.at(-1)?.period, "yearly", "annual checkout creates a yearly Razorpay plan");
  assert.deepEqual(createdPlanBodies.at(-1), { period: "yearly", interval: 1, item: { name: "Velrona One starter annual", amount: 706584, currency: "INR", description: "Velrona One workspace subscription including GST" } });
  assert.equal(subscriptionRequestBody?.customer_notify, true); assert.equal(subscriptionRequestBody?.quantity, 1);
  assert.ok(subscriptionRequestBody?.start_at > Math.floor(Date.now()/1000) + 13*86400, "trial subscription must start after the no-card free trial");
  const paySignature = createHmac("sha256", keySecret).update(`${testPaymentId}|${testSubscriptionId}`).digest("hex");
  paymentFixtures.set(testAuthorizationPaymentId, { status: "authorized", subscription_id: testSubscriptionId, amount: 500 });
  const fallback = await request("/billing/verify", "POST", { razorpay_payment_id: testAuthorizationPaymentId, razorpay_subscription_id: testSubscriptionId, razorpay_signature: "0".repeat(64), razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(fallback.status, 201, JSON.stringify(fallback.data)); assert.equal(fallback.data.paymentStatus, "authorized", "₹5 mandate authorization is accepted only after the remote subscription and recurring plan match");
  assert.equal((await request("/billing/status", "GET", undefined, token)).data.status, "active", "authoritative provider fallback activates the matching workspace subscription");
  const authorizedHistory = await db.query("SELECT status,total_paise FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2 ORDER BY created_at DESC LIMIT 1", [owner.data.organizationId, testSubscriptionId]);
  assert.equal(authorizedHistory.rows[0].status, "authorized"); assert.equal(Number(authorizedHistory.rows[0].total_paise), 706584);
  for (let attempt=0; attempt<20 && !serverLogs.includes("razorpay_subscription_verify_fallback"); attempt++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_signature".*"signatureValid":false.*"expectedHmacPrefix":"[a-f0-9]{8}".*"receivedHmacPrefix":"00000000".*"keyIdPrefix":"rzp_test".*"keySecretLength":/);
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_signature".*"subscriptionIdsMatch":true.*"currentSubscriptionMatchesCallback":true.*"checkoutKeyIdMatchesEnv":true/);
  assert.doesNotMatch(serverLogs, /0{64}/, "full received HMAC must not be logged");
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_payment".*"paymentStatus":"authorized".*"paymentAmountPaise":500.*"paymentSubscriptionMatches":true/);
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_fallback_details".*"fetchedSubscriptionStatus":"authenticated".*"fetchedSubscriptionCustomerMatches":true.*"fetchedPlanAmountPaise":706584.*"expectedPlanAmountPaise":706584.*"expectedPlanCycle":"annual".*"planMatches":true/);
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_fallback".*"result":"accepted".*"signatureMismatch":true/);
  paymentFixtures.set(testPaymentId, { status: "captured", subscription_id: testSubscriptionId, amount: 706584 });
  const paid = await request("/billing/verify", "POST", { razorpay_payment_id: testPaymentId, razorpay_subscription_id: testSubscriptionId, razorpay_signature: paySignature, razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(paid.status, 201, JSON.stringify(paid.data)); assert.equal(paid.data.verified, true);
  await resetTrialForCheckoutRetry();
  const ownerEmailCustomer = { id: `cus_owner_email_${randomUUID()}`, email: ownerEmail };
  razorpayCustomers.push(ownerEmailCustomer);
  const ownerEmailCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(ownerEmailCheckout.status, 201); subscriptionCustomerIds.set(ownerEmailCheckout.data.subscriptionId, ownerEmailCustomer.id);
  paymentFixtures.set(testOwnerEmailPaymentId, { status: "refunded", amount: 500 });
  const ownerEmailAccepted = await request("/billing/verify", "POST", { razorpay_payment_id: testOwnerEmailPaymentId, razorpay_subscription_id: ownerEmailCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64) }, token);
  assert.equal(ownerEmailAccepted.status, 201, JSON.stringify(ownerEmailAccepted.data));
  assert.match(serverLogs, /"customerEmailMatchSources":\["owner"\]/);
  assert.match(serverLogs, /"ownerEmailDomain":"example\.test"/);
  await resetTrialForCheckoutRetry();
  const refundedCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(refundedCheckout.status, 201); subscriptionCustomerIds.set(refundedCheckout.data.subscriptionId, refundedCheckout.data.customerId);
  paymentFixtures.set(testRefundedAuthorizationPaymentId, { status: "refunded", amount: 500 });
  const refundedAuthorization = await request("/billing/verify", "POST", { razorpay_payment_id: testRefundedAuthorizationPaymentId, razorpay_subscription_id: refundedCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64), razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(refundedAuthorization.status, 201, JSON.stringify(refundedAuthorization.data)); assert.equal(refundedAuthorization.data.paymentStatus, "authorized", "a refunded ₹5 mandate payment is accepted after remote subscription, customer, and plan verification");
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_payment".*"paymentStatus":"refunded".*"paymentAmountPaise":500.*"paymentSubscriptionIdPresent":false.*"paymentSubscriptionMatches":null/);
  assert.match(serverLogs, /"event":"razorpay_subscription_verify_fallback_details".*"paymentStatus":"refunded".*"fetchedSubscriptionCustomerMatches":true/);
  await resetTrialForCheckoutRetry();
  const staleCustomerId = `cus_stale_${randomUUID()}`;
  await db.query("UPDATE core.subscriptions SET razorpay_customer_id=$2 WHERE organization_id=$1", [owner.data.organizationId, staleCustomerId]);
  razorpayCustomers.push({ id: staleCustomerId, email: `stale-${id}@example.test` });
  const repairedCustomer = { id: `cus_repaired_${randomUUID()}`, email: createdCustomerEmails[0] };
  razorpayCustomers.push(repairedCustomer);
  const staleCustomerCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(staleCustomerCheckout.status, 201); assert.equal(staleCustomerCheckout.data.customerEmail, workspaceBillingEmail);
  assert.notEqual(staleCustomerCheckout.data.customerId, staleCustomerId, "checkout replaces a stored customer whose email does not match the defined billing email");
  const attemptCustomerBeforeVerify = await db.query("SELECT razorpay_customer_id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2", [owner.data.organizationId, staleCustomerCheckout.data.subscriptionId]);
  assert.equal(attemptCustomerBeforeVerify.rows[0].razorpay_customer_id, staleCustomerCheckout.data.customerId, "checkout attempt stores the exact resolved customer id used for its subscription");
  subscriptionCustomerIds.set(staleCustomerCheckout.data.subscriptionId, repairedCustomer.id);
  paymentFixtures.set(testCustomerMismatchPaymentId, { status: "refunded", amount: 500 });
  const staleCustomerAccepted = await request("/billing/verify", "POST", { razorpay_payment_id: testCustomerMismatchPaymentId, razorpay_subscription_id: staleCustomerCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64), razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(staleCustomerAccepted.status, 201, JSON.stringify(staleCustomerAccepted.data));
  const repairedWorkspaceCustomer = await db.query("SELECT razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [owner.data.organizationId]);
  const repairedAttemptCustomer = await db.query("SELECT razorpay_customer_id FROM core.subscription_payments WHERE organization_id=$1 AND razorpay_subscription_id=$2", [owner.data.organizationId, staleCustomerCheckout.data.subscriptionId]);
  assert.equal(repairedWorkspaceCustomer.rows[0].razorpay_customer_id, repairedCustomer.id, "same-email provider customer repairs stale workspace id");
  assert.equal(repairedAttemptCustomer.rows[0].razorpay_customer_id, repairedCustomer.id, "same-email provider customer repairs the attempt record id");
  assert.match(serverLogs, /"event":"razorpay_subscription_customer_repaired".*"result":"allowed_email_match".*"matchedEmailSources":\["workspace_billing","attempt"\]/);
  await resetTrialForCheckoutRetry();
  const fullRefundCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(fullRefundCheckout.status, 201); subscriptionCustomerIds.set(fullRefundCheckout.data.subscriptionId, fullRefundCheckout.data.customerId);
  paymentFixtures.set(testFullRefundPaymentId, { status: "refunded", amount: 706584 });
  const fullRefund = await request("/billing/verify", "POST", { razorpay_payment_id: testFullRefundPaymentId, razorpay_subscription_id: fullRefundCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64), razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(fullRefund.status, 401, "a refunded full subscription charge is not a mandate authorization");
  assert.match(serverLogs, /"reason":"full_charge_refunded"/);
  const mismatchCustomerCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(mismatchCustomerCheckout.status, 201);
  const differentEmailCustomer = { id: `cus_wrong_${randomUUID()}`, email: "different-customer@example.test" };
  razorpayCustomers.push(differentEmailCustomer); subscriptionCustomerIds.set(mismatchCustomerCheckout.data.subscriptionId, differentEmailCustomer.id);
  paymentFixtures.set(testCustomerMismatchPaymentId, { status: "refunded", amount: 500 });
  const customerMismatch = await request("/billing/verify", "POST", { razorpay_payment_id: testCustomerMismatchPaymentId, razorpay_subscription_id: mismatchCustomerCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64), razorpay_key_id: "rzp_test_local_only" }, token);
  assert.equal(customerMismatch.status, 401, "the remote subscription must belong to this workspace's stored Razorpay customer");
  assert.match(serverLogs, /"reason":"subscription_customer_mismatch"/);
  await resetTrialForCheckoutRetry();
  const cancelledCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(cancelledCheckout.status, 201); subscriptionCustomerIds.set(cancelledCheckout.data.subscriptionId, cancelledCheckout.data.customerId); subscriptionStatuses.set(cancelledCheckout.data.subscriptionId, "cancelled");
  paymentFixtures.set(testRefundedAuthorizationPaymentId, { status: "refunded", amount: 500 });
  const cancelledSubscription = await request("/billing/verify", "POST", { razorpay_payment_id: testRefundedAuthorizationPaymentId, razorpay_subscription_id: cancelledCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64) }, token);
  assert.equal(cancelledSubscription.status, 401, "a cancelled remote subscription is never accepted as a mandate authorization");
  assert.match(serverLogs, /"reason":"subscription_status_or_id_mismatch"/);
  await resetTrialForCheckoutRetry();
  const wrongCycleCheckout = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, token);
  assert.equal(wrongCycleCheckout.status, 201); subscriptionCustomerIds.set(wrongCycleCheckout.data.subscriptionId, wrongCycleCheckout.data.customerId);
  const wrongCyclePlanId = subscriptionPlanIds.get(wrongCycleCheckout.data.subscriptionId);
  createdPlans.set(wrongCyclePlanId, { ...createdPlans.get(wrongCyclePlanId), period: "monthly" });
  paymentFixtures.set(testRefundedAuthorizationPaymentId, { status: "refunded", amount: 500 });
  const wrongCycle = await request("/billing/verify", "POST", { razorpay_payment_id: testRefundedAuthorizationPaymentId, razorpay_subscription_id: wrongCycleCheckout.data.subscriptionId, razorpay_signature: "0".repeat(64) }, token);
  assert.equal(wrongCycle.status, 401, "a mandate refund cannot activate a subscription with the wrong recurring plan cycle");
  assert.match(serverLogs, /"reason":"plan_amount_or_cycle_mismatch"/);
  paymentFixtures.set(testMismatchedPaymentId, { status: "captured", subscription_id: testSubscriptionId, amount: 100 });
  const wrong = await request("/billing/verify", "POST", { razorpay_payment_id: testMismatchedPaymentId, razorpay_subscription_id: testSubscriptionId, razorpay_signature: "0".repeat(64) }, token);
  assert.equal(wrong.status, 401); assert.match(wrong.data.message, /not confirmed/i);
  const rawEvent = Buffer.from(JSON.stringify({ entity: "event", account_id: "acc_test_fixture", event: "payment.captured", contains: ["payment"], payload: { payment: { entity: { id: testPaymentId, entity: "payment", subscription_id: testSubscriptionId, amount: 706584, currency: "INR", status: "captured", captured: true } } }, created_at: Math.floor(Date.now()/1000) }));
  paymentFixtures.set(testPaymentId, { status: "captured", subscription_id: testSubscriptionId, amount: 706584 });
  const eventSignature = createHmac("sha256", webhookSecret).update(rawEvent).digest("hex");
  const keySecretWebhookSignature = createHmac("sha256", keySecret).update(rawEvent).digest("hex");
  const logLengthBeforeProbe = serverLogs.length;
  const cdnProbe = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "cf-ray": "test-probe" }, body: "{}" });
  assert.equal(cdnProbe.status, 200, "unknown CDN probe is acknowledged without webhook auth");
  assert.equal(serverLogs.length, logLengthBeforeProbe, "unknown webhook probes do not produce warning/log spam");
  const missingWebhookSignature = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json" }, body: rawEvent });
  assert.equal(missingWebhookSignature.status, 401);
  const wrongWebhookSecret = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": keySecretWebhookSignature }, body: rawEvent });
  assert.equal(wrongWebhookSecret.status, 401, "the API key secret must not substitute for the webhook signing secret");
  const webhookHeaders = { "Content-Type": "application/json", "X-Razorpay-Signature": eventSignature, "X-Razorpay-Event-Id": `event-${id}` };
  const webhook1 = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: webhookHeaders, body: rawEvent });
  const webhook2 = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: webhookHeaders, body: rawEvent });
  assert.equal(webhook1.status, 200); assert.equal(webhook2.status, 200); assert.equal((await webhook2.json()).duplicate, true);
  assert.match(serverLogs, /"event":"razorpay_webhook_validation".*"signatureValid":true.*"signatureHeaderPresent":true.*"headerNames":\[.*x-razorpay-signature.*\].*"contentType":"application\/json".*"subscriptionMatch":"found"/);
  assert.match(serverLogs, /"event":"razorpay_webhook_validation".*"signatureValid":false.*"signatureHeaderPresent":false.*"signatureLength":0.*"subscriptionMatch":"found"/);
  const reformattedEvent = Buffer.from(JSON.stringify(JSON.parse(rawEvent.toString("utf8")), null, 2));
  const rawBodyMismatch = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": eventSignature }, body: reformattedEvent });
  assert.equal(rawBodyMismatch.status, 401, "webhook HMAC must use exact raw request bytes, not reserialized JSON");
  for (let attempt=0; attempt<20 && !serverLogs.includes('"event":"razorpay_webhook_validation","eventType":"payment.captured","signatureValid":false'); attempt++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.match(serverLogs, /"event":"razorpay_webhook_validation".*"eventType":"payment\.captured".*"signatureValid":false.*"subscriptionMatch":"found"/);
  assert.equal((await request("/billing/status", "GET", undefined, token)).data.status, "active", "valid captured webhook keeps the subscription active");
  const change = await request("/billing/checkout", "POST", { plan: "growth", cycle: "annual" }, token);
  assert.equal(change.status, 201); assert.equal(change.data.scheduled, true);
  assert.equal(createdPlanBodies.at(-1)?.period, "yearly", "scheduled annual plan change creates a yearly Razorpay plan");
  assert.equal((await request("/billing", "GET", undefined, token)).data.subscription.pending_plan, "growth");
  const monthlyChange = await request("/billing/checkout", "POST", { plan: "growth", cycle: "monthly" }, token);
  assert.equal(monthlyChange.status, 201); assert.equal(monthlyChange.data.scheduled, true);
  assert.equal(createdPlanBodies.at(-1)?.period, "monthly", "scheduled monthly plan change creates a monthly Razorpay plan");
  const posForbidden = await request("/pos/products", "GET", undefined, token);
  assert.equal(posForbidden.status, 403);
  const createInvites = await Promise.all([1,2].map(n => request("/workspace/invites", "POST", { email: `staff${n}-${id}@example.test`, role: "cashier" }, token)));
  assert.ok(createInvites.every(item => item.status === 201), JSON.stringify(createInvites.map(item=>item.data)));
  const overLimit = await request("/workspace/invites", "POST", { email: `staff3-${id}@example.test`, role: "cashier" }, token);
  assert.equal(overLimit.status, 403);
  const invite = createInvites[0].data.inviteLink.split("invite=")[1];
  const staff = await request("/auth/accept-invite", "POST", { token: decodeURIComponent(invite), email: `staff1-${id}@example.test`, password: "staff-test-password-123" });
  assert.equal(staff.status, 201);
  assert.equal((await request("/billing", "GET", undefined, staff.data.token)).status, 403);
  const tampered = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": "0".repeat(64) }, body: rawEvent }); assert.equal(tampered.status, 401);
  const failedEvent = Buffer.from(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: `pay_failed_${randomUUID()}`, subscription_id: testSubscriptionId, amount: 706584, currency: "INR" } } } }));
  const failedSignature = createHmac("sha256", webhookSecret).update(failedEvent).digest("hex");
  const failedWebhook = await fetch(`${base}/billing/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": failedSignature, "x-razorpay-event-id": `failed-${id}` }, body: failedEvent });
  assert.equal(failedWebhook.status, 200); assert.equal((await request("/billing/status", "GET", undefined, token)).data.status, "past_due");
  await db.query("UPDATE core.subscriptions SET status='past_due',grace_until=now()+interval '1 day' WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal((await request("/parties", "POST", { kind: "customer", name: "Grace period write" }, token)).status, 201);
  await db.query("UPDATE core.subscriptions SET grace_until=now()-interval '1 minute' WHERE organization_id=$1", [owner.data.organizationId]);
  const readOnly = await request("/billing/status", "GET", undefined, token); assert.equal(readOnly.data.status, "read_only");
  const writesBlocked = await request("/parties", "POST", { kind: "customer", name: "Blocked write" }, token); assert.equal(writesBlocked.status, 403);
  assert.equal((await request("/billing", "GET", undefined, token)).status, 200);
  await db.query("UPDATE core.subscriptions SET status='active',period_end=now()+interval '1 day',grace_until=NULL WHERE organization_id=$1", [owner.data.organizationId]);
  const cancelled = await request("/billing/cancel", "POST", {}, token); assert.equal(cancelled.status, 201);
  assert.equal((await request("/parties", "POST", { kind: "customer", name: "Allowed before period end" }, token)).status, 201);
  await db.query("UPDATE core.subscriptions SET period_end=now()-interval '1 minute' WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal((await request("/billing/status", "GET", undefined, token)).data.status, "read_only");
  await db.query("UPDATE core.subscriptions SET status='active',period_end=now()-interval '1 minute' WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal((await request("/billing/status", "GET", undefined, token)).data.status, "read_only");

  const otherOwnerEmail = `other-${id}@example.test`;
  await db.query("UPDATE core.organizations SET phone_e164='+919999000002' WHERE id=$1", [other.data.organizationId]);
  for (let index = 0; index < 100; index++) razorpayCustomers.push({ id: `cus_filler_${id}_${index}`, email: `filler-${id}-${index}@example.test`, contact: `91999900${String(index).padStart(4, "0")}` });
  const contactOnlyDecoy = { id: `cus_contact_decoy_${randomUUID()}`, email: `different-${id}@example.test`, contact: "919999000002" };
  const preexisting = { id: `cus_existing_${randomUUID()}`, email: otherOwnerEmail, contact: "919999000003" };
  razorpayCustomers.push(contactOnlyDecoy);
  razorpayCustomers.push(preexisting);
  const recovered = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, other.data.token);
  assert.equal(recovered.status, 201, `${JSON.stringify(recovered.data)}\n${serverLogs}`);
  assert.equal(recovered.data.customerId, preexisting.id, "Customer already exists error recovers from the merchant customer list");
  assert.notEqual(recovered.data.customerId, contactOnlyDecoy.id, "contact-only match with a different email is not reused");
  assert.notEqual(recovered.data.customerId, checkout.data.customerId, "different workspace email does not reuse another workspace's customer");
  const otherStoredCustomer = await db.query("SELECT razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [other.data.organizationId]);
  assert.equal(otherStoredCustomer.rows[0].razorpay_customer_id, preexisting.id, "recovered id is saved only on the matching workspace subscription");

  const shared = await request("/auth/register", "POST", { organizationName: "Shared Email Subscription TEST", email: `shared-${id}@example.test`, password: "subscription-test-password-123", gstNotRegistered: true, countryCode: "IN", addressLine1: "Test only", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" });
  assert.equal(shared.status, 201);
  await db.query("UPDATE core.organizations SET billing_email=$2 WHERE id=$1", [shared.data.organizationId, createdCustomerEmails[0]]);
  const sharedCustomer = await request("/billing/checkout", "POST", { plan: "starter", cycle: "annual" }, shared.data.token);
  assert.equal(sharedCustomer.status, 201, JSON.stringify(sharedCustomer.data));
  assert.equal(sharedCustomer.data.customerId, checkout.data.customerId, "same billing email intentionally shares provider customer identity across workspaces");
  const sharedStoredCustomer = await db.query("SELECT razorpay_customer_id FROM core.subscriptions WHERE organization_id=$1", [shared.data.organizationId]);
  assert.equal(sharedStoredCustomer.rows[0].razorpay_customer_id, checkout.data.customerId, "shared-email match is stored only in the second workspace's subscription row");
  await db.end();
  process.stdout.write("Subscription flow passed: checkout customer idempotency/isolation, attempt-scoped customer repair by billing email, ₹5 authorized/refunded mandate fallback, full-refund/customer/plan/status rejection, server-stored subscription HMAC, webhook probe/raw-byte diagnostics/idempotency, GST paise, owner-only billing, limits, and trial expiry.\n");
} finally {
  server.kill("SIGTERM"); await new Promise(resolve => server.once("exit", resolve)); await new Promise(resolve => gateway.close(resolve));
}
