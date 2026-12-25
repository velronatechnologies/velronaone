import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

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

const id = randomUUID().slice(0, 8).toUpperCase();
const owner = await request('/auth/register', 'POST', {
  organizationName: `GST phase ${id}`, email: `gst-${id}@example.test`, password: 'test-password-123456',
  gstNotRegistered: true, countryCode: 'IN', addressLine1: '1 Test Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001',
});
assert.equal(owner.status, 201, JSON.stringify(owner.data));
const token = owner.data.token;
const product = await request('/inventory/products', 'POST', {
  sku: `GST-${id}`, name: 'GST Sample Product', hsnCode: '847130', gstRateBps: 1800,
  unit: 'pcs', salePriceMinor: 10001, costPriceMinor: 6000, openingStock: 10,
}, token);
assert.equal(product.status, 201, JSON.stringify(product.data));

async function makeCustomer(name, state) {
  const result = await request('/parties', 'POST', { kind: 'customer', name, countryCode: 'IN', state }, token);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function makeInvoice(customer, suffix) {
  const result = await request('/finance/invoices', 'POST', {
    customerId: customer.id, number: `GST-${id}-${suffix}`, currency: 'INR', dueAt: '2027-01-31',
    lines: [{ description: product.data.name, productId: product.data.id, quantity: 1, unitPriceMinor: 10001 }],
  }, token);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}

const intraCustomer = await makeCustomer('Intra State Customer', 'Tamil Nadu');
const intra = await makeInvoice(intraCustomer, 'INTRA');
assert.equal(intra.supplyType, 'intra_state');
assert.equal(intra.taxableMinor, 10001);
assert.equal(intra.cgstMinor, 900);
assert.equal(intra.sgstMinor, 900);
assert.equal(intra.igstMinor, 0);
assert.equal(intra.roundOffMinor, -1);
assert.equal(intra.totalMinor, 11800);
assert.match(intra.totalWords, /rupees only$/);
const intraDetail = await request(`/finance/invoices/${intra.id}`, 'GET', undefined, token);
assert.equal(intraDetail.status, 200);
assert.equal(intraDetail.data.lines[0].hsn_code, '847130');
assert.equal(intraDetail.data.lines[0].gst_rate_bps, 1800);
assert.equal(intraDetail.data.lines[0].taxable_minor, '10001');
assert.equal(intraDetail.data.lines[0].cgst_minor, '900');
console.log('PASS GST 1: Intra-state invoice calculates HSN, 9% CGST + 9% SGST, taxable value, round-off and amount in words.');

const interCustomer = await makeCustomer('Inter State Customer', 'Karnataka');
const inter = await makeInvoice(interCustomer, 'INTER');
assert.equal(inter.supplyType, 'inter_state');
assert.equal(inter.cgstMinor, 0);
assert.equal(inter.sgstMinor, 0);
assert.equal(inter.igstMinor, 1800);
assert.equal(inter.totalMinor, 11800);
console.log('PASS GST 2: Inter-state invoice uses 18% IGST only with matching final rounding.');

const stockBefore = await request('/inventory/products', 'GET', undefined, token);
assert.equal(stockBefore.data.find((item) => item.id === product.data.id).stock_on_hand, 10);
assert.equal((await request(`/finance/invoices/${intra.id}/issue`, 'POST', {}, token)).status, 201);
assert.equal((await request('/inventory/products', 'GET', undefined, token)).data.find((item) => item.id === product.data.id).stock_on_hand, 9);
const share = await request(`/finance/invoices/${intra.id}/share-link`, 'POST', {}, token);
assert.equal(share.status, 201, JSON.stringify(share.data));
const publicPath = new URL(share.data.url).pathname.replace('/shared-invoice/', '/public/invoices/');
const publicInvoice = await request(publicPath);
assert.equal(publicInvoice.status, 200);
assert.equal(publicInvoice.data.number, `GST-${id}-INTRA`);
assert.equal(publicInvoice.data.lines[0].hsn_code, '847130');
assert.equal((await request('/public/invoices/not-a-valid-share-token')).status, 404);
console.log('PASS GST 3: Issued invoice gets a scoped 30-day public share link with invoice details for WhatsApp.');
assert.equal((await request(`/finance/invoices/${intra.id}/cancel`, 'POST', {}, token)).status, 201);
assert.equal((await request('/inventory/products', 'GET', undefined, token)).data.find((item) => item.id === product.data.id).stock_on_hand, 10);
console.log('PASS GST 4: Issue reduces stock once and void restores stock through the existing movement ledger.');
