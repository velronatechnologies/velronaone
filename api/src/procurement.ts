import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { PoolClient } from "pg";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { calculateGstInvoice, GstLineInput } from "./gst";
import { currentStock, recordStockMovement } from "./stock";
import { branchScope } from "./branch-scope";

type PurchaseLineInput = {
  productId?: string;
  quantity?: number;
  unitPriceMinor?: number;
  lineDiscountMinor?: number;
  gstRateBps?: number;
};
type PurchaseInput = {
  supplierId?: string;
  number?: string;
  supplierInvoiceNumber?: string;
  purchaseDate?: string;
  dueDate?: string;
  currency?: string;
  discountMinor?: number;
  status?: string;
  lines?: PurchaseLineInput[];
};
type StoredLine = {
  product_id: string;
  description: string;
  hsn_code: string | null;
  quantity: number;
  unit_price_minor: string;
  discount_minor: string;
  taxable_minor: string;
  gst_rate_bps: number;
};
type Product = {
  id: string;
  name: string;
  sku: string;
  hsn_code: string | null;
  gst_rate_bps: number;
  cost_price_minor: string;
  is_active: boolean;
};

const text = (value: unknown, max = 160): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const money = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const date = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const requireCosts = (req: AuthedRequest) => {
  if (!req.principal.canViewCost)
    throw new ForbiddenException("Purchase and supplier balance details require purchase-price permission.");
};
const activePurchase = (status: string) => status === "confirmed" || status === "posted";

function validateLines(lines: PurchaseLineInput[] | undefined) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100 || lines.some((line) =>
    !uuid(line.productId) || !Number.isSafeInteger(line.quantity) || (line.quantity || 0) < 1 || (line.quantity || 0) > 100000000 ||
    !money(line.unitPriceMinor) || (line.lineDiscountMinor !== undefined && !money(line.lineDiscountMinor)) ||
    (line.gstRateBps !== undefined && (!Number.isSafeInteger(line.gstRateBps) || line.gstRateBps < 0 || line.gstRateBps > 10000))))
    throw new BadRequestException("Each purchase line needs an active product, positive whole quantity, valid rate, discount and GST percentage.");
}

async function loadContext(client: PoolClient, organizationId: string, supplierId: string, lineInputs: PurchaseLineInput[]) {
  const context = await client.query<{
    supplier_name: string; supplier_gstin: string | null; supplier_state: string | null;
    organization_gstin: string | null; organization_state: string | null;
  }>(
    `SELECT s.name AS supplier_name,s.gstin AS supplier_gstin,s.state AS supplier_state,
            o.gstin AS organization_gstin,o.state AS organization_state
     FROM core.parties s JOIN core.organizations o ON o.id=s.organization_id
     WHERE s.organization_id=$1 AND s.id=$2 AND s.kind='vendor' FOR UPDATE OF s`,
    [organizationId, supplierId],
  );
  if (!context.rowCount) throw new NotFoundException("Supplier not found in this workspace.");
  const productIds = [...new Set(lineInputs.map((line) => line.productId!))].sort();
  const found = await client.query<Product>(
    `SELECT id,name,sku,hsn_code,gst_rate_bps,cost_price_minor,is_active
     FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
    [organizationId, productIds],
  );
  const products = new Map(found.rows.map((product) => [product.id, product]));
  if (products.size !== productIds.length || found.rows.some((product) => !product.is_active))
    throw new BadRequestException("Every purchase line must use an active product from this workspace.");
  return { context: context.rows[0], products, productIds };
}

function computeTotals(input: PurchaseInput, context: Awaited<ReturnType<typeof loadContext>>["context"], products: Map<string, Product>) {
  const gstLines: GstLineInput[] = input.lines!.map((line) => {
    const product = products.get(line.productId!)!;
    return {
      description: product.name,
      productId: product.id,
      quantity: line.quantity!,
      unitPriceMinor: line.unitPriceMinor!,
      lineDiscountMinor: line.lineDiscountMinor ?? 0,
      hsnCode: product.hsn_code,
      gstRateBps: line.gstRateBps ?? product.gst_rate_bps,
    };
  });
  try {
    return calculateGstInvoice({
      lines: gstLines,
      discountMinor: input.discountMinor ?? 0,
      currency: input.currency || "INR",
      companyGstin: context.supplier_gstin,
      companyState: context.supplier_state,
      customerGstin: context.organization_gstin,
      customerState: context.organization_state,
    });
  } catch (error) {
    throw new BadRequestException(error instanceof Error ? error.message : "Invalid purchase totals.");
  }
}

async function insertLines(client: PoolClient, organizationId: string, purchaseId: string, input: PurchaseInput, products: Map<string, Product>, totals: ReturnType<typeof calculateGstInvoice>) {
  for (let index = 0; index < input.lines!.length; index++) {
    const source = input.lines![index];
    const line = totals.lines[index];
    await client.query(
      `INSERT INTO finance.purchase_lines(organization_id,purchase_id,product_id,description,hsn_code,quantity,
        unit_price_minor,discount_minor,gst_rate_bps,taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [organizationId,purchaseId,source.productId,products.get(source.productId!)!.name,line.hsnCode,source.quantity,
        source.unitPriceMinor,source.lineDiscountMinor ?? 0,line.gstRateBps,line.taxableMinor,line.cgstMinor,
        line.sgstMinor,line.igstMinor,line.lineTotalMinor],
    );
  }
}

function qtyAndValue(lines: StoredLine[]) {
  const result = new Map<string, { quantity: number; valueMinor: number }>();
  for (const line of lines) {
    const current = result.get(line.product_id) || { quantity: 0, valueMinor: 0 };
    current.quantity += Number(line.quantity);
    current.valueMinor += Number(line.taxable_minor);
    result.set(line.product_id, current);
  }
  return result;
}

async function applyInventoryChange(client: PoolClient, options: {
  organizationId: string; branchId: string | null; purchaseId: string; purchaseNumber: string; oldLines: StoredLine[]; newLines: StoredLine[];
  userId: string; movementType: "purchase" | "purchase_edit_adjustment" | "purchase_cancel_reversal";
}) {
  const oldValues = qtyAndValue(options.oldLines);
  const newValues = qtyAndValue(options.newLines);
  const productIds = [...new Set([...oldValues.keys(), ...newValues.keys()])].sort();
  if (!productIds.length) return;
  const products = await client.query<{ id: string; cost_price_minor: string }>(
    "SELECT id,cost_price_minor FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",
    [options.organizationId, productIds],
  );
  if (products.rowCount !== productIds.length) throw new ConflictException("A purchase product is no longer available in this workspace.");
  const settings = await client.query<{ allow_negative_stock: boolean }>(
    "SELECT allow_negative_stock FROM core.organizations WHERE id=$1 FOR UPDATE", [options.organizationId],
  );
  const allowNegative = settings.rows[0]?.allow_negative_stock ?? false;
  const productCosts = new Map(products.rows.map((product) => [product.id, Number(product.cost_price_minor)]));

  for (const productId of productIds) {
    const old = oldValues.get(productId) || { quantity: 0, valueMinor: 0 };
    const next = newValues.get(productId) || { quantity: 0, valueMinor: 0 };
    const delta = next.quantity - old.quantity;
    const stockBefore = await currentStock(client, options.organizationId, productId, options.branchId);
    const stockAfter = stockBefore + delta;
    if (delta < 0 && !allowNegative && stockAfter < 0 && options.movementType !== "purchase_cancel_reversal")
      throw new ConflictException(`Cannot reduce this confirmed purchase: ${Math.abs(delta)} units would leave stock below zero. Available stock is ${stockBefore}.`);
    if (delta) {
      await recordStockMovement(client, {
        organizationId: options.organizationId,
        branchId: options.branchId,
        productId,
        quantityDelta: delta,
        movementType: options.movementType,
        reason: options.movementType === "purchase_cancel_reversal"
          ? `Purchase ${options.purchaseNumber} cancelled and reversed`
          : options.movementType === "purchase_edit_adjustment"
            ? `Purchase ${options.purchaseNumber} edited`
            : `Purchase ${options.purchaseNumber} confirmed`,
        userId: options.userId,
        referenceType: "purchase",
        referenceId: options.purchaseId,
      });
    }
    if (delta || next.valueMinor !== old.valueMinor) {
      const previousCost = productCosts.get(productId) || 0;
      const previousValue = stockBefore * previousCost;
      const afterValue = previousValue + next.valueMinor - old.valueMinor;
      const newCost = stockAfter > 0 ? Math.max(0, Math.round(afterValue / stockAfter)) : previousCost;
      if (!Number.isSafeInteger(newCost)) throw new ConflictException("The weighted purchase cost is outside the supported range.");
      await client.query("UPDATE inventory.products SET cost_price_minor=$3 WHERE organization_id=$1 AND id=$2", [options.organizationId,productId,newCost]);
      await client.query(
        `INSERT INTO inventory.product_cost_history(organization_id,product_id,purchase_id,previous_cost_minor,new_cost_minor,quantity_delta,reason,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [options.organizationId,productId,options.purchaseId,previousCost,newCost,delta,options.movementType,options.userId],
      );
    }
  }
}

async function storedLines(client: PoolClient, organizationId: string, purchaseId: string) {
  return (await client.query<StoredLine>(
    `SELECT product_id,description,hsn_code,quantity,unit_price_minor,discount_minor,taxable_minor,gst_rate_bps
     FROM finance.purchase_lines WHERE organization_id=$1 AND purchase_id=$2 ORDER BY id`, [organizationId,purchaseId],
  )).rows;
}

async function audit(client: PoolClient, organizationId: string, userId: string, action: string, entityId: string, details: unknown) {
  await client.query(
    "INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,'purchase',$4,$5)",
    [organizationId,userId,action,entityId,JSON.stringify(details)],
  );
}

@Controller()
@UseGuards(AuthGuard)
export class ProcurementController {
  @Get("suppliers")
  async suppliers(@Req() req: AuthedRequest, @Query("q") q?: string) {
    const search = q?.trim() || "";
    return (await query(
      `SELECT p.id,p.name,p.contact_person,p.email,p.phone_e164,p.gstin,p.address_line1,p.address_line2,
        p.city,p.state,p.postal_code,p.country_code,p.opening_balance_minor,p.notes,
        (CASE WHEN $3::uuid IS NULL OR $3::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN p.opening_balance_minor ELSE 0 END+COALESCE(purchases.total_minor,0)-COALESCE(returns.total_minor,0)-COALESCE(payments.paid_minor,0))::text AS pending_minor
       FROM core.parties p
       LEFT JOIN (SELECT supplier_id,SUM(total_minor) AS total_minor FROM finance.purchases
         WHERE organization_id=$1 AND status IN ('confirmed','posted') AND ($3::uuid IS NULL OR branch_id=$3) GROUP BY supplier_id) purchases ON purchases.supplier_id=p.id
       LEFT JOIN (SELECT supplier_id,SUM(amount_minor) AS paid_minor FROM finance.supplier_payments
         WHERE organization_id=$1 AND ($3::uuid IS NULL OR branch_id=$3) GROUP BY supplier_id) payments ON payments.supplier_id=p.id
       LEFT JOIN (SELECT supplier_id,SUM(total_minor) AS total_minor FROM finance.debit_notes
         WHERE organization_id=$1 AND status='issued' AND ($3::uuid IS NULL OR branch_id=$3) GROUP BY supplier_id) returns ON returns.supplier_id=p.id
       WHERE p.organization_id=$1 AND p.kind='vendor' AND ($2='' OR concat_ws(' ',p.name,p.contact_person,p.phone_e164,p.gstin,p.city) ILIKE '%'||$2||'%')
       ORDER BY lower(p.name)`, [req.principal.organizationId, search, req.principal.branchId],
    )).rows;
  }

  @Get("suppliers/:id")
  async supplier(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid supplier ID.");
    const supplier = (await query(
      `SELECT id,name,contact_person,email,phone_e164,gstin,address_line1,address_line2,city,state,postal_code,
        country_code,opening_balance_minor,notes FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='vendor'`,
      [req.principal.organizationId,id],
    )).rows[0];
    if (!supplier) throw new NotFoundException("Supplier not found.");
    return supplier;
  }

  @Post("suppliers")
  async createSupplier(@Req() req: AuthedRequest, @Body() body: {
    name?: string; contactPerson?: string; phone?: string; phoneE164?: string; email?: string; gstin?: string;
    address?: string; addressLine1?: string; addressLine2?: string; city?: string; state?: string;
    postalCode?: string; countryCode?: string; openingBalanceMinor?: number; notes?: string;
  }) {
    const phone = (body.phoneE164 ?? body.phone)?.trim() || null;
    const email = body.email?.trim().toLowerCase() || null;
    const gstin = body.gstin?.trim().toUpperCase() || null;
    if (!text(body.name,160) || (body.contactPerson && body.contactPerson.length > 160) ||
      (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) || (email && (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) ||
      (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) || (body.state && body.state.length > 100) ||
      (body.notes && body.notes.length > 2000) || (body.openingBalanceMinor !== undefined && !money(body.openingBalanceMinor)))
      throw new BadRequestException("Enter a supplier name and valid contact, GSTIN, address and opening balance.");
    const result = await query(
      `INSERT INTO core.parties(organization_id,kind,name,contact_person,email,phone_e164,gstin,address_line1,address_line2,city,state,postal_code,country_code,opening_balance_minor,notes)
       VALUES($1,'vendor',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id,name,contact_person,email,phone_e164,gstin,address_line1,address_line2,city,state,postal_code,country_code,opening_balance_minor,notes`,
      [req.principal.organizationId,body.name.trim(),body.contactPerson?.trim()||null,email,phone,gstin,
        (body.addressLine1??body.address)?.trim()||null,body.addressLine2?.trim()||null,body.city?.trim()||null,
        body.state?.trim()||null,body.postalCode?.trim()||null,(body.countryCode||"IN").toUpperCase(),body.openingBalanceMinor??0,body.notes?.trim()||null],
    );
    return result.rows[0];
  }

  @Patch("suppliers/:id")
  async updateSupplier(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: {
    name?: string; contactPerson?: string | null; phone?: string | null; email?: string | null; gstin?: string | null;
    addressLine1?: string | null; addressLine2?: string | null; city?: string | null; state?: string | null;
    postalCode?: string | null; countryCode?: string; openingBalanceMinor?: number; notes?: string | null;
  }) {
    if (!uuid(id) || (body.name !== undefined && !text(body.name,160)) || (body.openingBalanceMinor !== undefined && !money(body.openingBalanceMinor)))
      throw new BadRequestException("Enter valid supplier details.");
    const phone = body.phone?.trim() || null;
    const email = body.email?.trim().toLowerCase() || null;
    const gstin = body.gstin?.trim().toUpperCase() || null;
    if ((phone && !/^\+[1-9]\d{7,14}$/.test(phone)) || (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ||
      (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) || (body.notes && body.notes.length > 2000))
      throw new BadRequestException("Enter a valid phone number, email, GSTIN and notes.");
    const updated = await query(
      `UPDATE core.parties SET name=COALESCE($3,name),contact_person=CASE WHEN $4 THEN $5 ELSE contact_person END,
        phone_e164=CASE WHEN $6 THEN $7 ELSE phone_e164 END,email=CASE WHEN $8 THEN $9 ELSE email END,
        gstin=CASE WHEN $10 THEN $11 ELSE gstin END,address_line1=CASE WHEN $12 THEN $13 ELSE address_line1 END,
        address_line2=CASE WHEN $14 THEN $15 ELSE address_line2 END,city=CASE WHEN $16 THEN $17 ELSE city END,
        state=CASE WHEN $18 THEN $19 ELSE state END,postal_code=CASE WHEN $20 THEN $21 ELSE postal_code END,
        country_code=COALESCE($22,country_code),opening_balance_minor=COALESCE($23,opening_balance_minor),
        notes=CASE WHEN $24 THEN $25 ELSE notes END
       WHERE organization_id=$1 AND id=$2 AND kind='vendor'
       RETURNING id,name,contact_person,email,phone_e164,gstin,address_line1,address_line2,city,state,postal_code,country_code,opening_balance_minor,notes`,
      [req.principal.organizationId,id,body.name?.trim()||null,body.contactPerson!==undefined,body.contactPerson?.trim()||null,
        body.phone!==undefined,phone,body.email!==undefined,email,body.gstin!==undefined,gstin,
        body.addressLine1!==undefined,body.addressLine1?.trim()||null,body.addressLine2!==undefined,body.addressLine2?.trim()||null,
        body.city!==undefined,body.city?.trim()||null,body.state!==undefined,body.state?.trim()||null,
        body.postalCode!==undefined,body.postalCode?.trim()||null,body.countryCode?.toUpperCase()||null,
        body.openingBalanceMinor??null,body.notes!==undefined,body.notes?.trim()||null],
    );
    if (!updated.rowCount) throw new NotFoundException("Supplier not found in this workspace.");
    return updated.rows[0];
  }

  @Get("purchases")
  async purchases(@Req() req: AuthedRequest, @Query("supplierId") supplierId?: string, @Query("status") status?: string,
    @Query("paymentStatus") paymentStatus?: string, @Query("from") from?: string, @Query("to") to?: string) {
    if ((supplierId && !uuid(supplierId)) || (status && !["draft","confirmed","cancelled","posted","void"].includes(status)) ||
      (paymentStatus && !["paid","partial","unpaid"].includes(paymentStatus)) || (from && !date(from)) || (to && !date(to)))
      throw new BadRequestException("Choose valid purchase filters.");
    return (await query(
      `SELECT x.id,x.supplier_id,x.number,x.supplier_invoice_number,x.status,x.currency,x.purchase_date,x.due_date,x.total_minor,x.taxable_minor,
        x.cgst_minor,x.sgst_minor,x.igst_minor,p.name AS supplier_name,COALESCE(lines.line_count,0)::integer AS line_count,
        COALESCE(SUM(a.amount_minor),0)::text AS paid_minor,
        CASE WHEN COALESCE(SUM(a.amount_minor),0)>=x.total_minor THEN 'paid'
          WHEN COALESCE(SUM(a.amount_minor),0)>0 THEN 'partial' ELSE 'unpaid' END AS payment_status
       FROM finance.purchases x JOIN core.parties p ON p.organization_id=x.organization_id AND p.id=x.supplier_id
       LEFT JOIN (SELECT organization_id,purchase_id,COUNT(*) AS line_count FROM finance.purchase_lines GROUP BY organization_id,purchase_id) lines
         ON lines.organization_id=x.organization_id AND lines.purchase_id=x.id
       LEFT JOIN finance.supplier_payment_allocations a ON a.organization_id=x.organization_id AND a.purchase_id=x.id
       WHERE x.organization_id=$1 AND ($7::uuid IS NULL OR x.branch_id=$7) AND ($2::uuid IS NULL OR x.supplier_id=$2) AND ($3::text IS NULL OR x.status=$3)
        AND ($4::date IS NULL OR x.purchase_date >= $4::date) AND ($5::date IS NULL OR x.purchase_date <= $5::date)
       GROUP BY x.id,p.name,lines.line_count HAVING ($6::text IS NULL OR
         CASE WHEN COALESCE(SUM(a.amount_minor),0)>=x.total_minor THEN 'paid'
         WHEN COALESCE(SUM(a.amount_minor),0)>0 THEN 'partial' ELSE 'unpaid' END=$6)
       ORDER BY x.purchase_date DESC,x.created_at DESC`,
      [req.principal.organizationId,supplierId||null,status||null,from||null,to||null,paymentStatus||null,req.principal.branchId],
    )).rows;
  }

  @Get("purchases/:id")
  async purchase(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid purchase ID.");
    const org = req.principal.organizationId;
    const header = (await query(
      `SELECT x.*,p.name AS supplier_name,p.gstin AS supplier_gstin,p.state AS supplier_state,
        COALESCE(SUM(a.amount_minor),0)::text AS paid_minor,
        CASE WHEN COALESCE(SUM(a.amount_minor),0)>=x.total_minor THEN 'paid'
          WHEN COALESCE(SUM(a.amount_minor),0)>0 THEN 'partial' ELSE 'unpaid' END AS payment_status
       FROM finance.purchases x JOIN core.parties p ON p.organization_id=x.organization_id AND p.id=x.supplier_id
       LEFT JOIN finance.supplier_payment_allocations a ON a.organization_id=x.organization_id AND a.purchase_id=x.id
       WHERE x.organization_id=$1 AND x.id=$2 AND ($3::uuid IS NULL OR x.branch_id=$3) GROUP BY x.id,p.name,p.gstin,p.state`, [org,id,req.principal.branchId],
    )).rows[0];
    if (!header) throw new NotFoundException("Purchase not found.");
    const lines = (await query(
      `SELECT id,product_id,description,hsn_code,quantity,unit_price_minor,discount_minor,gst_rate_bps,
        taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor
       FROM finance.purchase_lines WHERE organization_id=$1 AND purchase_id=$2 ORDER BY id`, [org,id],
    )).rows;
    return { ...header, lines };
  }

  @Post("purchases")
  async createPurchase(@Req() req: AuthedRequest, @Body() body: PurchaseInput) {
    if (!uuid(body.supplierId) || !text(body.number,40) || !date(body.purchaseDate) || (body.dueDate !== undefined && !date(body.dueDate)) ||
      !/^[A-Z]{3}$/.test(body.currency || "INR") || (body.discountMinor !== undefined && !money(body.discountMinor)) ||
      (body.supplierInvoiceNumber !== undefined && body.supplierInvoiceNumber.length > 80) || ![undefined,"draft","confirmed"].includes(body.status))
      throw new BadRequestException("Enter a supplier, purchase number, valid dates, currency and purchase status.");
    validateLines(body.lines);
    const org = req.principal.organizationId;
    const status = body.status ?? "confirmed";
    try {
      return await transaction(async (client) => {
        const { context, products } = await loadContext(client,org,body.supplierId!,body.lines!);
        const totals = computeTotals(body,context,products);
        const created = await client.query<{ id: string }>(
          `INSERT INTO finance.purchases(organization_id,supplier_id,number,supplier_invoice_number,status,currency,purchase_date,due_date,
            subtotal_minor,discount_minor,taxable_minor,cgst_minor,sgst_minor,igst_minor,round_off_minor,total_minor,supply_type,branch_id,created_by,confirmed_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,CASE WHEN $5='confirmed' THEN now() END) RETURNING id`,
          [org,body.supplierId,body.number!.trim(),body.supplierInvoiceNumber?.trim()||null,status,body.currency||"INR",body.purchaseDate,
            body.dueDate||body.purchaseDate,totals.subtotalMinor,totals.discountMinor,totals.taxableMinor,totals.cgstMinor,totals.sgstMinor,
            totals.igstMinor,totals.roundOffMinor,totals.totalMinor,totals.supplyType,req.principal.branchId,req.principal.userId],
        );
        const purchaseId = created.rows[0].id;
        await insertLines(client,org,purchaseId,body,products,totals);
        if (status === "confirmed") await applyInventoryChange(client,{organizationId:org,branchId:req.principal.branchId,purchaseId,purchaseNumber:body.number!.trim(),oldLines:[],
          newLines:await storedLines(client,org,purchaseId),userId:req.principal.userId,movementType:"purchase"});
        await audit(client,org,req.principal.userId,"purchase_created",purchaseId,{status,number:body.number});
        return { id:purchaseId,number:body.number!.trim(),status,...totals };
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new ConflictException("Purchase number already exists in this workspace.");
      throw error;
    }
  }

  @Patch("purchases/:id")
  async updatePurchase(@Req() req: AuthedRequest,@Param("id") id: string,@Body() body: PurchaseInput) {
    if (!uuid(id) || (body.supplierId !== undefined && !uuid(body.supplierId)) || (body.number !== undefined && !text(body.number,40)) ||
      (body.purchaseDate !== undefined && !date(body.purchaseDate)) || (body.dueDate !== undefined && !date(body.dueDate)) ||
      (body.discountMinor !== undefined && !money(body.discountMinor)) || (body.lines !== undefined && !Array.isArray(body.lines)))
      throw new BadRequestException("Enter valid purchase details.");
    if (body.lines) validateLines(body.lines);
    const org = req.principal.organizationId;
    try {
      return await transaction(async (client) => {
        const current = await client.query<{ id:string;supplier_id:string;number:string;status:string;currency:string;purchase_date:string;due_date:string;supplier_invoice_number:string|null;discount_minor:string }>(
          "SELECT id,supplier_id,number,status,currency,purchase_date,due_date,supplier_invoice_number,discount_minor FROM finance.purchases WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",[org,id,req.principal.branchId]);
        if (!current.rowCount) throw new NotFoundException("Purchase not found.");
        const previous = current.rows[0];
        if (!["draft","confirmed","posted"].includes(previous.status)) throw new ConflictException("Cancelled purchases cannot be edited.");
        const oldLines = await storedLines(client,org,id);
        const input: PurchaseInput = { supplierId:body.supplierId||previous.supplier_id,number:body.number||previous.number,
          supplierInvoiceNumber:body.supplierInvoiceNumber??(previous.supplier_invoice_number||undefined),
          purchaseDate:body.purchaseDate||previous.purchase_date,dueDate:body.dueDate||previous.due_date,
          currency:body.currency||previous.currency,
          discountMinor:body.discountMinor??Math.max(0,Number(previous.discount_minor)-oldLines.reduce((sum,line)=>sum+Number(line.discount_minor||0),0)),
          lines:body.lines||oldLines.map((line)=>({
            productId:line.product_id,quantity:line.quantity,unitPriceMinor:Number(line.unit_price_minor),lineDiscountMinor:Number(line.discount_minor),gstRateBps:line.gst_rate_bps})) };
        if (!text(input.number,40) || !date(input.purchaseDate) || !date(input.dueDate) || !/^[A-Z]{3}$/.test(input.currency||"INR"))
          throw new BadRequestException("Enter a valid purchase number, dates and currency.");
        validateLines(input.lines);
        const {context,products}=await loadContext(client,org,input.supplierId!,input.lines!);
        const totals=computeTotals(input,context,products);
        if(input.supplierId!==previous.supplier_id){
          const allocated=await client.query("SELECT 1 FROM finance.supplier_payment_allocations WHERE organization_id=$1 AND purchase_id=$2 LIMIT 1",[org,id]);
          if(allocated.rowCount)throw new ConflictException("A purchase with allocated supplier payments cannot be moved to another supplier.");
        }
        const allocatedAmount=await client.query<{amount:string}>("SELECT COALESCE(SUM(amount_minor),0)::text AS amount FROM finance.supplier_payment_allocations WHERE organization_id=$1 AND purchase_id=$2",[org,id]);
        if(Number(allocatedAmount.rows[0].amount)>totals.totalMinor)throw new ConflictException("The revised purchase total is below payments already allocated to it.");
        const newStatus=previous.status;
        const purchaseId=id;
        const revisions=await client.query<{next_revision:number}>("SELECT COALESCE(MAX(revision_number),0)+1 AS next_revision FROM finance.purchase_revisions WHERE organization_id=$1 AND purchase_id=$2",[org,id]);
        await client.query(
          "INSERT INTO finance.purchase_revisions(organization_id,purchase_id,revision_number,snapshot,changed_by) VALUES($1,$2,$3,$4::jsonb,$5)",
          [org,id,revisions.rows[0].next_revision,JSON.stringify({header:previous,lines:oldLines}),req.principal.userId],
        );
        await client.query("DELETE FROM finance.purchase_lines WHERE organization_id=$1 AND purchase_id=$2",[org,id]);
        await insertLines(client,org,id,input,products,totals);
        if (activePurchase(previous.status)) await applyInventoryChange(client,{organizationId:org,branchId:req.principal.branchId,purchaseId,purchaseNumber:input.number!,oldLines,
          newLines:await storedLines(client,org,id),userId:req.principal.userId,movementType:"purchase_edit_adjustment"});
        const updated=await client.query(
          `UPDATE finance.purchases SET supplier_id=$3,number=$4,supplier_invoice_number=$5,purchase_date=$6,due_date=$7,
            currency=$8,subtotal_minor=$9,discount_minor=$10,taxable_minor=$11,cgst_minor=$12,sgst_minor=$13,igst_minor=$14,
            round_off_minor=$15,total_minor=$16,supply_type=$17 WHERE organization_id=$1 AND id=$2 RETURNING id,number,status,total_minor`,
          [org,id,input.supplierId,input.number,input.supplierInvoiceNumber||null,input.purchaseDate,input.dueDate,input.currency,
            totals.subtotalMinor,totals.discountMinor,totals.taxableMinor,totals.cgstMinor,totals.sgstMinor,totals.igstMinor,
            totals.roundOffMinor,totals.totalMinor,totals.supplyType],
        );
        await audit(client,org,req.principal.userId,"purchase_edited",id,{previousStatus:previous.status,lineCount:input.lines!.length});
        return { ...updated.rows[0],...totals,status:newStatus };
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new ConflictException("Purchase number already exists in this workspace.");
      throw error;
    }
  }

  @Post("purchases/:id/confirm")
  async confirmPurchase(@Req() req: AuthedRequest,@Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid purchase ID.");
    return transaction(async (client) => {
      const found=await client.query<{id:string;number:string;status:string}>("SELECT id,number,status FROM finance.purchases WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",[req.principal.organizationId,id,req.principal.branchId]);
      if(!found.rowCount)throw new NotFoundException("Purchase not found.");
      const purchase=found.rows[0];
      if(activePurchase(purchase.status))return {id,status:"confirmed",alreadyConfirmed:true};
      if(purchase.status!=="draft")throw new ConflictException("Only draft purchases can be confirmed.");
      await applyInventoryChange(client,{organizationId:req.principal.organizationId,branchId:req.principal.branchId,purchaseId:id,purchaseNumber:purchase.number,oldLines:[],
        newLines:await storedLines(client,req.principal.organizationId,id),userId:req.principal.userId,movementType:"purchase"});
      await client.query("UPDATE finance.purchases SET status='confirmed',confirmed_at=now(),cancelled_at=NULL WHERE organization_id=$1 AND id=$2",[req.principal.organizationId,id]);
      await audit(client,req.principal.organizationId,req.principal.userId,"purchase_confirmed",id,{});
      return {id,status:"confirmed"};
    });
  }

  @Post("purchases/:id/cancel")
  async cancelPurchase(@Req() req: AuthedRequest,@Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid purchase ID.");
    return transaction(async (client) => {
      const found=await client.query<{id:string;number:string;status:string}>("SELECT id,number,status FROM finance.purchases WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",[req.principal.organizationId,id,req.principal.branchId]);
      if(!found.rowCount)throw new NotFoundException("Purchase not found.");
      const purchase=found.rows[0];
      if(purchase.status==="cancelled"||purchase.status==="void")return {id,status:"cancelled",alreadyCancelled:true};
      const oldLines=await storedLines(client,req.principal.organizationId,id);
      if(activePurchase(purchase.status))await applyInventoryChange(client,{organizationId:req.principal.organizationId,branchId:req.principal.branchId,purchaseId:id,purchaseNumber:purchase.number,
        oldLines,newLines:[],userId:req.principal.userId,movementType:"purchase_cancel_reversal"});
      await client.query("UPDATE finance.purchases SET status='cancelled',cancelled_at=now() WHERE organization_id=$1 AND id=$2",[req.principal.organizationId,id]);
      await audit(client,req.principal.organizationId,req.principal.userId,"purchase_cancelled",id,{reversed:activePurchase(purchase.status)});
      return {id,status:"cancelled",alreadyCancelled:false};
    });
  }

  @Get("suppliers/:id/ledger")
  async supplierLedger(@Req() req: AuthedRequest,@Param("id") id: string) {
    if(!uuid(id))throw new BadRequestException("Invalid supplier ID.");
    const org=req.principal.organizationId;
    const supplier=(await query("SELECT id,name,contact_person,email,phone_e164,gstin,address_line1,address_line2,city,state,postal_code,country_code,notes,opening_balance_minor FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='vendor'",[org,id])).rows[0];
    if(!supplier)throw new NotFoundException("Supplier not found.");
    const [purchases,payments,returns,refunds]=await Promise.all([
      query("SELECT id,number,purchase_date AS date,total_minor AS amount_minor,'purchase' AS type,status FROM finance.purchases WHERE organization_id=$1 AND supplier_id=$2 AND ($3::uuid IS NULL OR branch_id=$3) AND status IN ('confirmed','posted','draft','cancelled','void')",[org,id,req.principal.branchId]),
      query(`SELECT sp.id,sp.reference,sp.paid_at AS date,sp.amount_minor,'payment' AS type,sp.payment_mode,
        (SELECT a.purchase_id FROM finance.supplier_payment_allocations a
         WHERE a.organization_id=sp.organization_id AND a.payment_id=sp.id
         ORDER BY a.created_at LIMIT 1) AS purchase_id,sp.notes
       FROM finance.supplier_payments sp WHERE sp.organization_id=$1 AND sp.supplier_id=$2 AND ($3::uuid IS NULL OR sp.branch_id=$3)`,[org,id,req.principal.branchId]),
      query("SELECT id,number,created_at::date AS date,total_minor AS amount_minor,'purchase_return' AS type,status FROM finance.debit_notes WHERE organization_id=$1 AND supplier_id=$2 AND ($3::uuid IS NULL OR branch_id=$3)",[org,id,req.principal.branchId]),
      query(`SELECT r.id,r.reference,r.paid_at AS date,r.amount_minor,'supplier_refund' AS type,r.payment_mode FROM finance.return_refunds r JOIN finance.debit_notes d ON d.organization_id=r.organization_id AND d.id=r.document_id WHERE r.organization_id=$1 AND d.supplier_id=$2 AND r.document_type='debit_note' AND r.direction='in' AND ($3::uuid IS NULL OR r.branch_id=$3)`,[org,id,req.principal.branchId]),
    ]);
    const allocations=await query("SELECT a.payment_id,a.purchase_id,a.amount_minor FROM finance.supplier_payment_allocations a JOIN finance.supplier_payments sp ON sp.organization_id=a.organization_id AND sp.id=a.payment_id LEFT JOIN finance.purchases x ON x.organization_id=a.organization_id AND x.id=a.purchase_id WHERE a.organization_id=$1 AND a.supplier_id=$2 AND ($3::uuid IS NULL OR COALESCE(x.branch_id,sp.branch_id)=$3)",[org,id,req.principal.branchId]);
    const purchased=purchases.rows.filter((row)=>activePurchase(row.status)).reduce((sum,row)=>sum+Number(row.amount_minor),0);
    const paid=payments.rows.reduce((sum,row)=>sum+Number(row.amount_minor),0);
    const returned=returns.rows.filter((row)=>row.status==='issued').reduce((sum,row)=>sum+Number(row.amount_minor),0);
    const refunded=refunds.rows.reduce((sum,row)=>sum+Number(row.amount_minor),0);
    const openingBalance=(!req.principal.branchId||(await query<{id:string}>("SELECT id FROM core.branches WHERE organization_id=$1 AND is_default",[org])).rows[0]?.id===req.principal.branchId)?Number(supplier.opening_balance_minor):0;
    return {supplier,opening_balance_minor:openingBalance,purchases_minor:purchased,returns_minor:returned,payments_minor:paid,refunds_minor:refunded,
      pending_minor:openingBalance+purchased-returned-paid+refunded,allocations:allocations.rows,
      entries:[...purchases.rows,...payments.rows,...returns.rows,...refunds.rows].sort((a,b)=>String(b.date).localeCompare(String(a.date)))};
  }

  @Get("supplier-payments")
  async supplierPayments(@Req() req: AuthedRequest,@Query("supplierId") supplierId?: string) {
    if(supplierId&&!uuid(supplierId))throw new BadRequestException("Invalid supplier ID.");
    return (await query(
      `SELECT sp.id,sp.supplier_id,p.name AS supplier_name,sp.amount_minor,sp.payment_mode,sp.reference,sp.paid_at,sp.notes,
        COALESCE(SUM(a.amount_minor),0)::text AS allocated_minor
       FROM finance.supplier_payments sp JOIN core.parties p ON p.organization_id=sp.organization_id AND p.id=sp.supplier_id
       LEFT JOIN finance.supplier_payment_allocations a ON a.organization_id=sp.organization_id AND a.payment_id=sp.id
       WHERE sp.organization_id=$1 AND ($2::uuid IS NULL OR sp.supplier_id=$2) AND ($3::uuid IS NULL OR sp.branch_id=$3)
       GROUP BY sp.id,p.name ORDER BY sp.paid_at DESC,sp.created_at DESC`,[req.principal.organizationId,supplierId||null,req.principal.branchId],
    )).rows;
  }

  @Post("supplier-payments")
  async createSupplierPayment(@Req() req: AuthedRequest,@Body() body:{supplierId?:string;purchaseId?:string;amountMinor?:number;paymentMode?:string;reference?:string;paidAt?:string;notes?:string}) {
    if(!uuid(body.supplierId)|| (body.purchaseId!==undefined&&!uuid(body.purchaseId)) || !Number.isSafeInteger(body.amountMinor) || (body.amountMinor||0)<1 ||
      !["cash","upi","bank_transfer","cheque"].includes(body.paymentMode||"") || !text(body.reference,100)||!date(body.paidAt)|| (body.notes&&body.notes.length>1000))
      throw new BadRequestException("Enter a supplier, positive amount, payment mode, reference and valid date.");
    return transaction(async(client)=>{
      const supplier=await client.query("SELECT id FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='vendor' FOR UPDATE",[req.principal.organizationId,body.supplierId]);
      if(!supplier.rowCount)throw new NotFoundException("Supplier not found in this workspace.");
      if(body.purchaseId){
        const purchase=await client.query<{supplier_id:string;total_minor:string;status:string}>(
          `SELECT supplier_id,total_minor,status FROM finance.purchases
           WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[req.principal.organizationId,body.purchaseId]);
        if(!purchase.rowCount||purchase.rows[0].supplier_id!==body.supplierId)throw new NotFoundException("Purchase not found for this supplier.");
        if(!activePurchase(purchase.rows[0].status))throw new ConflictException("Payments can only be allocated to a confirmed purchase.");
        const allocated=await client.query<{amount_minor:string}>(
          "SELECT COALESCE(SUM(amount_minor),0)::text AS amount_minor FROM finance.supplier_payment_allocations WHERE organization_id=$1 AND purchase_id=$2",
          [req.principal.organizationId,body.purchaseId]);
        if(Number(body.amountMinor)>Number(purchase.rows[0].total_minor)-Number(allocated.rows[0].amount_minor))throw new BadRequestException("Payment allocation exceeds the purchase balance.");
      }
      const created=await client.query<{id:string;supplier_id:string;amount_minor:string;payment_mode:string;reference:string;paid_at:string}>(
        `INSERT INTO finance.supplier_payments(organization_id,branch_id,supplier_id,amount_minor,payment_mode,reference,paid_at,notes,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,supplier_id,amount_minor,payment_mode,reference,paid_at`,
        [req.principal.organizationId,req.principal.branchId,body.supplierId,body.amountMinor,body.paymentMode,body.reference!.trim(),body.paidAt,body.notes?.trim()||null,req.principal.userId]);
      if(body.purchaseId)await client.query(
        "INSERT INTO finance.supplier_payment_allocations(organization_id,supplier_id,payment_id,purchase_id,amount_minor) VALUES($1,$2,$3,$4,$5)",
        [req.principal.organizationId,body.supplierId,created.rows[0].id,body.purchaseId,body.amountMinor]);
      await audit(client,req.principal.organizationId,req.principal.userId,"supplier_payment_created",created.rows[0].id,{purchaseId:body.purchaseId||null,amountMinor:body.amountMinor});
      return {...created.rows[0],purchase_id:body.purchaseId||null};
    });
  }

  @Get("supplier-payables")
  async supplierPayables(@Req() req:AuthedRequest) {
    return (await query(
      `WITH open_purchases AS (
         SELECT x.id,x.organization_id,x.supplier_id,x.due_date,x.total_minor-COALESCE(SUM(a.amount_minor),0)-COALESCE(d.returned_minor,0) AS pending_minor
         FROM finance.purchases x LEFT JOIN finance.supplier_payment_allocations a
           ON a.organization_id=x.organization_id AND a.purchase_id=x.id
         LEFT JOIN LATERAL(SELECT SUM(total_minor) returned_minor FROM finance.debit_notes WHERE organization_id=x.organization_id AND purchase_id=x.id AND status='issued') d ON true
         WHERE x.organization_id=$1 AND x.status IN ('confirmed','posted') AND ($2::uuid IS NULL OR x.branch_id=$2)
         GROUP BY x.id,d.returned_minor HAVING x.total_minor-COALESCE(SUM(a.amount_minor),0)-COALESCE(d.returned_minor,0)>0
       ), payment_totals AS (
         SELECT sp.supplier_id,SUM(sp.amount_minor) AS paid_minor,
           COALESCE((SELECT SUM(a.amount_minor) FROM finance.supplier_payment_allocations a
             JOIN finance.purchases allocated_purchase ON allocated_purchase.organization_id=a.organization_id AND allocated_purchase.id=a.purchase_id
             WHERE a.organization_id=sp.organization_id AND a.supplier_id=sp.supplier_id
               AND allocated_purchase.status IN ('confirmed','posted')),0) AS allocated_minor
         FROM finance.supplier_payments sp WHERE sp.organization_id=$1 AND ($2::uuid IS NULL OR sp.branch_id=$2) GROUP BY sp.organization_id,sp.supplier_id
       )
       SELECT p.id,p.name,(CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN p.opening_balance_minor ELSE 0 END)::text opening_balance_minor,
         (CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN p.opening_balance_minor ELSE 0 END+COALESCE(SUM(op.pending_minor),0)-COALESCE(pt.paid_minor-pt.allocated_minor,0))::text AS pending_minor,
         COALESCE(SUM(op.pending_minor) FILTER(WHERE op.due_date>=current_date-30),0)::text AS days_0_30_minor,
         COALESCE(SUM(op.pending_minor) FILTER(WHERE op.due_date<current_date-30 AND op.due_date>=current_date-60),0)::text AS days_31_60_minor,
         COALESCE(SUM(op.pending_minor) FILTER(WHERE op.due_date<current_date-60 AND op.due_date>=current_date-90),0)::text AS days_61_90_minor,
         (CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN p.opening_balance_minor ELSE 0 END+COALESCE(SUM(op.pending_minor) FILTER(WHERE op.due_date<current_date-90),0))::text AS days_90_plus_minor,
         COALESCE(SUM(op.pending_minor) FILTER(WHERE op.due_date BETWEEN current_date AND current_date+7),0)::text AS due_this_week_minor
       FROM core.parties p LEFT JOIN open_purchases op ON op.organization_id=p.organization_id AND op.supplier_id=p.id
       LEFT JOIN payment_totals pt ON pt.supplier_id=p.id
       WHERE p.organization_id=$1 AND p.kind='vendor'
       GROUP BY p.id,pt.paid_minor,pt.allocated_minor ORDER BY p.name`,[req.principal.organizationId,req.principal.branchId],
    )).rows;
  }

  @Get("purchase-summary")
  async purchaseSummary(@Req() req:AuthedRequest) {
    return (await query(
      `SELECT COALESCE((SELECT SUM(CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN p.opening_balance_minor ELSE 0 END+COALESCE(x.total,0)-COALESCE(d.returned,0)-COALESCE(y.paid,0)) FROM core.parties p
          LEFT JOIN (SELECT supplier_id,SUM(total_minor) total FROM finance.purchases WHERE organization_id=$1 AND status IN ('confirmed','posted') AND ($2::uuid IS NULL OR branch_id=$2) GROUP BY supplier_id)x ON x.supplier_id=p.id
          LEFT JOIN (SELECT supplier_id,SUM(total_minor) returned FROM finance.debit_notes WHERE organization_id=$1 AND status='issued' AND ($2::uuid IS NULL OR branch_id=$2) GROUP BY supplier_id)d ON d.supplier_id=p.id
          LEFT JOIN (SELECT supplier_id,SUM(amount_minor) paid FROM finance.supplier_payments WHERE organization_id=$1 AND ($2::uuid IS NULL OR branch_id=$2) GROUP BY supplier_id)y ON y.supplier_id=p.id
          WHERE p.organization_id=$1 AND p.kind='vendor'),0)::text AS total_payable_minor,
        (COALESCE((SELECT SUM(total_minor) FROM finance.purchases WHERE organization_id=$1 AND status IN ('confirmed','posted') AND purchase_date>=date_trunc('month',current_date) AND ($2::uuid IS NULL OR branch_id=$2)),0)-COALESCE((SELECT SUM(total_minor) FROM finance.debit_notes WHERE organization_id=$1 AND status='issued' AND created_at>=date_trunc('month',current_date) AND ($2::uuid IS NULL OR branch_id=$2)),0))::text AS purchases_this_month_minor,
        COALESCE((SELECT SUM(x.total_minor-COALESCE(a.allocated,0)-COALESCE(d.returned,0)) FROM finance.purchases x LEFT JOIN
          (SELECT purchase_id,SUM(amount_minor) allocated FROM finance.supplier_payment_allocations WHERE organization_id=$1 GROUP BY purchase_id)a ON a.purchase_id=x.id
          LEFT JOIN (SELECT purchase_id,SUM(total_minor) returned FROM finance.debit_notes dn WHERE dn.organization_id=$1 AND dn.status='issued' AND ${branchScope(req,"dn",2)} GROUP BY purchase_id)d ON d.purchase_id=x.id
          WHERE x.organization_id=$1 AND x.status IN ('confirmed','posted') AND ($2::uuid IS NULL OR x.branch_id=$2) AND x.due_date BETWEEN current_date AND current_date+7),0)::text AS due_this_week_minor`,
      [req.principal.organizationId,req.principal.branchId],
    )).rows[0];
  }

  @Get("purchase-reports")
  async purchaseReports(@Req() req:AuthedRequest,@Query("from") from?:string,@Query("to") to?:string) {
    if((from&&!date(from))||(to&&!date(to)))throw new BadRequestException("Choose valid report dates.");
    const org=req.principal.organizationId,start=from||"2000-01-01",end=to||"2999-12-31";
    const [bySupplier,byProduct,gstInput]=await Promise.all([
      query(`SELECT p.id AS supplier_id,p.name AS supplier,COUNT(x.id)::int AS purchase_count,COALESCE(SUM(x.total_minor),0)::text AS total_minor
        FROM finance.purchases x JOIN core.parties p ON p.organization_id=x.organization_id AND p.id=x.supplier_id
        WHERE x.organization_id=$1 AND x.status IN ('confirmed','posted') AND x.purchase_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR x.branch_id=$4)
        GROUP BY p.id ORDER BY p.name`,[org,start,end,req.principal.branchId]),
      query(`SELECT pr.id AS product_id,pr.sku,pr.name,SUM(l.quantity)::int AS quantity,COALESCE(SUM(l.line_total_minor),0)::text AS total_minor
        FROM finance.purchase_lines l JOIN finance.purchases x ON x.organization_id=l.organization_id AND x.id=l.purchase_id
        JOIN inventory.products pr ON pr.organization_id=l.organization_id AND pr.id=l.product_id
        WHERE x.organization_id=$1 AND x.status IN ('confirmed','posted') AND x.purchase_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR x.branch_id=$4)
        GROUP BY pr.id ORDER BY pr.name`,[org,start,end,req.principal.branchId]),
      query(`SELECT COALESCE(SUM(cgst_minor),0)::text AS cgst_minor,COALESCE(SUM(sgst_minor),0)::text AS sgst_minor,
        COALESCE(SUM(igst_minor),0)::text AS igst_minor,COALESCE(SUM(taxable_minor),0)::text AS taxable_minor
        FROM finance.purchases WHERE organization_id=$1 AND status IN ('confirmed','posted') AND purchase_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR branch_id=$4)`,[org,start,end,req.principal.branchId]),
    ]);
    return {from:start,to:end,bySupplier:bySupplier.rows,byProduct:byProduct.rows,gstInput:gstInput.rows[0]};
  }
}
