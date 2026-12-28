import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl || !/(127\.0\.0\.1|localhost)/.test(databaseUrl)) throw new Error("Performance sanity test requires a disposable localhost TEST_DATABASE_URL or DATABASE_URL.");
const base = process.env.API_URL || "http://127.0.0.1:3010";
const code = randomUUID().slice(0, 8).toUpperCase();
const client = new Client({ connectionString: databaseUrl });
const request = async (path, method = "GET", body, token) => {
  const response = await fetch(`${base}${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000) });
  return { status: response.status, data: await response.json() };
};

await client.connect();
try {
  const registration = await request("/auth/register", "POST", { organizationName: `Performance TEST ${code}`, email: `perf-${code}@example.test`, password: "performance-test-password-123", gstNotRegistered: true, countryCode: "IN", addressLine1: "Test only", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" });
  assert.equal(registration.status, 201, JSON.stringify(registration.data));
  const owner = registration.data.token;
  const branchResponse = await request("/branches", "GET", undefined, owner);
  assert.equal(branchResponse.status, 200);
  const branch = branchResponse.data.find(item => item.is_default);
  const customer = await client.query("INSERT INTO core.parties(organization_id,kind,name) VALUES($1,'customer',$2) RETURNING id", [registration.data.organizationId, `Performance customer ${code}`]);
  const customerId = customer.rows[0].id;
  await client.query("UPDATE core.subscriptions SET plan='multi_branch',status='active' WHERE organization_id=$1", [registration.data.organizationId]);

  const seedStarted = performance.now();
  await client.query(`
    INSERT INTO inventory.products(organization_id,sku,name,category,unit,sale_price_minor,cost_price_minor,reorder_level,is_active)
    SELECT $1,'PERF-'||g, 'Performance product '||g,CASE WHEN g%2=0 THEN 'Parts' ELSE 'Tools' END,'pcs',10000,6000,2,true
    FROM generate_series(1,5000) g`, [registration.data.organizationId]);
  await client.query(`
    INSERT INTO inventory.stock_movements(organization_id,branch_id,product_id,movement_type,quantity_delta,stock_before,stock_after,reason,reference_type,reference_id,created_by)
    SELECT p.organization_id,$2,p.id,'opening',20,0,20,'performance fixture','opening',p.id,$3
    FROM inventory.products p WHERE p.organization_id=$1 AND p.sku LIKE 'PERF-%'`, [registration.data.organizationId, branch.id, registration.data.userId]);
  await client.query(`
    INSERT INTO finance.invoices(organization_id,branch_id,customer_id,number,status,currency,issued_at,due_at,total_minor,paid_minor,taxable_minor,cgst_minor,sgst_minor,supply_type)
    SELECT $1,$2,$3,'PERF-'||g,'issued','INR',now()-((g%330)::text||' days')::interval,current_date+30,11800,0,10000,900,900,'intra_state'
    FROM generate_series(1,10000) g`, [registration.data.organizationId, branch.id, customerId]);
  await client.query(`
    WITH products AS (SELECT id,row_number() OVER(ORDER BY id)-1 AS n FROM inventory.products WHERE organization_id=$1 AND sku LIKE 'PERF-%'),
         invoices AS (SELECT id,row_number() OVER(ORDER BY id)-1 AS n FROM finance.invoices WHERE organization_id=$1 AND number LIKE 'PERF-%')
    INSERT INTO finance.invoice_lines(organization_id,invoice_id,product_id,description,quantity,unit_price_minor,gst_rate_bps,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,line_total_minor)
    SELECT $1,i.id,p.id,'Performance line',1,10000,1800,10000,900,900,900,900,11800
    FROM invoices i JOIN products p ON p.n=(i.n%5000)`, [registration.data.organizationId]);
  await client.query("ANALYZE inventory.products; ANALYZE inventory.stock_movements; ANALYZE finance.invoices; ANALYZE finance.invoice_lines;");
  const seedMs = Math.round(performance.now() - seedStarted);

  const fetchTimed = async path => {
    const started = performance.now();
    const result = await request(path, "GET", undefined, owner);
    const ms = Math.round(performance.now() - started);
    assert.equal(result.status, 200, `${path}: ${JSON.stringify(result.data).slice(0, 400)}`);
    return { ms, result: result.data };
  };
  const range = "from=2026-01-01&to=2027-01-01";
  const dashboard = await fetchTimed(`/reports/owner-dashboard?${range}`);
  const sales = await fetchTimed(`/reports/sales-register?${range}`);
  const stock = await fetchTimed("/reports/stock");
  assert.ok(Array.isArray(sales.result.rows) || Array.isArray(sales.result), "sales report returns report data");
  assert.equal(stock.result.products.length, 5000, "stock report includes 5,000 products");

  const concurrentStart = performance.now();
  const concurrent = await Promise.all(Array.from({ length: 50 }, () => request(`/reports/owner-dashboard?${range}`, "GET", undefined, owner)));
  const concurrentMs = Math.round(performance.now() - concurrentStart);
  assert.ok(concurrent.every(response => response.status === 200), "all 50 concurrent dashboard requests succeed");
  process.stdout.write(`PASS isolated load sanity: 5,000 products + 10,000 invoices seeded in ${seedMs}ms; first dashboard ${dashboard.ms}ms; sales report ${sales.ms}ms; stock report ${stock.ms}ms; 50 concurrent dashboards completed in ${concurrentMs}ms. TEST workspace ${code} exists only in the disposable test database.\n`);
} finally {
  await client.end();
}
