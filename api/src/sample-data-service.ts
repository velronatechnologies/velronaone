import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { AuthedRequest } from "./auth";
import { transaction } from "./db";
import { calculateInvoiceForWorkspace, insertInvoiceLines } from "./finance";
import { calculateGstInvoice } from "./gst";
import { recordStockMovement } from "./stock";

const products = [
  ["PAPER-A4-500", "A4 Copy Paper · 500 sheets", "Office supplies", "ream", 46000, 32500, 4800, 10, 480256, 1800],
  ["INK-BLK-01", "Black Printer Ink", "Office supplies", "bottle", 129000, 88500, 1200, 5, 321590, 1800],
  ["BOX-MED-01", "Shipping Box · Medium", "Packaging", "pcs", 18500, 11200, 3600, 20, 481910, 1800],
  ["TAPE-48-01", "Packing Tape · 48 mm", "Packaging", "roll", 6500, 3900, 240, 24, 391910, 1800],
  ["LABEL-100", "Shipping Labels · 100 pack", "Packaging", "pack", 12500, 7600, 70, 8, 482110, 1800],
  ["FILE-A4-01", "A4 Document Folder", "Stationery", "pcs", 8500, 4800, 620, 20, 482030, 1800],
  ["PEN-BLU-10", "Blue Ball Pens · 10 pack", "Stationery", "pack", 9500, 5600, 180, 12, 960810, 1800],
  ["NOTE-A5-01", "A5 Ruled Notebook", "Stationery", "pcs", 5500, 3200, 430, 20, 482010, 1200],
  ["MARK-SET-04", "Whiteboard Marker Set", "Stationery", "set", 15500, 9200, 95, 10, 960820, 1800],
  ["STAP-24-01", "Stapler · 24/6", "Stationery", "pcs", 22500, 13600, 42, 8, 847290, 1800],
  ["CLIP-BOX-01", "Binder Clips · box", "Stationery", "box", 12000, 7100, 110, 12, 830590, 1800],
  ["TONER-101", "Laser Toner Cartridge", "Office supplies", "pcs", 289000, 207000, 7, 5, 844399, 1800],
  ["USB-32-01", "USB Drive · 32 GB", "Electronics", "pcs", 49900, 35600, 28, 8, 852351, 1800],
  ["MOUSE-WL-01", "Wireless Optical Mouse", "Electronics", "pcs", 79000, 54800, 16, 8, 847160, 1800],
  ["KEY-USB-01", "USB Keyboard", "Electronics", "pcs", 99000, 68500, 24, 8, 847160, 1800],
  ["CABLE-HDMI", "HDMI Cable · 2 m", "Electronics", "pcs", 35000, 22500, 65, 12, 854442, 1800],
  ["CLEAN-500", "Surface Cleaner · 500 ml", "Cleaning", "bottle", 11000, 6500, 85, 12, 340250, 1800],
  ["GLOVE-100", "Disposable Gloves · 100", "Safety", "box", 24500, 15900, 30, 8, 401519, 1200],
  ["BAG-REC-01", "Reusable Carry Bag", "Packaging", "pcs", 3000, 1600, 190, 24, 420292, 500],
  ["BAT-AA-04", "AA Alkaline Batteries · 4", "Electronics", "pack", 18000, 11200, 55, 12, 850610, 1800],
] as const;

const customers = [
  ["Meera Studio", "9000000101", 185000, "Coimbatore"],
  ["Kaveri Office Works", "9000000102", 0, "Salem"],
  ["Northstar Learning Centre", "9000000103", 72000, "Chennai"],
  ["Lotus Design House", "9000000104", 0, "Madurai"],
  ["Greenline Services", "9000000105", 45000, "Tiruppur"],
] as const;
const suppliers = [
  ["Aruna Office Supply", "9000000201", 65000],
  ["Southline Packaging", "9000000202", 0],
  ["Metro Tech Distributors", "9000000203", 42000],
] as const;
const labelId = (id: string) => id.replaceAll("-", "").slice(0, 8).toUpperCase();
const safeStateCode = (gstin: string | null) => gstin?.slice(0, 2) || "33";

async function register(client: PoolClient, org: string, type: string, id: string) {
  await client.query("INSERT INTO core.sample_data_records(organization_id,entity_type,entity_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [org,type,id]);
}

function requireOwner(req: AuthedRequest) {
  if (!req.principal.platformAdmin && !["owner", "admin"].includes(req.principal.role))
    throw new ForbiddenException("Only workspace owners and admins can load or remove sample data.");
}

export async function loadPilotSampleData(req: AuthedRequest) {
  requireOwner(req);
  const orgId = req.principal.organizationId;
  return transaction(async (client) => {
    const workspace = await client.query<{ status: string; sample_data_loaded_at: Date | null; name: string; state: string | null; gstin: string | null }>(
      `SELECT l.status,o.sample_data_loaded_at,o.name,o.state,o.gstin FROM core.organizations o JOIN core.licenses l ON l.organization_id=o.id WHERE o.id=$1 FOR UPDATE OF o`, [orgId]);
    if (!workspace.rowCount) throw new NotFoundException("Workspace not found.");
    if (workspace.rows[0].status !== "trial") throw new ConflictException("Sample data is available only in trial workspaces.");
    if (workspace.rows[0].sample_data_loaded_at) return { loaded: false, count: 0, message: "Sample data is already loaded in this workspace." };
    const existing = await client.query(
      `SELECT EXISTS(SELECT 1 FROM inventory.products WHERE organization_id=$1) OR EXISTS(SELECT 1 FROM core.parties WHERE organization_id=$1) OR EXISTS(SELECT 1 FROM finance.invoices WHERE organization_id=$1) OR EXISTS(SELECT 1 FROM finance.purchases WHERE organization_id=$1) OR EXISTS(SELECT 1 FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL) AS has_business_data`, [orgId]);
    if (existing.rows[0].has_business_data) throw new ConflictException("Sample data is available only in a new or empty workspace. Existing workspace records were left untouched.");

    const org = workspace.rows[0];
    const branch = await client.query<{ id: string }>("SELECT id FROM core.branches WHERE organization_id=$1 AND is_default", [orgId]);
    const branchId = req.principal.branchId || branch.rows[0]?.id;
    if (!branchId) throw new ConflictException("The workspace needs an active branch before sample data can be loaded.");
    const createdProducts: { id: string; name: string; sku: string; category: string; unit: string; sale: number; cost: number; stock: number; reorder: number; hsn: string; gst: number }[] = [];
    for (const [sku,name,category,unit,sale,cost,stock,reorder,hsn,gst] of products) {
      const barcode = `VO-SAMPLE-${labelId(orgId)}-${sku}`;
      const row = await client.query<{ id: string }>(
        `INSERT INTO inventory.products(organization_id,sku,barcode,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,cost_price_minor,reorder_level,opening_stock,is_sample)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true) RETURNING id`, [orgId,sku,barcode,name,category,String(hsn),gst,unit,sale,cost,reorder,stock]);
      const id = row.rows[0].id;
      await recordStockMovement(client,{organizationId:orgId,branchId,productId:id,quantityDelta:stock,movementType:"opening",reason:"SAMPLE DATA: opening stock",userId:req.principal.userId,referenceType:"sample_data",referenceId:id});
      createdProducts.push({id,name,sku,category,unit,sale,cost,stock,reorder,hsn:String(hsn),gst});
    }

    const customerIds: string[] = [];
    for (let index=0; index<customers.length; index++) {
      const [name,phone,opening,city] = customers[index];
      const gstin = `${safeStateCode(org.gstin)}ABCDE1234F${index+1}Z5`;
      const row = await client.query<{id:string}>(
        `INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,gstin,address_line1,city,state,country_code,opening_balance_minor,credit_days,credit_limit_minor)
         VALUES($1,'customer',$2,$3,$4,$5,$6,$7,$8,'IN',$9,15,5000000) RETURNING id`,
        [orgId,name,`demo.customer${index+1}@sample.velrona.test`,`+91${phone}`,gstin,`${index+12} Market Road`,city,org.state||"Tamil Nadu",opening]);
      customerIds.push(row.rows[0].id); await register(client,orgId,"party",row.rows[0].id);
    }
    const supplierIds: string[] = [];
    for (let index=0; index<suppliers.length; index++) {
      const [name,phone,opening] = suppliers[index];
      const gstin = `${safeStateCode(org.gstin)}ABCDE1234F${index+6}Z5`;
      const row = await client.query<{id:string}>(
        `INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,gstin,address_line1,city,state,country_code,opening_balance_minor,notes)
         VALUES($1,'vendor',$2,$3,$4,$5,$6,'Coimbatore',$7,'IN',$8,'Sample supplier record') RETURNING id`,
        [orgId,name,`demo.supplier${index+1}@sample.velrona.test`,`+91${phone}`,gstin,`${index+20} Industrial Estate`,org.state||"Tamil Nadu",opening]);
      supplierIds.push(row.rows[0].id); await register(client,orgId,"party",row.rows[0].id);
    }

    // Recent purchases use the same GST calculator and stock movement ledger as the live module.
    for (let index=0; index<3; index++) {
      const supplierId = supplierIds[index]; const product = createdProducts[index*2]; const quantity = 18 + index*3;
      const purchaseDate = new Date(Date.now() - index * 86400000).toISOString().slice(0,10);
      const dueDate = new Date(Date.now() + (30 - index) * 86400000).toISOString().slice(0,10);
      const context = await client.query<{supplier_gstin:string|null;supplier_state:string|null;company_gstin:string|null;company_state:string|null}>(
        `SELECT p.gstin supplier_gstin,p.state supplier_state,o.gstin company_gstin,o.state company_state FROM core.parties p JOIN core.organizations o ON o.id=p.organization_id WHERE p.organization_id=$1 AND p.id=$2`,[orgId,supplierId]);
      const ctx = context.rows[0];
      const totals = calculateGstInvoice({lines:[{description:product.name,quantity,unitPriceMinor:product.cost,productId:product.id,hsnCode:product.hsn,gstRateBps:product.gst}],discountMinor:0,companyGstin:ctx.company_gstin,companyState:ctx.company_state,customerGstin:ctx.supplier_gstin,customerState:ctx.supplier_state,currency:"INR"});
      const purchase = await client.query<{id:string}>(
        `INSERT INTO finance.purchases(organization_id,supplier_id,number,supplier_invoice_number,status,currency,purchase_date,due_date,subtotal_minor,discount_minor,taxable_minor,cgst_minor,sgst_minor,igst_minor,round_off_minor,total_minor,supply_type,created_by,branch_id,confirmed_at)
         VALUES($1,$2,$3,$4,'confirmed','INR',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now()) RETURNING id`,
        [orgId,supplierId,`DEMO-PUR-${labelId(orgId)}-${index+1}`,`DEMO-SUP-${index+1}`,purchaseDate,dueDate,totals.subtotalMinor,totals.discountMinor,totals.taxableMinor,totals.cgstMinor,totals.sgstMinor,totals.igstMinor,totals.roundOffMinor,totals.totalMinor,totals.supplyType,req.principal.userId,branchId]);
      const purchaseId = purchase.rows[0].id;
      const line = totals.lines[0];
      await client.query(
        `INSERT INTO finance.purchase_lines(organization_id,purchase_id,product_id,description,hsn_code,quantity,unit_price_minor,discount_minor,gst_rate_bps,taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [orgId,purchaseId,product.id,product.name,product.hsn,quantity,product.cost,0,product.gst,line.taxableMinor,line.cgstMinor,line.sgstMinor,line.igstMinor,line.lineTotalMinor]);
      await recordStockMovement(client,{organizationId:orgId,branchId,productId:product.id,quantityDelta:quantity,movementType:"purchase",reason:`SAMPLE DATA: purchase ${purchaseId}`,userId:req.principal.userId,referenceType:"purchase",referenceId:purchaseId});
      const before = product.cost; const after = Math.round((before * product.stock + product.cost * quantity) / (product.stock + quantity));
      await client.query("UPDATE inventory.products SET cost_price_minor=$3 WHERE organization_id=$1 AND id=$2",[orgId,product.id,after]);
      await client.query("INSERT INTO inventory.product_cost_history(organization_id,product_id,purchase_id,previous_cost_minor,new_cost_minor,quantity_delta,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,'sample_purchase',$7)",[orgId,product.id,purchaseId,before,after,quantity,req.principal.userId]);
      await register(client,orgId,"purchase",purchaseId);
    }

    for (let index=0; index<5; index++) {
      const customerId = customerIds[index]; const product = createdProducts[3+index]; const quantity = index===3 ? 2 : 1;
      const dueDate = new Date(Date.now() + (7 + index) * 86400000).toISOString().slice(0,10);
      const totals = await calculateInvoiceForWorkspace(client,orgId,customerId,[{description:product.name,quantity,unitPriceMinor:product.sale,productId:product.id,hsnCode:product.hsn,gstRateBps:product.gst}],0,"INR");
      const invoice = await client.query<{id:string}>(
        `INSERT INTO finance.invoices(organization_id,customer_id,number,status,currency,issued_at,due_at,total_minor,paid_minor,discount_minor,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,place_of_supply_state,supply_type,round_off_minor,total_words,branch_id)
         VALUES($1,$2,$3,'issued','INR',now()-($4::text||' days')::interval,$5::date,$6,0,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
        [orgId,customerId,`DEMO-INV-${labelId(orgId)}-${index+1}`,index*3,dueDate,totals.totalMinor,totals.discountMinor,totals.taxableMinor,totals.cgstRateBps,totals.cgstMinor,totals.sgstRateBps,totals.sgstMinor,totals.igstRateBps,totals.igstMinor,totals.placeOfSupplyState,totals.supplyType,totals.roundOffMinor,totals.totalWords,branchId]);
      const invoiceId = invoice.rows[0].id;
      await insertInvoiceLines(client,orgId,invoiceId,totals.lines);
      await recordStockMovement(client,{organizationId:orgId,branchId,productId:product.id,quantityDelta:-quantity,movementType:"sale",reason:`SAMPLE DATA: invoice ${invoiceId}`,userId:req.principal.userId,referenceType:"invoice",referenceId:invoiceId});
      if (index < 3) {
        const paid = Math.floor(totals.totalMinor/3);
        const payment = await client.query<{id:string}>("INSERT INTO finance.payments(organization_id,invoice_id,amount_minor,reference,payment_mode,received_at) VALUES($1,$2,$3,$4,$5,now()-($6::text||' days')::interval) RETURNING id",[orgId,invoiceId,paid,`DEMO-RECEIPT-${index+1}`,index===0?"cash":index===1?"upi":"bank_transfer",index*2]);
        await client.query("UPDATE finance.invoices SET paid_minor=$3 WHERE organization_id=$1 AND id=$2",[orgId,invoiceId,paid]);
        await register(client,orgId,"payment",payment.rows[0].id);
      }
      await register(client,orgId,"invoice",invoiceId);
    }

    const category = await client.query<{id:string}>("SELECT id FROM finance.expense_categories WHERE organization_id=$1 AND lower(name)='transport / fuel' AND is_active ORDER BY is_system DESC LIMIT 1",[orgId]);
    const account = await client.query<{id:string}>("SELECT id FROM finance.money_accounts WHERE organization_id=$1 AND branch_id=$2 AND account_type='cash' AND is_active ORDER BY is_default DESC LIMIT 1",[orgId,branchId]);
    if (category.rowCount && account.rowCount) {
      for (const [index,amount] of [385000,126000,89000].entries()) {
        const expenseDate = new Date(Date.now() - index * 4 * 86400000).toISOString().slice(0,10);
        const expense = await client.query<{id:string}>("INSERT INTO finance.expenses(organization_id,category_id,account_id,branch_id,expense_date,amount_minor,paid_to,payment_mode,bill_reference,notes,taxable_minor,created_by,updated_by) VALUES($1,$2,$3,$4,$5::date,$6,$7,'cash',$8,'SAMPLE DATA: demo operating expense', $6,$9,$9) RETURNING id",[orgId,category.rows[0].id,account.rows[0].id,branchId,expenseDate,amount,["Sample Courier Service","Demo Packaging Store","Demo Utility Provider"][index],`DEMO-EXP-${index+1}`,req.principal.userId]);
        await register(client,orgId,"expense",expense.rows[0].id);
      }
    }
    for (const product of createdProducts) await register(client,orgId,"product",product.id);
    await client.query("UPDATE core.organizations SET sample_data_loaded_at=now() WHERE id=$1",[orgId]);
    await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'sample_data_loaded','workspace',$3)",[orgId,req.principal.userId,JSON.stringify({products:products.length,customers:customers.length,suppliers:suppliers.length,invoices:5,purchases:3,expenses:category.rowCount&&account.rowCount?3:0})]);
    return { loaded:true,count:products.length,entities:{products:products.length,customers:customers.length,suppliers:suppliers.length,invoices:5,purchases:3,expenses:category.rowCount&&account.rowCount?3:0},message:"Sample data loaded through the stock and money ledgers. It is labelled SAMPLE and can be removed." };
  });
}

export async function removePilotSampleData(req: AuthedRequest) {
  requireOwner(req);
  const orgId = req.principal.organizationId;
  return transaction(async (client) => {
    const lock = await client.query("SELECT id FROM core.organizations WHERE id=$1 FOR UPDATE",[orgId]);
    if (!lock.rowCount) throw new NotFoundException("Workspace not found.");
    const records = await client.query<{entity_type:string;entity_id:string}>("SELECT entity_type,entity_id FROM core.sample_data_records WHERE organization_id=$1 FOR UPDATE",[orgId]);
    if (!records.rowCount) {
      const oldSamples = await client.query<{id:string}>("SELECT id FROM inventory.products WHERE organization_id=$1 AND is_sample=true",[orgId]);
      if (oldSamples.rowCount) return {removed:0,preserved:oldSamples.rowCount,message:"Legacy sample products are not in the current sample registry. They were preserved safely; ask support to clean them after checking references."};
      return {removed:0,preserved:0,message:"There is no removable sample data in this workspace."};
    }
    const byType = new Map<string,string[]>();
    for (const row of records.rows) byType.set(row.entity_type,[...(byType.get(row.entity_type)||[]),row.entity_id]);
    const inRegistry = (type:string) => byType.get(type)||[];
    const preserveInvoices = new Set<string>(); const preservePurchases = new Set<string>();
    for (const id of inRegistry("invoice")) {
      const referenced = await client.query(
        `SELECT EXISTS(SELECT 1 FROM finance.payments p WHERE p.organization_id=$1 AND p.invoice_id=$2 AND NOT EXISTS(SELECT 1 FROM core.sample_data_records r WHERE r.organization_id=$1 AND r.entity_type='payment' AND r.entity_id=p.id))
         OR EXISTS(SELECT 1 FROM finance.customer_payment_allocations a WHERE a.organization_id=$1 AND a.invoice_id=$2 AND NOT EXISTS(SELECT 1 FROM core.sample_data_records r WHERE r.organization_id=$1 AND r.entity_type='customer_receipt' AND r.entity_id=a.receipt_id))
         OR EXISTS(SELECT 1 FROM finance.credit_notes c WHERE c.organization_id=$1 AND c.invoice_id=$2)
         OR EXISTS(SELECT 1 FROM finance.invoices x WHERE x.organization_id=$1 AND x.sales_order_id=$2) AS keep`,[orgId,id]);
      if (referenced.rows[0].keep) preserveInvoices.add(id);
    }
    for (const id of inRegistry("purchase")) {
      const referenced = await client.query(
        `SELECT EXISTS(SELECT 1 FROM finance.supplier_payment_allocations a WHERE a.organization_id=$1 AND a.purchase_id=$2 AND NOT EXISTS(SELECT 1 FROM core.sample_data_records r WHERE r.organization_id=$1 AND r.entity_type='supplier_payment' AND r.entity_id=a.payment_id))
         OR EXISTS(SELECT 1 FROM finance.debit_notes d WHERE d.organization_id=$1 AND d.purchase_id=$2) AS keep`,[orgId,id]);
      if (referenced.rows[0].keep) preservePurchases.add(id);
    }
    const invoiceIds = inRegistry("invoice").filter(id=>!preserveInvoices.has(id));
    const purchaseIds = inRegistry("purchase").filter(id=>!preservePurchases.has(id));
    const paymentIds = inRegistry("payment");
    if (paymentIds.length) await client.query("DELETE FROM finance.payments WHERE organization_id=$1 AND id=ANY($2::uuid[])",[orgId,paymentIds]);
    if (invoiceIds.length) {
      await client.query("DELETE FROM inventory.stock_movements WHERE organization_id=$1 AND reference_type='invoice' AND reference_id=ANY($2::uuid[])",[orgId,invoiceIds]);
      await client.query("DELETE FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=ANY($2::uuid[])",[orgId,invoiceIds]);
      await client.query("DELETE FROM finance.invoices WHERE organization_id=$1 AND id=ANY($2::uuid[])",[orgId,invoiceIds]);
    }
    if (purchaseIds.length) {
      await client.query("DELETE FROM inventory.stock_movements WHERE organization_id=$1 AND reference_type='purchase' AND reference_id=ANY($2::uuid[])",[orgId,purchaseIds]);
      await client.query("DELETE FROM inventory.product_cost_history WHERE organization_id=$1 AND purchase_id=ANY($2::uuid[])",[orgId,purchaseIds]);
      await client.query("DELETE FROM finance.purchase_lines WHERE organization_id=$1 AND purchase_id=ANY($2::uuid[])",[orgId,purchaseIds]);
      await client.query("DELETE FROM finance.purchases WHERE organization_id=$1 AND id=ANY($2::uuid[])",[orgId,purchaseIds]);
    }
    if (inRegistry("expense").length) await client.query("DELETE FROM finance.expenses WHERE organization_id=$1 AND id=ANY($2::uuid[])",[orgId,inRegistry("expense")]);
    // Remove only sample stock movements. A product used by a real transaction
    // is retained and converted to an ordinary product instead of cascading.
    const productIds = inRegistry("product"); let removedProducts=0; let preservedProducts=0;
    for (const id of productIds) {
      const realUse = await client.query(
        `SELECT EXISTS(SELECT 1 FROM finance.invoice_lines l WHERE l.organization_id=$1 AND l.product_id=$2)
         OR EXISTS(SELECT 1 FROM finance.purchase_lines l WHERE l.organization_id=$1 AND l.product_id=$2)
         OR EXISTS(SELECT 1 FROM finance.quotation_lines l WHERE l.organization_id=$1 AND l.product_id=$2)
         OR EXISTS(SELECT 1 FROM finance.sales_order_lines l WHERE l.organization_id=$1 AND l.product_id=$2)
         OR EXISTS(SELECT 1 FROM inventory.stock_movements m WHERE m.organization_id=$1 AND m.product_id=$2 AND NOT (
           (m.reference_type='sample_data' AND m.reason LIKE 'SAMPLE DATA:%') OR
           (m.reference_type='purchase' AND m.reference_id=ANY($3::uuid[])) OR
           (m.reference_type='invoice' AND m.reference_id=ANY($4::uuid[])))) AS used`,[orgId,id,inRegistry("purchase"),inRegistry("invoice")]);
      if (realUse.rows[0].used) {
        await client.query("UPDATE inventory.products SET is_sample=false WHERE organization_id=$1 AND id=$2",[orgId,id]); preservedProducts++; continue;
      }
      await client.query("DELETE FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2",[orgId,id]);
      await client.query("DELETE FROM inventory.product_cost_history WHERE organization_id=$1 AND product_id=$2",[orgId,id]);
      await client.query("DELETE FROM inventory.products WHERE organization_id=$1 AND id=$2",[orgId,id]); removedProducts++;
    }
    // Keep customer/vendor records that later real activity has referenced.
    let preservedParties=0;
    for (const id of inRegistry("party")) {
      const references = await client.query(
        `SELECT EXISTS(SELECT 1 FROM finance.invoices WHERE organization_id=$1 AND customer_id=$2)
         OR EXISTS(SELECT 1 FROM finance.customer_receipts WHERE organization_id=$1 AND customer_id=$2)
         OR EXISTS(SELECT 1 FROM finance.purchases WHERE organization_id=$1 AND supplier_id=$2)
         OR EXISTS(SELECT 1 FROM finance.supplier_payments WHERE organization_id=$1 AND supplier_id=$2)
         OR EXISTS(SELECT 1 FROM finance.quotations WHERE organization_id=$1 AND customer_id=$2)
         OR EXISTS(SELECT 1 FROM finance.sales_orders WHERE organization_id=$1 AND customer_id=$2) AS used`,[orgId,id]);
      if (references.rows[0].used) {
        await client.query("UPDATE core.parties SET opening_balance_minor=0 WHERE organization_id=$1 AND id=$2",[orgId,id]);
        preservedParties++; continue;
      }
      await client.query("DELETE FROM core.parties WHERE organization_id=$1 AND id=$2",[orgId,id]);
    }
    for (const id of productIds) {
      // No sample registry remains for a product converted to a real product by a later user action.
      await client.query("DELETE FROM core.sample_data_records WHERE organization_id=$1 AND entity_type='product' AND entity_id=$2",[orgId,id]);
    }
    const removed = records.rowCount;
    await client.query("DELETE FROM core.sample_data_records WHERE organization_id=$1",[orgId]);
    await client.query("UPDATE core.organizations SET sample_data_loaded_at=NULL WHERE id=$1",[orgId]);
    await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'sample_data_removed','workspace',$3)",[orgId,req.principal.userId,JSON.stringify({removedRecords:removed,removedProducts,preservedProducts,preservedParties,preservedInvoices:preserveInvoices.size,preservedPurchases:preservePurchases.size})]);
    return {removed,preserved:preservedProducts+preservedParties+preserveInvoices.size+preservePurchases.size,removedProducts,preservedProducts,preservedParties,preservedInvoices:preserveInvoices.size,preservedPurchases:preservePurchases.size,message:preservedProducts||preservedParties||preserveInvoices.size||preservePurchases.size?"Unused sample records were removed. Records linked to real activity were preserved and the sample products were converted to ordinary products.":"Sample data was removed and the workspace is clean."};
  });
}
