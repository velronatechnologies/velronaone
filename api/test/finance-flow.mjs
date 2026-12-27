import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const base = process.env.API_URL || 'http://127.0.0.1:3010';
async function request(path, method = 'GET', body, token) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  return { status: response.status, data };
}

const id = randomUUID();
const owner = await request('/auth/register', 'POST', { organizationName: 'Finance test A', email: `a-${id}@example.test`, password: 'test-password-123456', gstNotRegistered: true, countryCode: 'IN', addressLine1: '1 Test Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001' });
assert.equal(owner.status, 201, JSON.stringify(owner.data));
const other = await request('/auth/register', 'POST', { organizationName: 'Finance test B', email: `b-${id}@example.test`, password: 'test-password-123456', gstNotRegistered: true, countryCode: 'IN', addressLine1: '1 Test Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001' });
assert.equal(other.status, 201, JSON.stringify(other.data));
const token = owner.data.token;
assert.equal((await request('/finance/accounts')).status, 401);
const customer = await request('/parties', 'POST', { kind: 'customer', name: 'Acme' }, token);
assert.equal(customer.status, 201, JSON.stringify(customer.data));
const account = await request('/finance/accounts', 'POST', { code: '4000', name: 'Sales', type: 'income' }, token);
assert.equal(account.status, 201, JSON.stringify(account.data));
const draft = await request('/finance/invoices', 'POST', {
  customerId: customer.data.id, number: 'INV-001', currency: 'USD', dueAt: '2027-01-31',
  lines: [{ description: 'Service', quantity: 2, unitPriceMinor: 1250 }],
}, token);
assert.equal(draft.status, 201, JSON.stringify(draft.data));
assert.equal(draft.data.totalMinor, 2500);
const path = `/finance/invoices/${draft.data.id}`;
assert.equal((await request(path, 'GET', undefined, other.data.token)).status, 404);
assert.equal((await request(`${path}/payments`, 'POST', { amountMinor: 100, reference: 'early' }, token)).status, 409);
assert.equal((await request(`${path}/issue`, 'POST', undefined, token)).status, 201);
const partial = await request(`${path}/payments`, 'POST', { amountMinor: 1000, reference: 'bank-1' }, token);
assert.equal(partial.status, 201, JSON.stringify(partial.data));
assert.equal(partial.data.invoice.status, 'issued');
assert.equal((await request(`${path}/payments`, 'POST', { amountMinor: 2000, reference: 'too-much' }, token)).status, 409);
const final = await request(`${path}/payments`, 'POST', { amountMinor: 1500, reference: 'bank-2' }, token);
assert.equal(final.status, 201, JSON.stringify(final.data));
assert.equal(final.data.invoice.status, 'paid');
const detail = await request(path, 'GET', undefined, token);
assert.equal(detail.status, 200);
assert.equal(detail.data.paid_minor, '2500');
assert.equal(detail.data.lines.length, 1);
assert.equal(detail.data.payments.length, 2);
const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
await database.connect();
try {
  await database.query("UPDATE core.licenses SET expires_at=now() - interval '1 day' WHERE organization_id=$1", [owner.data.organizationId]);
  await database.query("UPDATE core.subscriptions SET status='trialing',trial_ends_at=now() - interval '1 day' WHERE organization_id=$1", [owner.data.organizationId]);
  assert.equal((await request('/finance/accounts', 'GET', undefined, token)).status, 200);
  assert.equal((await request('/parties', 'POST', {kind:'customer',name:'Expired trial write'}, token)).status, 403);
} finally {
  await database.query("UPDATE core.licenses SET expires_at=now() + interval '30 days' WHERE organization_id=$1", [owner.data.organizationId]);
  await database.query("UPDATE core.subscriptions SET status='trialing',trial_ends_at=now() + interval '14 days' WHERE organization_id=$1", [owner.data.organizationId]);
  await database.end();
}
console.log('Finance flow passed: registration, tenant isolation, license validation, invoice, partial and final payments');
