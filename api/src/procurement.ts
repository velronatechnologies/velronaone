import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { calculateGstInvoice, GstLineInput } from "./gst";
import { currentStock, recordStockMovement } from "./stock";

const text = (value: unknown, max = 160): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const money = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const requireCosts=(req:AuthedRequest)=>{if(!req.principal.canViewCost)throw new (require("@nestjs/common").ForbiddenException)("Purchase and supplier balance details require purchase-price permission.");};

@Controller()
@UseGuards(AuthGuard)
export class ProcurementController {
  @Get("purchases")
  async purchases(@Req() req: AuthedRequest) {
    requireCosts(req);
    return (await query(
      `SELECT x.id,x.number,x.status,x.currency,x.purchase_date,x.total_minor,x.taxable_minor,
        x.cgst_minor,x.sgst_minor,x.igst_minor,p.name AS supplier_name,
        COUNT(l.id)::integer AS line_count
       FROM finance.purchases x JOIN core.parties p ON p.organization_id=x.organization_id AND p.id=x.supplier_id
       LEFT JOIN finance.purchase_lines l ON l.organization_id=x.organization_id AND l.purchase_id=x.id
       WHERE x.organization_id=$1 GROUP BY x.id,p.name ORDER BY x.purchase_date DESC,x.created_at DESC`,
      [req.principal.organizationId],
    )).rows;
  }

  @Get("purchases/:id")
  async purchase(@Req() req: AuthedRequest, @Param("id") id: string) {
    requireCosts(req);
    if (!uuid(id)) throw new BadRequestException("Invalid purchase ID.");
    const org = req.principal.organizationId;
    const header = (await query(
      `SELECT x.*,p.name AS supplier_name,p.gstin AS supplier_gstin
       FROM finance.purchases x JOIN core.parties p ON p.organization_id=x.organization_id AND p.id=x.supplier_id
       WHERE x.organization_id=$1 AND x.id=$2`, [org,id],
    )).rows[0];
    if (!header) throw new NotFoundException("Purchase not found.");
    const lines = (await query(
      "SELECT product_id,description,hsn_code,quantity,unit_price_minor,gst_rate_bps,taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor FROM finance.purchase_lines WHERE organization_id=$1 AND purchase_id=$2 ORDER BY id",
      [org,id],
    )).rows;
    return { ...header, lines };
  }

  @Post("purchases")
  async createPurchase(
    @Req() req: AuthedRequest,
    @Body() body: {
      supplierId?: string; number?: string; purchaseDate?: string; currency?: string; discountMinor?: number;
      lines?: { productId?: string; quantity?: number; unitPriceMinor?: number; gstRateBps?: number }[];
    },
  ) {
    requireCosts(req);
    if (!uuid(body.supplierId) || !text(body.number, 40) || !/^\d{4}-\d{2}-\d{2}$/.test(body.purchaseDate || "") || !/^[A-Z]{3}$/.test(body.currency || "INR") ||
        (body.discountMinor !== undefined && !money(body.discountMinor)) || !Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100 ||
        body.lines.some((line) => !uuid(line.productId) || !Number.isSafeInteger(line.quantity) || (line.quantity || 0) < 1 || !money(line.unitPriceMinor) ||
          (line.gstRateBps !== undefined && (!Number.isSafeInteger(line.gstRateBps) || line.gstRateBps < 0 || line.gstRateBps > 10000))))
      throw new BadRequestException("Enter a supplier, purchase number, date, currency and valid product lines.");

    const org = req.principal.organizationId;
    const discountMinor = body.discountMinor ?? 0;
    return transaction(async (client) => {
      const context = await client.query<{
        supplier_name: string; supplier_gstin: string | null; supplier_state: string | null;
        organization_gstin: string | null; organization_state: string | null;
      }>(
        `SELECT s.name AS supplier_name,s.gstin AS supplier_gstin,s.state AS supplier_state,
                o.gstin AS organization_gstin,o.state AS organization_state
         FROM core.parties s JOIN core.organizations o ON o.id=s.organization_id
         WHERE s.organization_id=$1 AND s.id=$2 AND s.kind='vendor'`, [org,body.supplierId],
      );
      if (!context.rowCount) throw new NotFoundException("Supplier not found in this workspace.");
      const productIds = [...new Set(body.lines!.map((line) => line.productId!))].sort();
      const found = await client.query<{ id: string; name: string; sku: string; hsn_code: string | null; gst_rate_bps: number; cost_price_minor: string; is_active: boolean }>(
        "SELECT id,name,sku,hsn_code,gst_rate_bps,cost_price_minor,is_active FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE", [org,productIds],
      );
      const products = new Map(found.rows.map((product) => [product.id,product]));
      if (products.size !== productIds.length || found.rows.some((product) => !product.is_active))
        throw new BadRequestException("Every purchase line must use an active product from this workspace.");

      const gstLines: GstLineInput[] = body.lines!.map((line) => {
        const product = products.get(line.productId!)!;
        return { description: product.name, productId: product.id, quantity: line.quantity!, unitPriceMinor: line.unitPriceMinor!, hsnCode: product.hsn_code, gstRateBps: line.gstRateBps ?? product.gst_rate_bps };
      });
      let totals;
      try {
        totals = calculateGstInvoice({ lines: gstLines, discountMinor, currency: body.currency || "INR",
          companyGstin: context.rows[0].supplier_gstin, companyState: context.rows[0].supplier_state,
          customerGstin: context.rows[0].organization_gstin, customerState: context.rows[0].organization_state });
      } catch (error) {
        throw new BadRequestException(error instanceof Error ? error.message : "Invalid purchase totals.");
      }
      const created = await client.query<{ id: string }>(
        `INSERT INTO finance.purchases(organization_id,supplier_id,number,currency,purchase_date,subtotal_minor,discount_minor,taxable_minor,cgst_minor,sgst_minor,igst_minor,round_off_minor,total_minor,supply_type,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [org,body.supplierId,body.number!.trim(),body.currency || "INR",body.purchaseDate,totals.subtotalMinor,discountMinor,totals.taxableMinor,totals.cgstMinor,totals.sgstMinor,totals.igstMinor,totals.roundOffMinor,totals.totalMinor,totals.supplyType,req.principal.userId],
      );
      const purchaseId = created.rows[0].id;
      const quantityByProduct = new Map<string,number>();
      for (let index=0; index<body.lines!.length; index++) {
        const source = body.lines![index];
        const line = totals.lines[index];
        await client.query(
          `INSERT INTO finance.purchase_lines(organization_id,purchase_id,product_id,description,hsn_code,quantity,unit_price_minor,gst_rate_bps,taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [org,purchaseId,source.productId,products.get(source.productId!)!.name,line.hsnCode,source.quantity,source.unitPriceMinor,line.gstRateBps,line.taxableMinor,line.cgstMinor,line.sgstMinor,line.igstMinor,line.lineTotalMinor],
        );
        quantityByProduct.set(source.productId!, (quantityByProduct.get(source.productId!) || 0) + source.quantity!);
      }
      for (const productId of productIds) {
        const quantity = quantityByProduct.get(productId) || 0;
        await recordStockMovement(client, { organizationId: org, productId, quantityDelta: quantity,
          movementType: "purchase", reason: `Purchase ${body.number!.trim()} received`, userId: req.principal.userId,
          referenceType: "purchase", referenceId: purchaseId });
        const product = products.get(productId)!;
        const previousStock = await currentStock(client,org,productId) - quantity;
        const weightedCost = previousStock > 0
          ? Math.round((previousStock * Number(product.cost_price_minor) + body.lines!.filter((line) => line.productId === productId).reduce((sum,line) => sum + line.quantity! * line.unitPriceMinor!,0)) / (previousStock + quantity))
          : Math.round(body.lines!.filter((line) => line.productId === productId).reduce((sum,line) => sum + line.quantity! * line.unitPriceMinor!,0) / quantity);
        await client.query("UPDATE inventory.products SET cost_price_minor=$3 WHERE organization_id=$1 AND id=$2", [org,productId,weightedCost]);
      }
      return { id: purchaseId, number: body.number!.trim(), status: "posted", ...totals };
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === "23505") throw new ConflictException("Purchase number already exists in this workspace.");
      throw error;
    });
  }

  @Get("suppliers/:id/ledger")
  async supplierLedger(@Req() req: AuthedRequest, @Param("id") id: string) {
    requireCosts(req);
    if (!uuid(id)) throw new BadRequestException("Invalid supplier ID.");
    const org = req.principal.organizationId;
    const supplier = (await query<{ id: string; name: string; opening_balance_minor: string }>(
      "SELECT id,name,opening_balance_minor FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='vendor'", [org,id],
    )).rows[0];
    if (!supplier) throw new NotFoundException("Supplier not found.");
    const purchases = await query(
      "SELECT id,number,purchase_date AS date,total_minor AS amount_minor,'purchase' AS type FROM finance.purchases WHERE organization_id=$1 AND supplier_id=$2 AND status='posted'", [org,id],
    );
    const payments = await query(
      "SELECT id,reference,paid_at AS date,amount_minor,'payment' AS type,payment_mode FROM finance.supplier_payments WHERE organization_id=$1 AND supplier_id=$2", [org,id],
    );
    const purchased = purchases.rows.reduce((sum,row) => sum + Number(row.amount_minor),0);
    const paid = payments.rows.reduce((sum,row) => sum + Number(row.amount_minor),0);
    return { supplier, opening_balance_minor: supplier.opening_balance_minor, purchases_minor: purchased, payments_minor: paid,
      pending_minor: Number(supplier.opening_balance_minor) + purchased - paid,
      entries: [...purchases.rows,...payments.rows].sort((a,b) => String(b.date).localeCompare(String(a.date))) };
  }

  @Get("supplier-payments")
  async supplierPayments(@Req() req: AuthedRequest, @Query("supplierId") supplierId?: string) {
    requireCosts(req);
    if (supplierId && !uuid(supplierId)) throw new BadRequestException("Invalid supplier ID.");
    return (await query(
      `SELECT sp.id,sp.supplier_id,p.name AS supplier_name,sp.amount_minor,sp.payment_mode,sp.reference,sp.paid_at,sp.created_at
       FROM finance.supplier_payments sp JOIN core.parties p ON p.organization_id=sp.organization_id AND p.id=sp.supplier_id
       WHERE sp.organization_id=$1 AND ($2::uuid IS NULL OR sp.supplier_id=$2) ORDER BY sp.paid_at DESC,sp.created_at DESC`,
      [req.principal.organizationId,supplierId || null],
    )).rows;
  }

  @Post("supplier-payments")
  async createSupplierPayment(@Req() req: AuthedRequest, @Body() body: { supplierId?: string; amountMinor?: number; paymentMode?: string; reference?: string; paidAt?: string }) {
    requireCosts(req);
    if (!uuid(body.supplierId) || !Number.isSafeInteger(body.amountMinor) || (body.amountMinor || 0) < 1 || !["cash","upi","bank_transfer"].includes(body.paymentMode || "") || !text(body.reference,100) || !/^\d{4}-\d{2}-\d{2}$/.test(body.paidAt || ""))
      throw new BadRequestException("Enter a supplier, positive amount, cash/UPI/bank mode, reference and valid payment date.");
    const result = await query(
      `INSERT INTO finance.supplier_payments(organization_id,supplier_id,amount_minor,payment_mode,reference,paid_at,created_by)
       SELECT $1,p.id,$3,$4,$5,$6,$7 FROM core.parties p WHERE p.organization_id=$1 AND p.id=$2 AND p.kind='vendor'
       RETURNING id,supplier_id,amount_minor,payment_mode,reference,paid_at`,
      [req.principal.organizationId,body.supplierId,body.amountMinor,body.paymentMode,body.reference!.trim(),body.paidAt,req.principal.userId],
    );
    if (!result.rowCount) throw new NotFoundException("Supplier not found in this workspace.");
    return result.rows[0];
  }
}
