import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.API_URL || 'http://127.0.0.1:3010';
async function request(path, method = 'GET', body, token) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  return { status: response.status, data };
}
const id = randomUUID();
const register = (suffix) => request('/auth/register', 'POST', {
  organizationName: `Shared ERP test ${suffix} ${id.slice(0, 8)}`,
  email: `${suffix}-${id}@example.test`,
  password: 'test-password-123456',
  gstNotRegistered: true,
  countryCode: 'IN',
  addressLine1: '1 Test Street',
  city: 'Chennai',
  state: 'Tamil Nadu',
  postalCode: '600001',
});
const first = await register('first');
assert.equal(first.status, 201, JSON.stringify(first.data));
const token = first.data.token;
const customer = await request('/parties', 'POST', { kind: 'customer', name: 'Shared ERP Test Customer' }, token);
assert.equal(customer.status, 201, JSON.stringify(customer.data));
const createdProduct = await request('/inventory/products', 'POST', {
  sku: `E2E-${id.slice(0, 8).toUpperCase()}`,
  name: 'Shared Test Product',
  category: 'Test goods',
  hsnCode: '480256',
  gstRateBps: 1800,
  unit: 'pcs',
  salePriceMinor: 12345,
  costPriceMinor: 8000,
  reorderLevel: 5,
  openingStock: 100,
}, token);
assert.equal(createdProduct.status, 201, JSON.stringify(createdProduct.data));
const productId = createdProduct.data.id;
let products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 100);
console.log('PASS 1: Inventory product is available in the shared Billing product list with stock 100.');
assert.equal((await request(`/inventory/products/${productId}`, 'PATCH', { category: 'Updated test goods', salePriceMinor: 12400 }, token)).status, 200);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.category, 'Updated test goods');
assert.equal(Number(products.data.find((product) => product.id === productId)?.sale_price_minor), 12400);
console.log('PASS extra: Editing a shared product updates the record used by Billing.');

const invoice = await request('/finance/invoices', 'POST', {
  customerId: customer.data.id,
  number: `E2E-${id.slice(0, 8)}`,
  currency: 'INR',
  dueAt: '2027-01-31',
  lines: [{ description: 'Shared Test Product', quantity: 10, unitPriceMinor: 12345, productId }],
}, token);
assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
const invoicePath = `/finance/invoices/${invoice.data.id}`;
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 100, 'draft must not change stock');
assert.equal((await request(`${invoicePath}/issue`, 'POST', {}, token)).status, 201);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 90);
let movements = await request('/inventory/movements', 'GET', undefined, token);
assert.ok(movements.data.some((movement) => movement.invoice_id === invoice.data.id && movement.reference_type === 'invoice' && movement.reference_id === invoice.data.id && movement.created_by && movement.movement_type === 'sale' && movement.quantity_delta === -10 && movement.stock_before === 100 && movement.stock_after === 90));
console.log('PASS 2: Issuing quantity 10 changes stock 100 → 90 and records an invoice-linked sale movement.');

const edited = await request(invoicePath, 'PATCH', {
  lines: [{ description: 'Shared Test Product', quantity: 15, unitPriceMinor: 12345, productId }],
}, token);
assert.equal(edited.status, 200, JSON.stringify(edited.data));
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 85);
movements = await request('/inventory/movements', 'GET', undefined, token);
assert.ok(movements.data.filter((movement) => movement.reference_type === 'invoice_edit' && movement.reference_id === invoice.data.id).length >= 2);
console.log('PASS 3: Editing quantity 10 → 15 reverses the old sale and applies the new quantity; stock is 85.');

const cancelled = await request(`${invoicePath}/cancel`, 'POST', {}, token);
assert.equal(cancelled.status, 201, JSON.stringify(cancelled.data));
assert.equal(cancelled.data.status, 'void');
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 100);
movements = await request('/inventory/movements', 'GET', undefined, token);
assert.equal(movements.data.filter((movement) => movement.movement_type === 'invoice_cancel_reversal' && movement.invoice_id === invoice.data.id).length, 1);
assert.equal((await request(`${invoicePath}/cancel`, 'POST', {}, token)).data.alreadyCancelled, true);
movements = await request('/inventory/movements', 'GET', undefined, token);
assert.equal(movements.data.filter((movement) => movement.movement_type === 'invoice_cancel_reversal' && movement.invoice_id === invoice.data.id).length, 1);
console.log('PASS 4: Cancelling returns stock to 100; repeating cancel does not duplicate the reversal.');

const tooMany = await request('/finance/invoices', 'POST', {
  customerId: customer.data.id,
  number: `E2E-OVER-${id.slice(0, 8)}`,
  currency: 'INR',
  dueAt: '2027-01-31',
  lines: [{ description: 'Shared Test Product', quantity: 101, unitPriceMinor: 12345, productId }],
}, token);
assert.equal(tooMany.status, 201, JSON.stringify(tooMany.data));
const blocked = await request(`/finance/invoices/${tooMany.data.id}/issue`, 'POST', {}, token);
assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
assert.match(blocked.data.message, /Not enough .*stock.*Available: 100; required: 101/i);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 100);
console.log('PASS 5: With negative stock disabled, quantity 101 is blocked with available and required quantities.');

const stockIn = await request(`/inventory/products/${productId}/movements`, 'POST', {
  direction: 'in', movementType: 'stock_in', quantity: 50, reason: 'E2E purchase receipt',
}, token);
assert.equal(stockIn.status, 201, JSON.stringify(stockIn.data));
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 150);
console.log('PASS 6: Inventory stock-in of 50 is reflected in the shared product balance (150).');

assert.equal((await request('/inventory/settings', 'PATCH', { allowNegativeStock: true }, token)).data.allow_negative_stock, true);
const allowed = await request('/finance/invoices', 'POST', {
  customerId: customer.data.id,
  number: `E2E-NEG-${id.slice(0, 8)}`,
  currency: 'INR',
  dueAt: '2027-01-31',
  lines: [{ description: 'Shared Test Product', quantity: 151, unitPriceMinor: 12345, productId }],
}, token);
assert.equal(allowed.status, 201, JSON.stringify(allowed.data));
assert.equal((await request(`/finance/invoices/${allowed.data.id}/issue`, 'POST', {}, token)).status, 201);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, -1);
assert.equal((await request(`/finance/invoices/${allowed.data.id}/cancel`, 'POST', {}, token)).status, 201);
assert.equal((await request('/inventory/settings', 'PATCH', { allowNegativeStock: false }, token)).data.allow_negative_stock, false);
products = await request('/inventory/products', 'GET', undefined, token);
assert.equal(products.data.find((product) => product.id === productId)?.stock_on_hand, 150);
console.log('PASS extra: Enabling negative stock permits issue and marks the product negative; cancellation restores the balance.');

const other = await register('other');
assert.equal(other.status, 201, JSON.stringify(other.data));
const otherProducts = await request('/inventory/products', 'GET', undefined, other.data.token);
assert.equal(otherProducts.status, 200);
assert.equal(otherProducts.data.some((product) => product.id === productId), false);
assert.equal((await request('/finance/invoices', 'GET', undefined, other.data.token)).data.some((item) => item.id === invoice.data.id), false);
assert.equal((await request(invoicePath, 'GET', undefined, other.data.token)).status, 404);
console.log('PASS 7: A second workspace cannot list or open the first workspace product or invoice.');

const samples = await request('/inventory/sample-data', 'POST', {}, other.data.token);
assert.equal(samples.status, 201, JSON.stringify(samples.data));
assert.equal(samples.data.count, 20);
assert.equal(samples.data.entities.customers, 5);
assert.equal(samples.data.entities.suppliers, 3);
assert.equal(samples.data.entities.invoices, 5);
assert.equal(samples.data.entities.purchases, 3);
assert.equal(samples.data.entities.expenses, 3);
const sampleProducts = await request('/inventory/products', 'GET', undefined, other.data.token);
assert.equal(sampleProducts.data.filter((product) => product.is_sample).length, 20);
const removedSamples = await request('/inventory/sample-data/remove', 'POST', {}, other.data.token);
assert.equal(removedSamples.status, 201, JSON.stringify(removedSamples.data));
assert.equal(removedSamples.data.removedProducts, 20);
const afterSampleRemoval = await request('/inventory/products', 'GET', undefined, other.data.token);
assert.equal(afterSampleRemoval.data.filter((product) => product.is_sample).length, 0);
assert.equal((await request('/finance/invoices', 'GET', undefined, other.data.token)).data.length, 0);
console.log('PASS extra: Trial demo data (products, ledgers and financial records) is visibly marked and removable.');
