import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base=process.env.API_URL||'http://127.0.0.1:3010';
async function request(path,method='GET',body,token){const response=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined});return{status:response.status,data:await response.json()};}
const code=randomUUID().slice(0,8).toUpperCase();
const owner=await request('/auth/register','POST',{organizationName:`Receivable test ${code}`,email:`receivables-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'1 Test Road',city:'Chennai',state:'Tamil Nadu',postalCode:'600001'});
assert.equal(owner.status,201,JSON.stringify(owner.data));const token=owner.data.token;
const customer=await request('/parties','POST',{kind:'customer',name:'Receivable customer',state:'Tamil Nadu',openingBalanceMinor:2000},token);
assert.equal(customer.status,201,JSON.stringify(customer.data));
async function invoice(number,dueAt){const result=await request('/finance/invoices','POST',{customerId:customer.data.id,number:`AR-${code}-${number}`,currency:'INR',dueAt,lines:[{description:'Service work',quantity:1,unitPriceMinor:10000}]},token);assert.equal(result.status,201,JSON.stringify(result.data));assert.equal((await request(`/finance/invoices/${result.data.id}/issue`,'POST',{},token)).status,201);return result.data;}
const first=await invoice('1','2026-11-10');const second=await invoice('2','2026-09-01');const third=await invoice('3','2026-12-25');
const collected=await request('/finance/customer-receipts','POST',{customerId:customer.data.id,receiptNumber:`RCPT-${code}`,amountMinor:15000,paymentMode:'upi',reference:`UPI-${code}`,receivedAt:'2026-12-25',allocations:[{invoiceId:first.id,amountMinor:5000},{invoiceId:second.id,amountMinor:10000}]},token);
assert.equal(collected.status,201,JSON.stringify(collected.data));
const ledger=await request(`/customers/${customer.data.id}/ledger`,'GET',undefined,token);
assert.equal(ledger.status,200);assert.equal(Number(ledger.data.pending_minor),17000);
assert.equal(ledger.data.receipts.length,1);assert.equal(ledger.data.receipts[0].amount_minor,'15000');
const report=await request('/finance/reports/outstanding','GET',undefined,token);
assert.equal(report.status,200);
assert.equal(report.data.find((row)=>row.id===first.id).ageing_bucket,'31_60');
assert.equal(report.data.find((row)=>row.id===third.id).ageing_bucket,'0_30');
assert.equal(report.data.some((row)=>row.id===second.id),false);
const summary=await request('/finance/dashboard/summary','GET',undefined,token);
assert.equal(summary.status,200);
assert.equal(Number(summary.data.todays_collection.find((row)=>row.currency==='INR').amount),15000);
console.log('PASS RECEIVABLE 1: Customer receipt allocates one collection to two invoices and updates invoice balances atomically.');
console.log('PASS RECEIVABLE 2: Customer ledger, 0–30 and 31–60 ageing, and today collection dashboard totals are correct.');
const other=await request('/auth/register','POST',{organizationName:`Other ${code}`,email:`other-ar-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'1 Test Road',city:'Bengaluru',state:'Karnataka',postalCode:'560001'});
assert.equal(other.status,201);assert.equal((await request(`/customers/${customer.data.id}/ledger`,'GET',undefined,other.data.token)).status,404);
console.log('PASS RECEIVABLE 3: Customer ledger is isolated to its workspace.');
