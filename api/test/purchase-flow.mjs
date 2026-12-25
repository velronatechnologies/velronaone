import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.API_URL || 'http://127.0.0.1:3010';
async function request(path, method = 'GET', body, token) {
  const response = await fetch(base + path, { method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  return { status: response.status, data };
}
const code = randomUUID().slice(0,8).toUpperCase();
const owner = await request('/auth/register','POST',{organizationName:`Purchase test ${code}`,email:`purchase-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'1 Test Road',city:'Chennai',state:'Tamil Nadu',postalCode:'600001'});
assert.equal(owner.status,201,JSON.stringify(owner.data));
const token = owner.data.token;
const supplier = await request('/parties','POST',{kind:'vendor',name:'Sample supplier',gstin:'33ABCDE1234F1Z5',phoneE164:'+919876543210',addressLine1:'Supplier road',city:'Chennai',state:'Tamil Nadu',openingBalanceMinor:2500},token);
assert.equal(supplier.status,201,JSON.stringify(supplier.data));
const product = await request('/inventory/products','POST',{sku:`BUY-${code}`,name:'Purchase sample',category:'Test',hsnCode:'847130',gstRateBps:1800,unit:'pcs',salePriceMinor:25000,costPriceMinor:10000,openingStock:100},token);
assert.equal(product.status,201,JSON.stringify(product.data));
const beforePurchase = await request('/inventory/products','GET',undefined,token);
assert.equal(beforePurchase.data.find((p)=>p.id===product.data.id).stock_on_hand,100);
const purchase = await request('/purchases','POST',{supplierId:supplier.data.id,number:`PO-${code}`,purchaseDate:'2026-12-25',currency:'INR',discountMinor:0,lines:[{productId:product.data.id,quantity:5,unitPriceMinor:15000}]},token);
assert.equal(purchase.status,201,JSON.stringify(purchase.data));
assert.equal(purchase.data.supplyType,'intra_state');
assert.equal(purchase.data.cgstMinor,6750);
assert.equal(purchase.data.sgstMinor,6750);
assert.equal(purchase.data.totalMinor,88500);
const afterPurchase = await request('/inventory/products','GET',undefined,token);
const stock = afterPurchase.data.find((p)=>p.id===product.data.id);
assert.equal(stock.stock_on_hand,105);
assert.equal(Number(stock.cost_price_minor),10238);
const movements = await request('/inventory/movements','GET',undefined,token);
assert.ok(movements.data.some((m)=>m.reference_type==='purchase'&&m.reference_id===purchase.data.id&&m.quantity_delta===5&&m.stock_before===100&&m.stock_after===105));
console.log('PASS PURCHASE 1: Supplier purchase posts GST and increases shared stock with a linked purchase movement.');
const ledger = await request(`/suppliers/${supplier.data.id}/ledger`,'GET',undefined,token);
assert.equal(ledger.status,200);
assert.equal(Number(ledger.data.pending_minor),91000);
const payment = await request('/supplier-payments','POST',{supplierId:supplier.data.id,amountMinor:10000,paymentMode:'upi',reference:`UPI-${code}`,paidAt:'2026-12-25'},token);
assert.equal(payment.status,201,JSON.stringify(payment.data));
const updatedLedger = await request(`/suppliers/${supplier.data.id}/ledger`,'GET',undefined,token);
assert.equal(Number(updatedLedger.data.payments_minor),10000);
assert.equal(Number(updatedLedger.data.pending_minor),81000);
console.log('PASS PURCHASE 2: Supplier ledger combines opening balance, posted purchase, and UPI payment.');
const other = await request('/auth/register','POST',{organizationName:`Other workspace ${code}`,email:`other-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'1 Test Road',city:'Bengaluru',state:'Karnataka',postalCode:'560001'});
assert.equal(other.status,201,JSON.stringify(other.data));
assert.equal((await request('/purchases','GET',undefined,other.data.token)).data.some((item)=>item.id===purchase.data.id),false);
assert.equal((await request(`/suppliers/${supplier.data.id}/ledger`,'GET',undefined,other.data.token)).status,404);
console.log('PASS PURCHASE 3: A different workspace cannot see the supplier, purchase, or supplier balance.');
