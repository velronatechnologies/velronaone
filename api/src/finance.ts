import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query as QueryParam,
  Req,
  UseGuards,
} from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { branchScope, selectedBranch } from "./branch-scope";
import { recordStockMovement } from "./stock";
import { calculateGstInvoice, GstInvoiceTotals, GstLineInput } from "./gst";

const validText = (value: unknown, max = 160): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const money = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const taxRate = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= 10000;
const taxAmount = (taxableMinor: number, rateBps: number) =>
  Number((BigInt(taxableMinor) * BigInt(rateBps) + 5000n) / 10000n);
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const addMonths = (isoDate: string, months: number) => {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return dateKey(date);
};
const duplicate = (error: unknown, message: string): never => {
  if ((error as { code?: string }).code === "23505")
    throw new ConflictException(message);
  throw error;
};

export async function calculateInvoiceForWorkspace(
  client: import("pg").PoolClient,
  organizationId: string,
  customerId: string | null,
  lines: GstLineInput[],
  discountMinor: number,
  currency: string,
  fallbackRateBps = 0,
): Promise<GstInvoiceTotals> {
  const context = await client.query<{
    customer_id: string | null;
    company_gstin: string | null;
    company_state: string | null;
    customer_gstin: string | null;
    customer_state: string | null;
  }>(
    `SELECT p.id AS customer_id,o.gstin AS company_gstin,o.state AS company_state,
            p.gstin AS customer_gstin,p.state AS customer_state
     FROM core.organizations o
     LEFT JOIN core.parties p ON p.organization_id=o.id AND p.id=$2 AND p.kind='customer'
     WHERE o.id=$1`,
    [organizationId, customerId],
  );
  if (!context.rowCount || (customerId && !context.rows[0].customer_id)) throw new BadRequestException("Customer or workspace not found.");
  const productIds = [...new Set(lines.map((line) => line.productId).filter((id): id is string => Boolean(id)))];
  const productMap = new Map<string, { hsn_code: string | null; gst_rate_bps: number; is_active: boolean }>();
  if (productIds.length) {
    const products = await client.query<{ id: string; hsn_code: string | null; gst_rate_bps: number; is_active: boolean }>(
      "SELECT id,hsn_code,gst_rate_bps,is_active FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[])",
      [organizationId, productIds],
    );
    for (const product of products.rows) productMap.set(product.id, product);
  }
  const resolved = lines.map((line) => {
    if (line.productId) {
      const product = productMap.get(line.productId);
      if (!product || !product.is_active) throw new BadRequestException("An invoice product is missing, inactive, or belongs to another workspace.");
      return { ...line, hsnCode: line.hsnCode ?? product.hsn_code, gstRateBps: line.gstRateBps ?? product.gst_rate_bps };
    }
    return { ...line, gstRateBps: line.gstRateBps ?? fallbackRateBps };
  });
  const party = context.rows[0];
  return calculateGstInvoice({
    lines: resolved,
    discountMinor,
    companyGstin: party.company_gstin,
    companyState: party.company_state,
    customerGstin: party.customer_gstin,
    customerState: party.customer_state,
    currency,
  });
}

export async function insertInvoiceLines(
  client: import("pg").PoolClient,
  organizationId: string,
  invoiceId: string,
  lines: GstInvoiceTotals["lines"],
) {
  for (const line of lines) {
    await client.query(
      `INSERT INTO finance.invoice_lines(
         organization_id,invoice_id,description,quantity,unit_price_minor,product_id,hsn_code,gst_rate_bps,
         taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,line_total_minor,line_discount_minor
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [organizationId, invoiceId, line.description.trim(), line.quantity, line.unitPriceMinor,
        line.productId || null, line.hsnCode, line.gstRateBps, line.taxableMinor,
        line.cgstRateBps, line.cgstMinor, line.sgstRateBps, line.sgstMinor,
        line.igstRateBps, line.igstMinor, line.lineTotalMinor, line.lineDiscountMinor || 0],
    );
  }
}

@Controller()
@UseGuards(AuthGuard)
export class FinanceController {
  @Post("finance/invoices/:id/share-link")
  async createInvoiceShareLink(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    const updated = await query<{ id: string; number: string }>(
      `UPDATE finance.invoices SET public_share_token_hash=$3,
         public_share_expires_at=now()+interval '30 days'
       WHERE organization_id=$1 AND id=$2 AND status IN ('issued','paid')
       RETURNING id,number`,
      [req.principal.organizationId, id, hash],
    );
    if (!updated.rowCount) {
      const found = await query("SELECT 1 FROM finance.invoices WHERE organization_id=$1 AND id=$2", [req.principal.organizationId, id]);
      if (!found.rowCount) throw new NotFoundException("Invoice not found");
      throw new ConflictException("Only issued or paid invoices can be shared.");
    }
    const origin = (process.env.PUBLIC_APP_URL || process.env.APP_ORIGIN || "https://velronaone.velrona.com").replace(/\/$/, "");
    return { invoiceNumber: updated.rows[0].number, expiresInDays: 30, url: `${origin}/shared-invoice/${token}` };
  }

  @Post("parties")
  async createParty(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      kind?: string;
      name?: string;
      email?: string;
      phoneE164?: string;
      whatsappOptIn?: boolean;
      gstin?: string;
      addressLine1?: string;
      addressLine2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      countryCode?: string;
      openingBalanceMinor?: number;
      creditDays?: number;
      creditLimitMinor?: number;
    },
  ) {
    const email = body.email?.trim() || null;
    const phone = body.phoneE164?.trim() || null;
    const gstin = body.gstin?.trim().toUpperCase() || null;
    if (
      !["customer", "vendor"].includes(body.kind || "") ||
      !validText(body.name) ||
      (email &&
        (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) ||
      (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) ||
      (body.whatsappOptIn && !phone) ||
      (body.whatsappOptIn !== undefined &&
        typeof body.whatsappOptIn !== "boolean") ||
      (gstin !== null && !/^[0-9A-Z]{15}$/.test(gstin)) ||
      (body.countryCode !== undefined && !/^[A-Z]{2}$/.test(body.countryCode)) ||
      (body.openingBalanceMinor !== undefined && !money(body.openingBalanceMinor)) ||
      (body.creditDays !== undefined && (!Number.isInteger(body.creditDays) || body.creditDays < 0 || body.creditDays > 365)) ||
      (body.creditLimitMinor !== undefined && !money(body.creditLimitMinor))
    ) {
      throw new BadRequestException(
        "Enter a valid kind, name, email, E.164 phone number, and WhatsApp consent",
      );
    }
    const result = await query(
      "INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,whatsapp_opt_in_at,gstin,address_line1,address_line2,city,state,postal_code,country_code,opening_balance_minor,credit_days,credit_limit_minor) VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() ELSE NULL END,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id,kind,name,email,phone_e164,whatsapp_opt_in_at,gstin,address_line1,address_line2,city,state,postal_code,country_code,opening_balance_minor,credit_days,credit_limit_minor",
      [
        req.principal.organizationId,
        body.kind,
        body.name.trim(),
        email,
        phone,
        body.whatsappOptIn === true,
        gstin,
        body.addressLine1?.trim() || null,
        body.addressLine2?.trim() || null,
        body.city?.trim() || null,
        body.state?.trim() || null,
        body.postalCode?.trim() || null,
        body.countryCode || "IN",
        body.openingBalanceMinor ?? 0,
        body.creditDays ?? 0,
        body.creditLimitMinor ?? 0,
      ],
    );
    return result.rows[0];
  }

  @Get("parties")
  async parties(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT p.id,p.kind,p.name,p.email,p.phone_e164,p.whatsapp_opt_in_at,p.gstin,p.address_line1,p.address_line2,p.city,p.state,p.postal_code,p.country_code,p.opening_balance_minor,p.credit_days,p.credit_limit_minor,COALESCE(b.billed,0)::text AS total_billed_minor,COALESCE(b.received,0)::text AS total_received_minor,(COALESCE(b.pending,0)+CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN COALESCE(p.opening_balance_minor,0) ELSE 0 END)::text AS outstanding_minor FROM core.parties p LEFT JOIN LATERAL(SELECT SUM(i.total_minor)::bigint billed,SUM(i.paid_minor)::bigint received,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE((SELECT SUM(cn.total_minor) FROM finance.credit_notes cn WHERE cn.organization_id=i.organization_id AND cn.invoice_id=i.id AND cn.status='issued' AND ${branchScope(req,"cn",2)}),0),0))::bigint pending FROM finance.invoices i WHERE i.organization_id=p.organization_id AND i.customer_id=p.id AND i.status IN('issued','paid') AND ${branchScope(req,"i",2)}) b ON true WHERE p.organization_id=$1 ORDER BY p.name`,
        [req.principal.organizationId,selectedBranch(req)],
      )
    ).rows;
  }

  @Post("finance/accounts")
  async createAccount(
    @Req() req: AuthedRequest,
    @Body() body: { code?: string; name?: string; type?: string },
  ) {
    if (
      !validText(body.code, 30) ||
      !validText(body.name) ||
      !["asset", "liability", "equity", "income", "expense"].includes(
        body.type || "",
      )
    )
      throw new BadRequestException(
        "Valid code, name and account type required",
      );
    try {
      return (
        await query(
          "INSERT INTO finance.accounts(organization_id,code,name,type) VALUES($1,$2,$3,$4) RETURNING *",
          [
            req.principal.organizationId,
            body.code.trim(),
            body.name.trim(),
            body.type,
          ],
        )
      ).rows[0];
    } catch (error) {
      duplicate(error, "Account code already exists");
    }
  }

  @Get("finance/accounts")
  async accounts(@Req() req: AuthedRequest) {
    return (
      await query(
        "SELECT id,code,name,type FROM finance.accounts WHERE organization_id=$1 ORDER BY code",
        [req.principal.organizationId],
      )
    ).rows;
  }

  @Post("finance/invoices")
  async createInvoice(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      customerId?: string;
      number?: string;
      currency?: string;
      dueAt?: string;
      billingPeriod?: string;
      sacCode?: string;
      reverseCharge?: boolean;
      discountMinor?: number;
      cgstRateBps?: number;
      sgstRateBps?: number;
      igstRateBps?: number;
      lines?: {
        description?: string;
        quantity?: number;
        unitPriceMinor?: number;
        lineDiscountMinor?: number;
        productId?: string | null;
        hsnCode?: string | null;
        gstRateBps?: number;
      }[];
    },
  ) {
    if (
      !uuid(body.customerId) ||
      !validText(body.number, 40) ||
      !/^[A-Z]{3}$/.test(body.currency || "") ||
      (body.dueAt !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(body.dueAt)) ||
      (body.billingPeriod !== undefined &&
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.billingPeriod)) ||
      (body.sacCode !== undefined &&
        !/^[A-Z0-9-]{4,20}$/i.test(body.sacCode)) ||
      (body.reverseCharge !== undefined &&
        typeof body.reverseCharge !== "boolean") ||
      (body.discountMinor !== undefined && !money(body.discountMinor)) ||
      (body.cgstRateBps !== undefined && !taxRate(body.cgstRateBps)) ||
      (body.sgstRateBps !== undefined && !taxRate(body.sgstRateBps)) ||
      (body.igstRateBps !== undefined && !taxRate(body.igstRateBps)) ||
      !Array.isArray(body.lines) ||
      body.lines.length === 0 ||
      body.lines.length > 100 ||
      body.lines.some(
        (line) =>
          !validText(line.description, 500) ||
          !Number.isSafeInteger(line.quantity) ||
          (line.quantity ?? 0) < 1 ||
          !money(line.unitPriceMinor) ||
          (line.lineDiscountMinor !== undefined && !money(line.lineDiscountMinor)) ||
          (line.hsnCode !== undefined && line.hsnCode !== null && !/^[A-Z0-9-]{2,20}$/i.test(line.hsnCode)) ||
          (line.gstRateBps !== undefined && !taxRate(line.gstRateBps)) ||
          (line.productId !== undefined &&
            line.productId !== null &&
            line.productId !== "" &&
            !uuid(line.productId)),
      )
    ) {
      throw new BadRequestException(
        "Valid customer, number, currency, due date and lines required",
      );
    }
    const discount = body.discountMinor ?? 0;
    const cgstRateBps = body.cgstRateBps ?? 0;
    const sgstRateBps = body.sgstRateBps ?? 0;
    const igstRateBps = body.igstRateBps ?? 0;
    if (igstRateBps > 0 && (cgstRateBps > 0 || sgstRateBps > 0))
      throw new BadRequestException(
        "Use IGST or CGST and SGST, not both tax methods",
      );
    const fallbackRateBps = igstRateBps || cgstRateBps + sgstRateBps;
    const org = req.principal.organizationId;
    try {
      return await transaction(async (client) => {
        const control = await client.query<{credit_days:number;credit_limit_minor:string;block_credit_over_limit:boolean;name:string}>(
          `SELECT p.credit_days,p.credit_limit_minor::text,o.block_credit_over_limit,p.name FROM core.parties p JOIN core.organizations o ON o.id=p.organization_id WHERE p.organization_id=$1 AND p.id=$2 AND p.kind='customer'`,
          [org, body.customerId],
        );
        if (!control.rowCount) throw new BadRequestException("Customer not found in this workspace.");
        const customer = control.rows[0];
        const credit = await client.query<{balance:string;overdue_90:boolean}>(
          `SELECT (COALESCE(SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)),0)+$3::bigint*CASE WHEN $4::uuid IS NULL OR $4::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN 1 ELSE 0 END)::text balance,
             COALESCE(bool_or(i.due_at<=current_date-90 AND i.total_minor>i.paid_minor+COALESCE(c.credited,0)),false) overdue_90
           FROM finance.invoices i LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited FROM finance.credit_notes cn WHERE cn.organization_id=$1 AND cn.status='issued' AND ${branchScope(req,"cn",4)} GROUP BY invoice_id)c ON c.invoice_id=i.id
           WHERE i.organization_id=$1 AND i.customer_id=$2 AND i.status IN('issued','paid') AND ${branchScope(req,"i",4)}`,
          [org, body.customerId, Number((await client.query<{opening:string}>("SELECT opening_balance_minor::text opening FROM core.parties WHERE organization_id=$1 AND id=$2",[org,body.customerId])).rows[0]?.opening || 0),req.principal.branchId],
        );
        const dueAt = body.dueAt || new Date(Date.now() + Number(customer.credit_days) * 86400000).toISOString().slice(0,10);
        const totals = await calculateInvoiceForWorkspace(
          client, org, body.customerId!, body.lines!.map((line) => ({
            description: line.description!, quantity: line.quantity!, unitPriceMinor: line.unitPriceMinor!,
            lineDiscountMinor: line.lineDiscountMinor, productId: line.productId, hsnCode: line.hsnCode, gstRateBps: line.gstRateBps,
          })), discount, body.currency!, fallbackRateBps,
        );
        const balanceAfter = Number(credit.rows[0]?.balance || 0) + totals.totalMinor;
        const creditWarnings = [
          Number(customer.credit_limit_minor) > 0 && balanceAfter > Number(customer.credit_limit_minor) ? `This invoice will take ${customer.name}'s balance over the credit limit.` : "",
          credit.rows[0]?.overdue_90 ? `${customer.name} has an invoice overdue by 90 or more days.` : "",
        ].filter(Boolean);
        if (customer.block_credit_over_limit && creditWarnings.length) throw new ConflictException(creditWarnings.join(" "));
        const created = await client.query<{ id: string }>(
          `
          INSERT INTO finance.invoices(organization_id,customer_id,number,currency,due_at,billing_period,sac_code,reverse_charge,
            discount_minor,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,total_minor,
            place_of_supply_state,supply_type,round_off_minor,total_words,branch_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
          [
            org,
            body.customerId,
            body.number!.trim(),
            body.currency,
            dueAt,
            body.billingPeriod ?? null,
            body.sacCode?.trim().toUpperCase() ?? null,
            body.reverseCharge ?? false,
            discount,
            totals.taxableMinor,
            totals.cgstRateBps,
            totals.cgstMinor,
            totals.sgstRateBps,
            totals.sgstMinor,
            totals.igstRateBps,
            totals.igstMinor,
            totals.totalMinor,
            totals.placeOfSupplyState,
            totals.supplyType,
            totals.roundOffMinor,
            totals.totalWords,
            req.principal.branchId,
          ],
        );
        await insertInvoiceLines(client, org, created.rows[0].id, totals.lines);
        await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'invoice_created','invoice',$3,$4)",[org,req.principal.userId,created.rows[0].id,JSON.stringify({number:body.number,currency:body.currency,totalMinor:totals.totalMinor})]);
        return {
          id: created.rows[0].id,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxableMinor: totals.taxableMinor,
          cgstMinor: totals.cgstMinor,
          sgstMinor: totals.sgstMinor,
          igstMinor: totals.igstMinor,
          roundOffMinor: totals.roundOffMinor,
          totalMinor: totals.totalMinor,
          totalWords: totals.totalWords,
          supplyType: totals.supplyType,
          placeOfSupplyState: totals.placeOfSupplyState,
          status: "draft",
          dueAt,
          creditWarnings,
        };
      });
    } catch (error) {
      duplicate(error, "Invoice number already exists");
    }
  }

  @Patch("finance/invoices/:id")
  async updateInvoice(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      lines?: {
        description?: string;
        quantity?: number;
        unitPriceMinor?: number;
        lineDiscountMinor?: number;
        productId?: string | null;
        hsnCode?: string | null;
        gstRateBps?: number;
      }[];
    },
  ) {
    if (
      !uuid(id) ||
      !Array.isArray(body.lines) ||
      body.lines.length === 0 ||
      body.lines.length > 100 ||
      body.lines.some(
        (line) =>
          !validText(line.description, 500) ||
          !Number.isSafeInteger(line.quantity) ||
          (line.quantity ?? 0) < 1 ||
          !money(line.unitPriceMinor) ||
          (line.lineDiscountMinor !== undefined && !money(line.lineDiscountMinor)) ||
          (line.hsnCode !== undefined && line.hsnCode !== null && !/^[A-Z0-9-]{2,20}$/i.test(line.hsnCode)) ||
          (line.gstRateBps !== undefined && !taxRate(line.gstRateBps)) ||
          (line.productId !== undefined && line.productId !== null && line.productId !== "" && !uuid(line.productId)),
      )
    )
      throw new BadRequestException("Enter valid invoice lines with positive whole quantities and non-negative prices.");
    const lines = body.lines!;
    const org = req.principal.organizationId;
    return transaction(async (client) => {
      const found = await client.query<{
        id: string;
        number: string;
        customer_id: string;
        currency: string;
        status: string;
        discount_minor: string;
        cgst_rate_bps: number;
        sgst_rate_bps: number;
        igst_rate_bps: number;
        paid_minor: string;
        sales_order_id: string | null;
        branch_id: string;
      }>(
        "SELECT id,number,customer_id,currency,status,discount_minor,cgst_rate_bps,sgst_rate_bps,igst_rate_bps,paid_minor,sales_order_id,branch_id FROM finance.invoices WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",
        [org, id, req.principal.branchId],
      );
      const invoice = found.rows[0];
      if (!invoice) throw new NotFoundException("Invoice not found");
      if (invoice.sales_order_id) throw new ConflictException("Edit order-linked invoices from the sales order to keep pending quantities and reservations in sync.");
      if (!["draft", "issued"].includes(invoice.status))
        throw new ConflictException("Only draft or unpaid issued invoices can be edited.");
      const discount = Number(invoice.discount_minor);
      const totals = await calculateInvoiceForWorkspace(
        client, org, invoice.customer_id, lines.map((line) => ({
          description: line.description!, quantity: line.quantity!, unitPriceMinor: line.unitPriceMinor!,
          lineDiscountMinor: line.lineDiscountMinor, productId: line.productId, hsnCode: line.hsnCode, gstRateBps: line.gstRateBps,
        })), discount, invoice.currency,
        invoice.igst_rate_bps || invoice.cgst_rate_bps + invoice.sgst_rate_bps,
      );
      if (totals.totalMinor < Number(invoice.paid_minor))
        throw new ConflictException("The edited invoice total cannot be lower than payments already recorded.");
      const credits = await client.query<{ amount: string }>(
        "SELECT COALESCE(SUM(total_minor),0)::text AS amount FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2 AND status='issued'",
        [org, id],
      );
      if (BigInt(totals.totalMinor) < BigInt(invoice.paid_minor) + BigInt(credits.rows[0].amount))
        throw new ConflictException("The edited invoice total cannot be lower than its payments and credit notes.");

      const oldLines = await client.query<{ product_id: string | null; quantity: number }>(
        "SELECT product_id,quantity FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id",
        [org, id],
      );
      const oldQuantities = new Map<string, number>();
      for (const line of oldLines.rows)
        if (line.product_id) oldQuantities.set(line.product_id, (oldQuantities.get(line.product_id) || 0) + line.quantity);
      const newQuantities = new Map<string, number>();
      for (const line of lines)
        if (line.productId) newQuantities.set(line.productId, (newQuantities.get(line.productId) || 0) + line.quantity!);

      if (invoice.status === "draft" && newQuantities.size) {
        const activeProducts = await client.query<{ id: string }>(
          "SELECT id FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active=true",
          [org, [...newQuantities.keys()]],
        );
        if (activeProducts.rowCount !== newQuantities.size)
          throw new ConflictException("An edited product is missing, inactive, or belongs to another workspace.");
      }

      if (invoice.status === "issued") {
        const productIds = [...new Set([...oldQuantities.keys(), ...newQuantities.keys()])].sort();
        const products = await client.query<{ id: string; name: string; is_active: boolean }>(
          "SELECT id,name,is_active FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",
          [org, productIds],
        );
        const productById = new Map(products.rows.map((product) => [product.id, product]));
        for (const productId of newQuantities.keys()) {
          const product = productById.get(productId);
          if (!product || !product.is_active)
            throw new ConflictException("An edited invoice product is missing or inactive.");
        }
        const settings = await client.query<{ allow_negative_stock: boolean }>(
          "SELECT allow_negative_stock FROM core.organizations WHERE id=$1",
          [org],
        );
        const allowNegative = settings.rows[0]?.allow_negative_stock ?? false;
        for (const productId of productIds) {
          const product = productById.get(productId);
          if (!product) throw new ConflictException("An invoice product was not found in this workspace.");
          const oldQuantity = oldQuantities.get(productId) || 0;
          const newQuantity = newQuantities.get(productId) || 0;
          const balance = await client.query<{ stock: number }>(
            "SELECT COALESCE(SUM(quantity_delta),0)::integer AS stock FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2 AND branch_id=$3",
            [org, productId, invoice.branch_id],
          );
          const projected = balance.rows[0].stock + oldQuantity - newQuantity;
          if (!allowNegative && projected < 0)
            throw new ConflictException(`Not enough stock for ${product.name}. Available after reversing this invoice: ${balance.rows[0].stock + oldQuantity}; required: ${newQuantity}.`);
        }
        for (const [productId, quantity] of oldQuantities)
          await recordStockMovement(client, {
            organizationId: org,
            branchId: invoice.branch_id,
            productId,
            quantityDelta: quantity,
            movementType: "invoice_edit_adjustment",
            reason: `Invoice ${invoice.number} edit: reverse previous quantity`,
            userId: req.principal.userId,
            referenceType: "invoice_edit",
            referenceId: id,
          });
        for (const [productId, quantity] of newQuantities)
          await recordStockMovement(client, {
            organizationId: org,
            branchId: invoice.branch_id,
            productId,
            quantityDelta: -quantity,
            movementType: "invoice_edit_adjustment",
            reason: `Invoice ${invoice.number} edit: apply updated quantity`,
            userId: req.principal.userId,
            referenceType: "invoice_edit",
            referenceId: id,
          });
      }
      await client.query("DELETE FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2", [org, id]);
      await insertInvoiceLines(client, org, id, totals.lines);
      const updated = await client.query(
        `UPDATE finance.invoices SET taxable_minor=$3,cgst_rate_bps=$4,cgst_minor=$5,sgst_rate_bps=$6,sgst_minor=$7,
           igst_rate_bps=$8,igst_minor=$9,total_minor=$10,place_of_supply_state=$11,supply_type=$12,round_off_minor=$13,total_words=$14
         WHERE organization_id=$1 AND id=$2 RETURNING id,status,total_minor,taxable_minor,cgst_minor,sgst_minor,igst_minor`,
        [org, id, totals.taxableMinor, totals.cgstRateBps, totals.cgstMinor, totals.sgstRateBps,
          totals.sgstMinor, totals.igstRateBps, totals.igstMinor, totals.totalMinor,
          totals.placeOfSupplyState, totals.supplyType, totals.roundOffMinor, totals.totalWords],
      );
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'invoice_edited','invoice',$3,$4)",[org,req.principal.userId,id,JSON.stringify({number:invoice.number,lineCount:totals.lines.length,stockAdjusted:invoice.status==='issued'})]);
      return { ...updated.rows[0], ...totals, stock_adjusted: invoice.status === "issued" };
    });
  }

  @Get("finance/invoices")
  async invoices(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT i.id,i.number,
        CASE WHEN i.paid_minor+COALESCE(c.credited_minor,0)>=i.total_minor AND COALESCE(c.credited_minor,0)>0 THEN 'credited'
             WHEN i.paid_minor>=i.total_minor THEN 'paid' ELSE i.status END AS status,
        i.customer_id,i.currency,i.due_at,i.total_minor,i.paid_minor,COALESCE(c.credited_minor,0) AS credited_minor,
        i.created_at,i.issued_at,i.taxable_minor,i.cgst_rate_bps,i.cgst_minor,i.sgst_rate_bps,i.sgst_minor,i.igst_rate_bps,i.igst_minor,
        i.discount_minor,i.billing_period,i.sac_code,i.reverse_charge,i.place_of_supply_state,i.supply_type,i.round_off_minor,i.total_words,p.name AS customer
      FROM finance.invoices i JOIN core.parties p ON p.id=i.customer_id
      LEFT JOIN (SELECT cn.invoice_id,SUM(cn.total_minor) AS credited_minor FROM finance.credit_notes cn WHERE cn.organization_id=$1 AND cn.status='issued' AND ${branchScope(req,"cn",2)} GROUP BY cn.invoice_id) c ON c.invoice_id=i.id
      WHERE i.organization_id=$1 AND ($2::uuid IS NULL OR i.branch_id=$2) ORDER BY i.created_at DESC`,
        [req.principal.organizationId,req.principal.branchId],
      )
    ).rows;
  }

  @Get("finance/invoices/:id")
  async invoice(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    const org = req.principal.organizationId;
    const invoice = (
      await query(
        `SELECT i.*, COALESCE(c.credited_minor,0) AS credited_minor,
      CASE WHEN i.paid_minor+COALESCE(c.credited_minor,0)>=i.total_minor AND COALESCE(c.credited_minor,0)>0 THEN 'credited'
           WHEN i.paid_minor>=i.total_minor THEN 'paid' ELSE i.status END AS status,
      b.name AS branch_name,b.branch_type AS branch_type,b.address AS branch_address,b.state AS branch_state,b.gstin AS branch_gstin,b.phone AS branch_phone,
      p.name AS customer_name, p.email AS customer_email, p.phone_e164 AS customer_phone_e164,p.gstin AS customer_gstin,
      p.address_line1 AS customer_address_line1,p.address_line2 AS customer_address_line2,p.city AS customer_city,p.state AS customer_state,p.postal_code AS customer_postal_code,p.country_code AS customer_country_code,
      p.whatsapp_opt_in_at AS customer_whatsapp_opt_in_at
      FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
      JOIN core.branches b ON b.organization_id=i.organization_id AND b.id=i.branch_id
      LEFT JOIN (SELECT invoice_id,SUM(total_minor) AS credited_minor FROM finance.credit_notes WHERE organization_id=$1 AND status='issued' GROUP BY invoice_id) c ON c.invoice_id=i.id
      WHERE i.organization_id=$1 AND i.id=$2 AND ($3::uuid IS NULL OR i.branch_id=$3)`,
        [org, id, req.principal.branchId],
      )
    ).rows[0];
    if (!invoice) throw new NotFoundException("Invoice not found");
    const lines = (
      await query(
        "SELECT id,description,quantity,unit_price_minor,product_id,hsn_code,gst_rate_bps,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,line_total_minor FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id",
        [org, id],
      )
    ).rows;
    const payments = (
      await query(
        "SELECT id,amount_minor,reference,payment_mode,received_at FROM finance.payments WHERE organization_id=$1 AND invoice_id=$2 ORDER BY received_at",
        [org, id],
      )
    ).rows;
    const credits = (
      await query(
        "SELECT id,number,reason,taxable_minor,cgst_minor,sgst_minor,igst_minor,total_minor,issued_at FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2 AND status='issued' ORDER BY issued_at DESC",
        [org, id],
      )
    ).rows;
    return { ...invoice, lines, payments, credits };
  }

  @Post("finance/invoices/:id/credit-notes")
  async createCreditNote(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { number?: string; reason?: string; amountMinor?: number },
  ) {
    if (
      !uuid(id) ||
      !validText(body.number, 40) ||
      !validText(body.reason, 500) ||
      !money(body.amountMinor) ||
      body.amountMinor === 0
    )
      throw new BadRequestException(
        "Enter a credit note number, reason and positive amount",
      );
    const org = req.principal.organizationId;
    try {
      return await transaction(async (client) => {
        const found = await client.query<{
          status: string;
          total_minor: string;
          paid_minor: string;
          taxable_minor: string;
          cgst_rate_bps: number;
          sgst_rate_bps: number;
          igst_rate_bps: number;
          customer_id: string;
        }>(
          "SELECT status,total_minor,paid_minor,taxable_minor,cgst_rate_bps,sgst_rate_bps,igst_rate_bps,customer_id FROM finance.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE",
          [org, id],
        );
        const invoice = found.rows[0];
        if (!invoice) throw new NotFoundException("Invoice not found");
        if (invoice.status === "draft")
          throw new ConflictException(
            "Issue the invoice before creating a credit note",
          );
        const credited = await client.query<{ amount: string }>(
          "SELECT COALESCE(SUM(total_minor),0)::text AS amount FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2 AND status='issued'",
          [org, id],
        );
        const available =
          BigInt(invoice.total_minor) -
          BigInt(invoice.paid_minor) -
          BigInt(credited.rows[0].amount);
        if (BigInt(body.amountMinor!) > available)
          throw new ConflictException(
            "Credit note cannot exceed the unpaid invoice balance",
          );
        const totalRate =
          invoice.cgst_rate_bps + invoice.sgst_rate_bps + invoice.igst_rate_bps;
        const taxable = Number(
          (BigInt(body.amountMinor!) * 10000n +
            BigInt(10000 + totalRate) / 2n) /
            BigInt(10000 + totalRate),
        );
        let cgst = taxAmount(taxable, invoice.cgst_rate_bps);
        let sgst = taxAmount(taxable, invoice.sgst_rate_bps);
        let igst = taxAmount(taxable, invoice.igst_rate_bps);
        const rounding = body.amountMinor! - taxable - cgst - sgst - igst;
        if (invoice.igst_rate_bps) igst += rounding;
        else if (invoice.cgst_rate_bps) cgst += rounding;
        else sgst += rounding;
        const created = await client.query(
        "INSERT INTO finance.credit_notes(organization_id,invoice_id,customer_id,number,reason,taxable_minor,cgst_minor,sgst_minor,igst_minor,total_minor,note_type,status,created_by,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'adjustment','issued',$11,$11) RETURNING id,number,reason,taxable_minor,cgst_minor,sgst_minor,igst_minor,total_minor,issued_at",
          [
            org,
            id,
          invoice.customer_id,
            body.number!.trim(),
            body.reason!.trim(),
            taxable,
            cgst,
            sgst,
            igst,
            body.amountMinor,
          req.principal.userId,
          ],
        );
        return created.rows[0];
      });
    } catch (error) {
      duplicate(error, "Credit note number already exists");
    }
  }

  @Get("finance/credit-notes")
  async creditNotes(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT c.id,c.number,c.reason,c.total_minor,c.issued_at,i.number AS invoice_number,p.name AS customer,i.currency
       FROM finance.credit_notes c JOIN finance.invoices i ON i.organization_id=c.organization_id AND i.id=c.invoice_id
       JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
       WHERE c.organization_id=$1 AND c.status='issued' AND ${branchScope(req,"c",2)} ORDER BY c.issued_at DESC`,
        [req.principal.organizationId,selectedBranch(req)],
      )
    ).rows;
  }

  @Get("finance/reports/gst")
  async gstReport(
    @Req() req: AuthedRequest,
    @QueryParam("from") from: string,
    @QueryParam("to") to: string,
  ) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(from || "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(to || "") ||
      from > to
    )
      throw new BadRequestException("Enter a valid report date range");
    return (
      await query(
        `SELECT 'invoice' AS document_type,i.number,p.name AS customer,p.gstin AS customer_gstin,i.issued_at::date AS invoice_date,i.due_at,
        i.currency,i.taxable_minor,i.cgst_rate_bps,i.cgst_minor,i.sgst_rate_bps,i.sgst_minor,i.igst_rate_bps,i.igst_minor,
        i.total_minor,i.paid_minor,i.status,i.reverse_charge,i.sac_code
       FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
      WHERE i.organization_id=$1 AND i.status NOT IN ('draft','void') AND i.issued_at >= $2::date AND i.issued_at < ($3::date + interval '1 day') AND ${branchScope(req,"i",4)}
       UNION ALL
       SELECT 'credit_note',c.number,p.name,p.gstin,c.issued_at::date,i.due_at,i.currency,-c.taxable_minor,i.cgst_rate_bps,-c.cgst_minor,
        i.sgst_rate_bps,-c.sgst_minor,i.igst_rate_bps,-c.igst_minor,-c.total_minor,0,'credited',i.reverse_charge,i.sac_code
       FROM finance.credit_notes c JOIN finance.invoices i ON i.organization_id=c.organization_id AND i.id=c.invoice_id
       JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
       WHERE c.organization_id=$1 AND c.status='issued' AND c.issued_at >= $2::date AND c.issued_at < ($3::date + interval '1 day') AND ${branchScope(req,"c",4)}
       ORDER BY invoice_date,number`,
        [req.principal.organizationId, from, to, selectedBranch(req)],
      )
    ).rows;
  }

  @Get("finance/recurring")
  async recurring(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT r.*,p.name AS customer FROM finance.recurring_invoices r
       JOIN core.parties p ON p.organization_id=r.organization_id AND p.id=r.customer_id
       WHERE r.organization_id=$1 ORDER BY r.active DESC,r.next_invoice_date`,
        [req.principal.organizationId],
      )
    ).rows;
  }

  @Post("finance/recurring")
  async createRecurring(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      customerId?: string;
      name?: string;
      frequency?: string;
      nextInvoiceDate?: string;
      dueDays?: number;
      invoiceNumberPrefix?: string;
      currency?: string;
      sacCode?: string;
      reverseCharge?: boolean;
      discountMinor?: number;
      cgstRateBps?: number;
      sgstRateBps?: number;
      igstRateBps?: number;
      lines?: {
        description?: string;
        quantity?: number;
        unitPriceMinor?: number;
      }[];
    },
  ) {
    if (
      !uuid(body.customerId) ||
      !validText(body.name, 100) ||
      !["monthly", "yearly"].includes(body.frequency || "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.nextInvoiceDate || "") ||
      !Number.isInteger(body.dueDays) ||
      (body.dueDays ?? -1) < 0 ||
      (body.dueDays ?? 400) > 365 ||
      !validText(body.invoiceNumberPrefix, 30) ||
      !/^[A-Z]{3}$/.test(body.currency || "") ||
      (body.discountMinor !== undefined && !money(body.discountMinor)) ||
      (body.cgstRateBps !== undefined && !taxRate(body.cgstRateBps)) ||
      (body.sgstRateBps !== undefined && !taxRate(body.sgstRateBps)) ||
      (body.igstRateBps !== undefined && !taxRate(body.igstRateBps)) ||
      !Array.isArray(body.lines) ||
      body.lines.length === 0 ||
      body.lines.length > 100 ||
      body.lines.some(
        (line) =>
          !validText(line.description, 500) ||
          !Number.isSafeInteger(line.quantity) ||
          (line.quantity ?? 0) < 1 ||
          !money(line.unitPriceMinor),
      )
    )
      throw new BadRequestException(
        "Complete the recurring invoice details with a valid customer, cadence and line items",
      );
    if (
      body.reverseCharge !== undefined &&
      typeof body.reverseCharge !== "boolean"
    )
      throw new BadRequestException("Invalid reverse charge selection");
    if ((body.cgstRateBps || 0) > 0 && (body.sgstRateBps || 0) === 0)
      throw new BadRequestException("Enter both CGST and SGST rates");
    if (
      (body.igstRateBps || 0) > 0 &&
      ((body.cgstRateBps || 0) > 0 || (body.sgstRateBps || 0) > 0)
    )
      throw new BadRequestException(
        "Use IGST or CGST and SGST, not both tax methods",
      );
    const subtotal = body.lines!.reduce(
      (sum, line) => sum + line.quantity! * line.unitPriceMinor!,
      0,
    );
    if (
      !Number.isSafeInteger(subtotal) ||
      subtotal <= (body.discountMinor ?? 0)
    )
      throw new BadRequestException(
        "Discount must be less than the line item subtotal",
      );
    const party = await query(
      "SELECT 1 FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",
      [req.principal.organizationId, body.customerId],
    );
    if (!party.rowCount) throw new BadRequestException("Customer not found");
    const result = await query(
      `INSERT INTO finance.recurring_invoices(organization_id,customer_id,name,frequency,next_invoice_date,due_days,invoice_number_prefix,currency,sac_code,reverse_charge,discount_minor,cgst_rate_bps,sgst_rate_bps,igst_rate_bps,lines)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb) RETURNING *`,
      [
        req.principal.organizationId,
        body.customerId,
        body.name!.trim(),
        body.frequency,
        body.nextInvoiceDate,
        body.dueDays,
        body.invoiceNumberPrefix!.trim(),
        body.currency,
        body.sacCode?.trim() || null,
        body.reverseCharge ?? false,
        body.discountMinor ?? 0,
        body.cgstRateBps ?? 0,
        body.sgstRateBps ?? 0,
        body.igstRateBps ?? 0,
        JSON.stringify(body.lines),
      ],
    );
    return result.rows[0];
  }

  @Post("finance/recurring/run-due")
  async runDueRecurring(@Req() req: AuthedRequest) {
    const due = await query<{ id: string }>(
      "SELECT id FROM finance.recurring_invoices WHERE organization_id=$1 AND active=true AND next_invoice_date<=CURRENT_DATE ORDER BY next_invoice_date",
      [req.principal.organizationId],
    );
    const created: { id: string; number: string }[] = [];
    for (const schedule of due.rows) {
      for (let cycle = 0; cycle < 24; cycle += 1) {
        const result = await transaction(async (client) => {
          const found = await client.query<any>(
            "SELECT * FROM finance.recurring_invoices WHERE organization_id=$1 AND id=$2 AND active=true AND next_invoice_date<=CURRENT_DATE FOR UPDATE SKIP LOCKED",
            [req.principal.organizationId, schedule.id],
          );
          const item = found.rows[0];
          if (!item) return null;
          const nextNumber = Number(item.next_number);
          const number = `${item.invoice_number_prefix}${String(nextNumber).padStart(4, "0")}`;
          const lines = Array.isArray(item.lines)
            ? item.lines
            : JSON.parse(item.lines);
          const subtotal = lines.reduce(
            (sum: number, line: any) =>
              sum + Number(line.quantity) * Number(line.unitPriceMinor),
            0,
          );
          const discount = Number(item.discount_minor);
          if (!Number.isSafeInteger(subtotal) || subtotal <= discount)
            throw new BadRequestException(
              `Recurring template ${item.name} has an invalid total`,
            );
          const taxable = subtotal - discount;
          const cgst = taxAmount(taxable, Number(item.cgst_rate_bps));
          const sgst = taxAmount(taxable, Number(item.sgst_rate_bps));
          const igst = taxAmount(taxable, Number(item.igst_rate_bps || 0));
          const total = taxable + cgst + sgst + igst;
          const invoice = await client.query<{ id: string }>(
            `INSERT INTO finance.invoices(organization_id,customer_id,number,currency,due_at,billing_period,sac_code,reverse_charge,discount_minor,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,total_minor)
           VALUES($1,$2,$3,$4,($5::date + $6::int),substring($5,1,7),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
            [
              item.organization_id,
              item.customer_id,
              number,
              item.currency,
              item.next_invoice_date,
              item.due_days,
              item.sac_code,
              item.reverse_charge,
              discount,
              taxable,
              item.cgst_rate_bps,
              cgst,
              item.sgst_rate_bps,
              sgst,
              item.igst_rate_bps || 0,
              igst,
              total,
            ],
          );
          for (const line of lines)
            await client.query(
              "INSERT INTO finance.invoice_lines(organization_id,invoice_id,description,quantity,unit_price_minor) VALUES($1,$2,$3,$4,$5)",
              [
                item.organization_id,
                invoice.rows[0].id,
                line.description,
                line.quantity,
                line.unitPriceMinor,
              ],
            );
          const nextDate = addMonths(
            String(item.next_invoice_date).slice(0, 10),
            item.frequency === "yearly" ? 12 : 1,
          );
          await client.query(
            "UPDATE finance.recurring_invoices SET next_invoice_date=$3,next_number=next_number+1 WHERE organization_id=$1 AND id=$2",
            [item.organization_id, item.id, nextDate],
          );
          return { id: invoice.rows[0].id, number };
        });
        if (!result) break;
        created.push(result);
      }
    }
    return { created };
  }

  @Post("finance/recurring/:id/toggle")
  async toggleRecurring(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid schedule ID");
    const result = await query(
      "UPDATE finance.recurring_invoices SET active=NOT active WHERE organization_id=$1 AND id=$2 RETURNING id,active",
      [req.principal.organizationId, id],
    );
    if (!result.rowCount)
      throw new NotFoundException("Recurring schedule not found");
    return result.rows[0];
  }

  @Post("finance/invoices/:id/issue")
  async issue(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    const org = req.principal.organizationId;
    return transaction(async (client) => {
      const found = await client.query<{
        id: string;
        number: string;
        status: string;
      }>(
        "SELECT id,number,status FROM finance.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE",
        [org, id],
      );
      const invoice = found.rows[0];
      if (!invoice || invoice.status !== "draft")
        throw new ConflictException("Invoice is missing or is not a draft");
      const linkedProducts = await client.query<{
        product_id: string;
        sku: string;
        name: string;
        quantity: number;
      }>(
        `SELECT l.product_id,p.sku,p.name,SUM(l.quantity)::integer AS quantity
         FROM finance.invoice_lines l
         JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id
         WHERE l.organization_id=$1 AND l.invoice_id=$2 AND l.product_id IS NOT NULL
         GROUP BY l.product_id,p.sku,p.name
         ORDER BY l.product_id`,
        [org, id],
      );
      const setting = await client.query<{ allow_negative_stock: boolean }>(
        "SELECT allow_negative_stock FROM core.organizations WHERE id=$1",
        [org],
      );
      const allowNegative = setting.rows[0]?.allow_negative_stock ?? false;
      const productIds = linkedProducts.rows.map((line) => line.product_id);
      const locked = productIds.length
        ? await client.query<{ id: string; is_active: boolean }>(
            "SELECT id,is_active FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",
            [org, productIds],
          )
        : { rows: [], rowCount: 0 };
      const productMap = new Map(locked.rows.map((product) => [product.id, product]));
      for (const line of linkedProducts.rows) {
        const product = productMap.get(line.product_id);
        if (!product || !product.is_active)
          throw new ConflictException(`Product ${line.sku} is missing or inactive.`);
        const balance = await client.query<{ stock: number }>(
        "SELECT COALESCE(SUM(quantity_delta),0)::integer AS stock FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2 AND branch_id=$3",
          [org, line.product_id, req.principal.branchId],
        );
        const reservation = await client.query<{ reserved: number }>(
          `SELECT COALESCE(SUM(r.quantity_reserved),0)::integer reserved
           FROM inventory.stock_reservations r JOIN finance.sales_orders so
             ON so.organization_id=r.organization_id AND so.id=r.sales_order_id
           WHERE r.organization_id=$1 AND r.product_id=$2 AND r.branch_id=$3 AND so.status IN('confirmed','partially_invoiced','on_hold')`,
          [org,line.product_id,req.principal.branchId],
        );
        const available = balance.rows[0].stock - reservation.rows[0].reserved;
        if (!allowNegative && available < line.quantity)
          throw new ConflictException(
            `Not enough unreserved stock for ${line.name} (${line.sku}). Available: ${available}; required: ${line.quantity}. Stock reserved for confirmed sales orders is protected.`,
          );
      }
      for (const line of linkedProducts.rows)
        await recordStockMovement(client, {
          organizationId: org,
          branchId: req.principal.branchId,
          productId: line.product_id,
          quantityDelta: -line.quantity,
          movementType: "sale",
          reason: `Invoice ${invoice.number} issued`,
          userId: req.principal.userId,
          referenceType: "invoice",
          referenceId: id,
        });
      if (productIds.length)
        await client.query(
          "UPDATE inventory.products SET is_sample=false WHERE organization_id=$1 AND id=ANY($2::uuid[])",
          [org, productIds],
        );
      await client.query(
        `UPDATE core.organizations SET sample_data_loaded_at=CASE
           WHEN EXISTS(SELECT 1 FROM inventory.products WHERE organization_id=$1 AND is_sample=true)
           THEN sample_data_loaded_at ELSE NULL END WHERE id=$1`,
        [org],
      );
      const updated = await client.query(
        "UPDATE finance.invoices SET status='issued',issued_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id,status,issued_at",
        [org, id],
      );
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'invoice_issued','invoice',$3,$4)",[org,req.principal.userId,id,JSON.stringify({number:invoice.number})]);
      return updated.rows[0];
    });
  }

  @Post("finance/invoices/:id/cancel")
  async cancelInvoice(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    if (!req.principal.canDeleteInvoices) throw new (require("@nestjs/common").ForbiddenException)("You do not have permission to cancel invoices.");
    const org = req.principal.organizationId;
    return transaction(async (client) => {
      const found = await client.query<{ id: string; number: string; status: string; paid_minor: string; sales_order_id: string | null; branch_id: string }>(
        "SELECT id,number,status,paid_minor,sales_order_id,branch_id FROM finance.invoices WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",
        [org, id, req.principal.branchId],
      );
      const invoice = found.rows[0];
      if (!invoice) throw new NotFoundException("Invoice not found");
      if (invoice.status === "void") return { id, status: "void", alreadyCancelled: true };
      if (invoice.status === "paid" || Number(invoice.paid_minor) > 0)
        throw new ConflictException("An invoice with recorded payments cannot be cancelled. Record a credit note or refund first.");
      const existingCredits = await client.query(
        "SELECT 1 FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2 AND status='issued' LIMIT 1",
        [org, id],
      );
      if (existingCredits.rowCount)
        throw new ConflictException("An invoice with credit notes cannot be cancelled. Review those adjustments first.");
      if (!["draft", "issued"].includes(invoice.status))
        throw new ConflictException("This invoice cannot be cancelled in its current state.");
      if (invoice.status === "issued") {
        const linkedProducts = await client.query<{ product_id: string; quantity: number }>(
          `SELECT product_id,SUM(quantity)::integer AS quantity FROM finance.invoice_lines
           WHERE organization_id=$1 AND invoice_id=$2 AND product_id IS NOT NULL
           GROUP BY product_id ORDER BY product_id`,
          [org, id],
        );
        const productIds = linkedProducts.rows.map((line) => line.product_id);
        if (productIds.length)
          await client.query(
            "SELECT id FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",
            [org, productIds],
          );
        for (const line of linkedProducts.rows)
          await recordStockMovement(client, {
            organizationId: org,
            branchId: invoice.branch_id,
            productId: line.product_id,
            quantityDelta: line.quantity,
            movementType: "invoice_cancel_reversal",
            reason: `Invoice ${invoice.number} cancelled: return stock`,
            userId: req.principal.userId,
            referenceType: "invoice",
            referenceId: id,
          });
        if (invoice.sales_order_id) {
          const orderedLines = await client.query<{ sales_order_line_id:string; quantity:number }>(
            "SELECT sales_order_line_id,SUM(quantity)::integer quantity FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2 AND sales_order_line_id IS NOT NULL GROUP BY sales_order_line_id ORDER BY sales_order_line_id",
            [org,id],
          );
          for (const line of orderedLines.rows) {
            const updatedLine = await client.query<{ product_id:string|null; quantity:number; invoiced_quantity:number }>(
              "UPDATE finance.sales_order_lines SET invoiced_quantity=GREATEST(invoiced_quantity-$3,0) WHERE organization_id=$1 AND id=$2 RETURNING product_id,quantity,invoiced_quantity",
              [org,line.sales_order_line_id,line.quantity],
            );
            const order = await client.query<{ status:string }>("SELECT status FROM finance.sales_orders WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org,invoice.sales_order_id]);
            if (order.rows[0]?.status !== "cancelled") {
              const current = await client.query<{ quantity_reserved:number }>("SELECT quantity_reserved FROM inventory.stock_reservations WHERE organization_id=$1 AND sales_order_line_id=$2 FOR UPDATE",[org,line.sales_order_line_id]);
              const oldReserved=current.rows[0]?.quantity_reserved||0;
              let reserve=0;
              if(updatedLine.rows[0].product_id){
                const stock=await client.query<{ stock:number }>("SELECT COALESCE(SUM(quantity_delta),0)::integer stock FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2 AND branch_id=$3",[org,updatedLine.rows[0].product_id,invoice.branch_id]);
                const other=await client.query<{ reserved:number }>("SELECT COALESCE(SUM(quantity_reserved),0)::integer reserved FROM inventory.stock_reservations WHERE organization_id=$1 AND product_id=$2 AND branch_id=$4 AND sales_order_line_id<>$3",[org,updatedLine.rows[0].product_id,line.sales_order_line_id,invoice.branch_id]);
                reserve=Math.min(Math.max(0,updatedLine.rows[0].quantity-updatedLine.rows[0].invoiced_quantity),Math.max(0,Number(stock.rows[0].stock)-Number(other.rows[0].reserved)));
              }
              await client.query("UPDATE inventory.stock_reservations SET quantity_reserved=$3,quantity_shortfall=GREATEST(quantity_shortfall-GREATEST($3-quantity_reserved,0),0),updated_at=now() WHERE organization_id=$1 AND sales_order_line_id=$2",[org,line.sales_order_line_id,reserve]);
            }
          }
          const remaining=await client.query<{ pending:number }>("SELECT COALESCE(SUM(GREATEST(quantity-invoiced_quantity,0)),0)::integer pending FROM finance.sales_order_lines WHERE organization_id=$1 AND sales_order_id=$2",[org,invoice.sales_order_id]);
          await client.query("UPDATE finance.sales_orders SET status=CASE WHEN $3=0 THEN 'fully_invoiced' WHEN EXISTS(SELECT 1 FROM finance.invoice_lines l JOIN finance.invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id WHERE i.organization_id=$1 AND i.sales_order_id=$2 AND i.id<>$4 AND i.status IN('issued','paid')) THEN 'partially_invoiced' ELSE 'confirmed' END,updated_at=now() WHERE organization_id=$1 AND id=$2 AND status<>'cancelled'",[org,invoice.sales_order_id,remaining.rows[0].pending,id]);
        }
      }
      const cancelled = await client.query(
        "UPDATE finance.invoices SET status='void' WHERE organization_id=$1 AND id=$2 RETURNING id,status",
        [org, id],
      );
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'invoice_cancelled','invoice',$3,$4)",[org,req.principal.userId,id,JSON.stringify({number:invoice.number})]);
      return { ...cancelled.rows[0], alreadyCancelled: false };
    });
  }

  @Post("finance/invoices/:id/payments")
  async pay(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: { amountMinor?: number; reference?: string; paymentMode?: string },
  ) {
    const mode = body.paymentMode ?? "other";
    if (
      !uuid(id) ||
      !money(body.amountMinor) ||
      body.amountMinor === 0 ||
      !validText(body.reference, 100) ||
      !["cash", "upi", "bank_transfer", "card", "other"].includes(mode)
    )
      throw new BadRequestException(
        "Valid invoice ID, positive amount, payment mode and reference required",
      );
    const org = req.principal.organizationId;
    try {
      return await transaction(async (client) => {
        const found = await client.query<{
          status: string;
          total_minor: string;
          paid_minor: string;
          credited_minor: string;
        }>(
          "SELECT i.status,i.total_minor,i.paid_minor,COALESCE(c.credited_minor,0)::text AS credited_minor FROM finance.invoices i LEFT JOIN (SELECT invoice_id,SUM(total_minor) AS credited_minor FROM finance.credit_notes WHERE organization_id=$1 AND status='issued' GROUP BY invoice_id) c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.id=$2 FOR UPDATE OF i",
          [org, id],
        );
        const invoice = found.rows[0];
        if (!invoice) throw new NotFoundException("Invoice not found");
        if (
          invoice.status !== "issued" ||
          BigInt(invoice.paid_minor) + BigInt(body.amountMinor!) >
            BigInt(invoice.total_minor) - BigInt(invoice.credited_minor)
        ) {
          throw new ConflictException("Invoice is not payable for that amount");
        }
        const payment = await client.query(
          "INSERT INTO finance.payments(organization_id,invoice_id,amount_minor,reference,payment_mode) VALUES($1,$2,$3,$4,$5) RETURNING id,amount_minor,reference,payment_mode,received_at",
          [org, id, body.amountMinor, body.reference!.trim(), mode],
        );
        const updated = await client.query(
          "UPDATE finance.invoices SET paid_minor=paid_minor+$3,status=CASE WHEN paid_minor+$3=total_minor THEN 'paid' ELSE 'issued' END WHERE organization_id=$1 AND id=$2 RETURNING status,paid_minor",
          [org, id, body.amountMinor],
        );
        await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'invoice_payment_recorded','payment',$3,$4)",[org,req.principal.userId,payment.rows[0].id,JSON.stringify({invoiceId:id,amountMinor:body.amountMinor,mode})]);
        return { payment: payment.rows[0], invoice: updated.rows[0] };
      });
    } catch (error) {
      duplicate(error, "Payment reference already used for this invoice");
    }
  }
}

@Controller("public/invoices")
export class PublicInvoiceController {
  @Get(":token")
  async sharedInvoice(@Param("token") token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundException("Shared invoice not found or expired.");
    const hash = createHash("sha256").update(token).digest("hex");
    const invoice = (await query(
      `SELECT i.id,i.number,i.status,i.currency,i.issued_at,i.due_at,i.total_minor,i.paid_minor,
        i.taxable_minor,i.cgst_rate_bps,i.cgst_minor,i.sgst_rate_bps,i.sgst_minor,i.igst_rate_bps,i.igst_minor,
        i.discount_minor,i.supply_type,i.place_of_supply_state,i.round_off_minor,i.total_words,
        o.name AS organization_name,o.trade_name AS organization_trade_name,b.name AS organization_branch_name,
        COALESCE(NULLIF(b.gstin,''),o.gstin) AS organization_gstin,
        o.billing_email AS organization_email,COALESCE(NULLIF(b.phone,''),o.phone_e164) AS organization_phone,
        COALESCE(NULLIF(b.address,''),o.address_line1) AS organization_address_line1,o.address_line2 AS organization_address_line2,
        o.city AS organization_city,COALESCE(NULLIF(b.state,''),o.state) AS organization_state,o.postal_code AS organization_postal_code,
        p.name AS customer_name,p.gstin AS customer_gstin,p.email AS customer_email,
        p.address_line1 AS customer_address_line1,p.address_line2 AS customer_address_line2,
        p.city AS customer_city,p.state AS customer_state,p.postal_code AS customer_postal_code
       FROM finance.invoices i JOIN core.organizations o ON o.id=i.organization_id
       JOIN core.branches b ON b.organization_id=i.organization_id AND b.id=i.branch_id
       JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
       WHERE i.public_share_token_hash=$1 AND i.public_share_expires_at>now() AND i.status IN ('issued','paid')`,
      [hash],
    )).rows[0];
    if (!invoice) throw new NotFoundException("Shared invoice not found or expired.");
    const lines = (await query(
      `SELECT description,quantity,unit_price_minor,hsn_code,gst_rate_bps,taxable_minor,
        cgst_minor,sgst_minor,igst_minor,line_total_minor FROM finance.invoice_lines
       WHERE organization_id=(SELECT organization_id FROM finance.invoices WHERE id=$1) AND invoice_id=$1 ORDER BY id`,
      [invoice.id],
    )).rows;
    return { ...invoice, lines };
  }
}
