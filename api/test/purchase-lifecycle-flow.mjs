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

const code = randomUUID().slice(0, 8).toUpperCase();
const owner = await request('/auth/register', 'POST', {
  organizationName: `Purchase lifecycle ${code}`,
  email: `purchase-lifecycle-${code.toLowerCase()}@example.test`,
  password: 'test-password-123456',
  gstNotRegistered: true,
  countryCode: 'IN',
  addressLine1: '1 Test Road',
  city: 'Chennai',
  state: 'Tamil Nadu',
  postalCode: '600001',
});
assert.equal(owner.status, 201, JSON.stringify(owner.data));
const token = owner.data.token;
assert.equal((await request('/suppliers')).status, 401);
assert.equal((await request('/purchases')).status, 401);
console.log('PASS 1: Supplier and purchase API routes require authentication.');

const supplier = await request('/suppliers', 'POST', {
  name: `Lifecycle supplier ${code}`,
  contactPerson: 'Test Contact',
  phone: '+919876543210',
  email: `supplier-${code.toLowerCase()}@example.test`,
  state: 'Tamil Nadu',
}, token);
assert.equal(supplier.status, 201, JSON.stringify(supplier.data));
const product = await request('/inventory/products', 'POST', {
  sku: `LIFE-${code}`,
  name: `Lifecycle product ${code}`,
  category: 'Test goods',
  unit: 'pcs',
  hsnCode: '847130',
  gstRateBps: 1800,
  salePriceMinor: 25000,
  costPriceMinor: 5000,
  openingStock: 100,
}, token);
assert.equal(product.status, 201, JSON.stringify(product.data));
const productId = product.data.id;
const purchaseBody = {
  supplierId: supplier.data.id,
  number: `PUR-${code}`,
  supplierInvoiceNumber: `SUP-${code}`,
  purchaseDate: '2026-12-25',
  dueDate: '2027-01-24',
  currency: 'INR',
  lines: [{ productId, quantity: 50, unitPriceMinor: 10000, lineDiscountMinor: 0, gstRateBps: 1800 }],
};
const draft = await request('/purchases', 'POST', { ...purchaseBody, number: `DRAFT-${code}`, status: 'draft' }, token);
assert.equal(draft.status, 201, JSON.stringify(draft.data));
let products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 100, 'draft purchases must not change stock');
const draftMovements = await request('/inventory/movements', 'GET', undefined, token);
assert.equal(draftMovements.data.some((row) => row.reference_type === 'purchase' && row.reference_id === draft.data.id), false);
console.log('PASS 2: A saved draft purchase leaves stock unchanged.');

const purchase = await request('/purchases', 'POST', purchaseBody, token);
assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
assert.equal(purchase.data.status, 'confirmed');
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 150);
let movements = await request('/inventory/movements', 'GET', undefined, token);
assert.ok(movements.data.some((row) => row.reference_type === 'purchase' && row.reference_id === purchase.data.id && row.quantity_delta === 50));
console.log('PASS 3: Confirmed purchase adds 50 units with a movement linked to the purchase.');

const customer = await request('/parties', 'POST', { kind: 'customer', name: `Buyer ${code}`, state: 'Tamil Nadu' }, token);
assert.equal(customer.status, 201, JSON.stringify(customer.data));
const invoice = await request('/finance/invoices', 'POST', {
  customerId: customer.data.id,
  number: `SALE-${code}`,
  currency: 'INR',
  dueAt: '2027-01-24',
  lines: [{ description: `Lifecycle product ${code}`, quantity: 10, unitPriceMinor: 25000, productId }],
}, token);
assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
assert.equal((await request(`/finance/invoices/${invoice.data.id}/issue`, 'POST', {}, token)).status, 201);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 140);
console.log('PASS 4: Issuing a 10-unit invoice reduces the shared product stock to 140.');

const payment = await request('/supplier-payments', 'POST', {
  supplierId: supplier.data.id,
  purchaseId: purchase.data.id,
  amountMinor: 20000,
  paymentMode: 'upi',
  reference: `UPI-${code}`,
  paidAt: '2026-12-25',
}, token);
assert.equal(payment.status, 201, JSON.stringify(payment.data));
let purchaseList = await request('/purchases', 'GET', undefined, token);
let listedPurchase = purchaseList.data.find((row) => row.id === purchase.data.id);
assert.equal(listedPurchase.payment_status, 'partial');
const ledger = await request(`/suppliers/${supplier.data.id}/ledger`, 'GET', undefined, token);
assert.equal(ledger.status, 200, JSON.stringify(ledger.data));
assert.equal(Number(ledger.data.payments_minor), 20000);
assert.equal(Number(ledger.data.pending_minor), Number(purchase.data.totalMinor) - 20000);
console.log('PASS 5: Supplier payment is allocated and the purchase shows a partial payment status.');

const edited = await request(`/purchases/${purchase.data.id}`, 'PATCH', {
  ...purchaseBody,
  lines: [{ productId, quantity: 60, unitPriceMinor: 10000, lineDiscountMinor: 0, gstRateBps: 1800 }],
}, token);
assert.equal(edited.status, 200, JSON.stringify(edited.data));
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 150);
movements = await request('/inventory/movements', 'GET', undefined, token);
assert.ok(movements.data.some((row) => row.reference_type === 'purchase' && row.reference_id === purchase.data.id && row.movement_type === 'purchase_edit_adjustment' && row.quantity_delta === 10));
console.log('PASS 6: Editing quantity 50 → 60 adds exactly 10 units and records an adjustment.');

const cancelled = await request(`/purchases/${purchase.data.id}/cancel`, 'POST', {}, token);
assert.equal(cancelled.status, 201, JSON.stringify(cancelled.data));
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 90, 'purchase reversal leaves the 10-unit invoice sale intact');
movements = await request('/inventory/movements', 'GET', undefined, token);
assert.equal(movements.data.filter((row) => row.reference_type === 'purchase' && row.reference_id === purchase.data.id && row.movement_type === 'purchase_cancel_reversal').length, 1);
const cancelledAgain = await request(`/purchases/${purchase.data.id}/cancel`, 'POST', {}, token);
assert.equal(cancelledAgain.data.alreadyCancelled, true);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((row) => row.id === productId).stock_on_hand, 90);
console.log('PASS 7: Cancellation reverses once; repeating cancellation does not add another movement.');

const other = await request('/auth/register', 'POST', {
  organizationName: `Isolated workspace ${code}`,
  email: `isolated-${code.toLowerCase()}@example.test`,
  password: 'test-password-123456',
  gstNotRegistered: true,
  countryCode: 'IN',
  addressLine1: '1 Test Road',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560001',
});
assert.equal(other.status, 201, JSON.stringify(other.data));
assert.equal((await request('/suppliers', 'GET', undefined, other.data.token)).data.some((row) => row.id === supplier.data.id), false);
assert.equal((await request('/purchases', 'GET', undefined, other.data.token)).data.some((row) => row.id === purchase.data.id), false);
assert.equal((await request(`/suppliers/${supplier.data.id}`, 'GET', undefined, other.data.token)).status, 404);
assert.equal((await request(`/purchases/${purchase.data.id}`, 'GET', undefined, other.data.token)).status, 404);
console.log('PASS 8: A different workspace cannot view this supplier or purchase.');

