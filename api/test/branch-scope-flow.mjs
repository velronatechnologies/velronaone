import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Uses public registration/invitation and runs only against API_URL's isolated QA DB.
const base=process.env.API_URL||'http://127.0.0.1:32231';
async function request(path,method='GET',body,token,branch){const response=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:`Bearer ${token}`}:{ }),...(branch?{'x-branch-id':branch}:{})},body:body?JSON.stringify(body):undefined});let data;try{data=await response.json()}catch{data={}}return{status:response.status,data};}
const code=randomUUID().slice(0,8).toUpperCase();
const registered=await request('/auth/register','POST',{organizationName:`Branch QA ${code}`,email:`branch-owner-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'1 QA Road',city:'Chennai',state:'Tamil Nadu',postalCode:'600001'});
assert.equal(registered.status,201,JSON.stringify(registered.data));const owner=registered.data.token;
const branches=(await request('/branches','GET',undefined,owner)).data;const main=branches.find(x=>x.is_default);assert.ok(main,JSON.stringify(branches));
const createdBranch=await request('/branches','POST',{name:'Branch B',code:`B${code}`,type:'shop',state:'Karnataka'},owner);assert.equal(createdBranch.status,201,JSON.stringify(createdBranch.data));const branchB=createdBranch.data;
const customer=await request('/parties','POST',{kind:'customer',name:`Buyer ${code}`,state:'Tamil Nadu'},owner);assert.equal(customer.status,201,JSON.stringify(customer.data));
const product=await request('/inventory/products','POST',{sku:`BR-${code}`,name:`Branch product ${code}`,unit:'pcs',salePriceMinor:10000,costPriceMinor:4000,openingStock:50,reorderLevel:2,gstRateBps:1800},owner);assert.equal(product.status,201,JSON.stringify(product.data));
const stockedB=await request(`/inventory/products/${product.data.id}/movements`,'POST',{direction:'in',quantity:40,reason:'Branch scope QA stock'},owner,branchB.id);assert.equal(stockedB.status,201,JSON.stringify(stockedB.data));
async function invoice(branch,number,price){const draft=await request('/finance/invoices','POST',{customerId:customer.data.id,number,currency:'INR',dueAt:'2027-12-31',lines:[{productId:product.data.id,description:product.data.name,quantity:1,unitPriceMinor:price,gstRateBps:1800}]},owner,branch);assert.equal(draft.status,201,JSON.stringify(draft.data));const issued=await request(`/finance/invoices/${draft.data.id}/issue`,'POST',undefined,owner,branch);assert.equal(issued.status,201,JSON.stringify(issued.data));return draft.data;}
const mainInvoice=await invoice(main.id,`MAIN-${code}`,10000), bInvoice=await invoice(branchB.id,`BRANCHB-${code}`,25000);
async function totals(branch){const r=await request(`/reports/sales-register?from=2020-01-01&to=2035-12-31`,'GET',undefined,owner,branch);assert.equal(r.status,200,JSON.stringify(r.data));return r.data.netTotals.reduce((sum,x)=>sum+Number(x.total_minor),0);}
assert.equal(await totals(main.id),mainInvoice.totalMinor,'Main branch sales register must exclude Branch B');
assert.equal(await totals(branchB.id),bInvoice.totalMinor,'Branch B sales register must be isolated');
assert.equal(await totals('all'),mainInvoice.totalMinor+bInvoice.totalMinor,'All-branch sales must reconcile to branch totals');
const dashboardAll=await request('/reports/owner-dashboard?from=2020-01-01&to=2035-12-31','GET',undefined,owner,'all');assert.equal(dashboardAll.status,200,JSON.stringify(dashboardAll.data));assert.equal(dashboardAll.data.sales.reduce((sum,x)=>sum+Number(x.total_minor),0),mainInvoice.totalMinor+bInvoice.totalMinor,'All-branch dashboard sales must reconcile');
for(const path of ['/finance/invoices','/reports/gst-summary?from=2020-01-01&to=2035-12-31','/reports/money?from=2020-01-01&to=2035-12-31','/finance/reports/core?from=2020-01-01&to=2035-12-31','/finance/reports/gst?from=2020-01-01&to=2035-12-31']){
  const mainRead=await request(path,'GET',undefined,owner,main.id);assert.equal(mainRead.status,200,`${path}: ${JSON.stringify(mainRead.data)}`);
  assert.equal(JSON.stringify(mainRead.data).includes(`BRANCHB-${code}`),false,`${path} leaked Branch B invoice number`);
  const bRead=await request(path,'GET',undefined,owner,branchB.id);assert.equal(bRead.status,200,`${path}: ${JSON.stringify(bRead.data)}`);
  const allRead=await request(path,'GET',undefined,owner,'all');assert.equal(allRead.status,200,`${path}: ${JSON.stringify(allRead.data)}`);
}
const invited=await request('/workspace/invites','POST',{email:`main-accountant-${code}@example.test`,role:'accountant'},owner);assert.equal(invited.status,201,JSON.stringify(invited.data));const inviteToken=new URL(invited.data.inviteLink).searchParams.get('invite');
const accepted=await request('/auth/accept-invite','POST',{token:inviteToken,email:`main-accountant-${code}@example.test`,password:'test-password-123456'});assert.equal(accepted.status,201,JSON.stringify(accepted.data));
const assigned=await request('/branches/access','PUT',{userId:accepted.data.userId,branches:[{branchId:main.id,canView:true,canOperate:true}]},owner);assert.equal(assigned.status,200,JSON.stringify(assigned.data));
for(const path of ['/finance/invoices','/reports/sales-register?from=2020-01-01&to=2035-12-31','/reports/gst-summary?from=2020-01-01&to=2035-12-31','/reports/money?from=2020-01-01&to=2035-12-31','/finance/reports/core?from=2020-01-01&to=2035-12-31','/finance/reports/gst?from=2020-01-01&to=2035-12-31']){
  const r=await request(path,'GET',undefined,accepted.data.token);assert.equal(r.status,200,`${path}: ${JSON.stringify(r.data)}`);assert.equal(JSON.stringify(r.data).includes(`BRANCHB-${code}`),false,`${path} leaked Branch B`);
  assert.equal((await request(path,'GET',undefined,accepted.data.token,branchB.id)).status,403,`${path} must reject an unassigned branch`);
  assert.equal((await request(path,'GET',undefined,accepted.data.token,'all')).status,403,`${path} must reject all-branch request for Accountant`);
}
assert.equal((await request('/reports/owner-dashboard?from=2020-01-01&to=2035-12-31','GET',undefined,accepted.data.token)).status,403,'Main-only Accountant must not receive consolidated owner dashboard');
assert.equal((await request('/reports/owner-dashboard?from=2020-01-01&to=2035-12-31','GET',undefined,accepted.data.token,branchB.id)).status,403,'Main-only Accountant must not request Branch B dashboard');
assert.equal((await request('/reports/owner-dashboard?from=2020-01-01&to=2035-12-31','GET',undefined,accepted.data.token,'all')).status,403,'Main-only Accountant must not request all-branch dashboard');
assert.ok([403,404].includes((await request(`/finance/invoices/${bInvoice.id}`,'GET',undefined,accepted.data.token)).status),'Cross-branch invoice ID must not be readable');
const second=await request('/auth/register','POST',{organizationName:`Branch QA other ${code}`,email:`branch-other-${code}@example.test`,password:'test-password-123456',gstNotRegistered:true,countryCode:'IN',addressLine1:'2 QA Road',city:'Pune',state:'Maharashtra',postalCode:'411001'});assert.equal(second.status,201);
assert.equal((await request(`/finance/invoices/${mainInvoice.id}`,'GET',undefined,second.data.token)).status,404,'Cross-workspace invoice ID must not be readable');
console.log(`PASS: branch scope for invoice lists and five report routes; owner dashboard is blocked for branch-restricted roles and all-branch totals reconcile; restricted Accountant requests for Branch B/all are blocked. TEST workspace ${code} remains in disposable DB only.`);
