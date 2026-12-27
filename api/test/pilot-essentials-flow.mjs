import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { Client } from 'pg';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  throw new Error('Pilot essentials tests require an explicit disposable localhost DATABASE_URL.');
}
const emails = [];
const mailer = createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    if (request.method === 'POST' && request.url === '/emails') {
      emails.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"id":"test-mail-accepted"}');
    } else if (request.method === 'GET' && request.url === '/__health') {
      response.writeHead(200); response.end('ok');
    } else { response.writeHead(404); response.end(); }
  });
});
await new Promise((resolve) => mailer.listen(0, '127.0.0.1', resolve));
const mailPort = mailer.address().port;
const api = createServer();
await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
const apiPort = api.address().port;
await new Promise((resolve) => api.close(resolve));
const secret = randomBytes(48).toString('base64url');
const server = spawn('node', ['-r', 'ts-node/register/transpile-only', 'src/main.ts'], {
  cwd: new URL('..', import.meta.url),
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, DATABASE_URL: databaseUrl, JWT_SECRET: secret, HOST: '127.0.0.1', PORT: String(apiPort), NODE_ENV: 'test', EMAIL_PROVIDER_URL: `http://127.0.0.1:${mailPort}/emails`, EMAIL_PROVIDER_API_KEY: 'test-only-key', EMAIL_FROM: 'Velrona One Test <test@example.test>', PUBLIC_APP_URL: `http://127.0.0.1:${apiPort}` },
});
const base = `http://127.0.0.1:${apiPort}`;
async function waitForApi() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await fetch(`${base}/health`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Disposable test API did not become healthy.');
}
async function request(path, method = 'GET', body, token) {
  const response = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.json() };
}
try {
  await waitForApi();
  const id = randomUUID();
  const email = `pilot-${id}@example.test`;
  const registered = await request('/auth/register', 'POST', { organizationName: `Pilot essentials ${id.slice(0, 8)}`, email, password: 'test-password-123456', gstNotRegistered: true, countryCode: 'IN', addressLine1: '1 Test Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001' });
  assert.equal(registered.status, 201);
  assert.equal(registered.data.emailVerified, false);
  assert.equal(registered.data.emailVerificationEmailSent, true);
  assert.equal(emails.length, 1);
  const resent = await request('/auth/email-verification/resend', 'POST', {}, registered.data.token);
  assert.equal(resent.status, 201);
  assert.equal(resent.data.sent, true);
  assert.equal(emails.length, 2);
  const verificationToken = new URL(emails[1].text.match(/https?:\/\/\S+/)[0]).searchParams.get('verifyEmail');
  assert.ok(verificationToken);
  assert.equal((await request('/auth/email-verification/verify', 'POST', { token: verificationToken })).status, 201);
  assert.equal((await request('/auth/me', 'GET', undefined, registered.data.token)).data.emailVerified, true);

  const oldToken = registered.data.token;
  const resetRequest = await request('/auth/password-reset/request', 'POST', { email });
  assert.equal(resetRequest.status, 201);
  assert.equal(resetRequest.data.message.includes(email), false);
  const unknownReset = await request('/auth/password-reset/request', 'POST', { email: `missing-${id}@example.test` });
  assert.equal(unknownReset.data.message, resetRequest.data.message);
  assert.equal(emails.length, 3);
  const resetToken = new URL(emails[2].text.match(/https?:\/\/\S+/)[0]).searchParams.get('resetPassword');
  assert.ok(resetToken);
  assert.equal((await request('/auth/password-reset/complete', 'POST', { token: resetToken, password: 'updated-test-password-456' })).status, 201);
  assert.equal((await request('/auth/me', 'GET', undefined, oldToken)).status, 401);
  const loggedIn = await request('/auth/login', 'POST', { email, password: 'updated-test-password-456' });
  assert.equal(loggedIn.status, 201);
  assert.equal((await request('/auth/me', 'GET', undefined, loggedIn.data.token)).data.emailVerified, true);

  const licenseDb = new Client({ connectionString: databaseUrl });
  await licenseDb.connect();
  try {
    const initialTrial = await licenseDb.query(
      'SELECT expires_at,now() AS checked_at FROM core.licenses WHERE organization_id=$1',
      [registered.data.organizationId],
    );
    assert.equal(initialTrial.rowCount, 1);
    const initialDays = (new Date(initialTrial.rows[0].expires_at).getTime() - new Date(initialTrial.rows[0].checked_at).getTime()) / 86_400_000;
    assert.ok(Math.abs(initialDays - 14) < 0.01, `new signup trial should be 14 days, got ${initialDays}`);

    const priorTrial = await licenseDb.query(
      "UPDATE core.licenses SET expires_at=now()+interval '26 days' WHERE organization_id=$1 RETURNING expires_at",
      [registered.data.organizationId],
    );
    const preservedExpiry = new Date(priorTrial.rows[0].expires_at).getTime();
    const secondId = randomUUID();
    const secondSignup = await request('/auth/register', 'POST', { organizationName: `Pilot trial ${secondId.slice(0, 8)}`, email: `trial-${secondId}@example.test`, password: 'test-password-123456', gstNotRegistered: true, countryCode: 'IN', addressLine1: '2 Test Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001' });
    assert.equal(secondSignup.status, 201);
    const unchangedTrial = await licenseDb.query(
      'SELECT expires_at FROM core.licenses WHERE organization_id=$1',
      [registered.data.organizationId],
    );
    assert.equal(new Date(unchangedTrial.rows[0].expires_at).getTime(), preservedExpiry, 'registering a new workspace must not shorten or rewrite an existing trial end');
    const secondTrial = await licenseDb.query(
      'SELECT expires_at,now() AS checked_at FROM core.licenses WHERE organization_id=$1',
      [secondSignup.data.organizationId],
    );
    const secondDays = (new Date(secondTrial.rows[0].expires_at).getTime() - new Date(secondTrial.rows[0].checked_at).getTime()) / 86_400_000;
    assert.ok(Math.abs(secondDays - 14) < 0.01, `new signup trial should be 14 days, got ${secondDays}`);
  } finally {
    await licenseDb.end();
  }

  const ownerToken = loggedIn.data.token;
  const demo = await request('/public/demo-requests', 'POST', { name: 'Pilot Visitor', email: `visitor-${id}@example.test`, company: 'Pilot Visitor Company' });
  assert.equal(demo.status, 201);
  assert.equal(demo.data.received, true);
  const loaded = await request('/inventory/sample-data', 'POST', {}, ownerToken);
  assert.equal(loaded.status, 201, JSON.stringify(loaded.data));
  assert.equal(loaded.data.count, 20);
  assert.deepEqual(loaded.data.entities, { products: 20, customers: 5, suppliers: 3, invoices: 5, purchases: 3, expenses: 3 });
  const loadedDashboard = await request('/reports/owner-dashboard?from=2020-01-01&to=2035-12-31', 'GET', undefined, loggedIn.data.token);
  assert.equal(loadedDashboard.status, 200);
  assert.ok(Number(loadedDashboard.data.sales[0]?.total_minor) > 0);
  assert.ok(Number(loadedDashboard.data.purchases[0]?.total_minor) > 0);
  assert.ok(Number(loadedDashboard.data.receivable.total_minor) > 0);
  const inventory = await request('/inventory/products', 'GET', undefined, ownerToken);
  const sampleProduct = inventory.data.find((product) => product.sku === 'PAPER-A4-500');
  const customer = (await request('/parties', 'GET', undefined, ownerToken)).data.find((party) => party.kind === 'customer');
  assert.ok(sampleProduct?.is_sample);
  assert.ok(customer);
  const before = Number(sampleProduct.stock_on_hand);
  const invoice = await request('/finance/invoices', 'POST', { customerId: customer.id, number: `REAL-${id.slice(0, 8)}`, currency: 'INR', dueAt: '2027-01-31', lines: [{ description: sampleProduct.name, quantity: 2, unitPriceMinor: Number(sampleProduct.sale_price_minor), productId: sampleProduct.id }] }, ownerToken);
  assert.equal(invoice.status, 201);
  assert.equal((await request(`/finance/invoices/${invoice.data.id}/issue`, 'POST', {}, ownerToken)).status, 201);
  const afterIssue = (await request('/inventory/products', 'GET', undefined, ownerToken)).data.find((product) => product.id === sampleProduct.id);
  assert.equal(Number(afterIssue.stock_on_hand), before - 2);
  const removed = await request('/inventory/sample-data/remove', 'POST', {}, ownerToken);
  assert.equal(removed.status, 201);
  assert.equal(removed.data.removedProducts, 19);
  const afterRemoval = await request('/inventory/products', 'GET', undefined, ownerToken);
  assert.equal(afterRemoval.data.filter((product) => product.is_sample).length, 0);
  assert.equal(afterRemoval.data.some((product) => product.id === sampleProduct.id && product.is_active), true);
  const invoices = await request('/finance/invoices', 'GET', undefined, ownerToken);
  assert.deepEqual(invoices.data.map((row) => row.id), [invoice.data.id]);

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const seeded = await db.query(`SELECT
    (SELECT count(*) FROM inventory.products WHERE organization_id=$1) products,
    (SELECT count(*) FROM inventory.stock_movements WHERE organization_id=$1 AND movement_type='opening') opening_moves,
    (SELECT count(*) FROM finance.invoices WHERE organization_id=$1) invoices,
    (SELECT count(*) FROM finance.purchases WHERE organization_id=$1) purchases,
    (SELECT count(*) FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL) expenses`, [registered.data.organizationId]);
  assert.deepEqual(Object.values(seeded.rows[0]).map(Number), [1,1,1,0,0]);
  const counts = await db.query(`SELECT
    (SELECT count(*) FROM inventory.stock_movements WHERE organization_id=$1 AND movement_type='opening') opening_moves,
    (SELECT count(*) FROM inventory.stock_movements WHERE organization_id=$1 AND reference_type='invoice') invoice_moves,
    (SELECT count(*) FROM finance.purchases WHERE organization_id=$1) purchases,
    (SELECT count(*) FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL) expenses,
    (SELECT count(*) FROM core.sample_data_records WHERE organization_id=$1) sample_registry`, [registered.data.organizationId]);
  assert.equal(Number(counts.rows[0].opening_moves), 1);
  assert.equal(Number(counts.rows[0].invoice_moves), 1);
  assert.equal(Number(counts.rows[0].purchases), 0);
  assert.equal(Number(counts.rows[0].expenses), 0);
  assert.equal(Number(counts.rows[0].sample_registry), 0);
  await db.end();
  console.log('PASS pilot essentials: 14-day new trials, existing trial expiry preservation, email verify/reset, prior-session invalidation, sample load/ledger sale/removal; no token or secret output.');
} finally {
  server.kill('SIGTERM');
  await new Promise((resolve) => mailer.close(resolve));
}
