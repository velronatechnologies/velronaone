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
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { recordStockMovement } from "./stock";

const validText = (value: unknown, max = 160): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const wholeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const duplicate = (error: unknown): never => {
  if ((error as { code?: string }).code === "23505")
    throw new ConflictException((error as { constraint?: string }).constraint?.includes("barcode") ? "Barcode already exists in this workspace" : "SKU already exists in this workspace");
  throw error;
};

@Controller()
@UseGuards(AuthGuard)
export class InventoryController {
  @Get("inventory/settings")
  async settings(@Req() req: AuthedRequest) {
    const result = await query(
      "SELECT allow_negative_stock,sample_data_loaded_at FROM core.organizations WHERE id=$1",
      [req.principal.organizationId],
    );
    if (!result.rowCount) throw new NotFoundException("Workspace not found");
    return result.rows[0];
  }

  @Patch("inventory/settings")
  async updateSettings(
    @Req() req: AuthedRequest,
    @Body() body: { allowNegativeStock?: boolean },
  ) {
    if (typeof body.allowNegativeStock !== "boolean")
      throw new BadRequestException("Choose whether this workspace can use negative stock.");
    const result = await query(
      "UPDATE core.organizations SET allow_negative_stock=$2 WHERE id=$1 RETURNING allow_negative_stock,sample_data_loaded_at",
      [req.principal.organizationId, body.allowNegativeStock],
    );
    if (!result.rowCount) throw new NotFoundException("Workspace not found");
    await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'workspace_settings_changed','organization',$3)",[req.principal.organizationId,req.principal.userId,JSON.stringify({allowNegativeStock:body.allowNegativeStock})]);
    return result.rows[0];
  }

  @Get("inventory/products")
  async products(@Req() req: AuthedRequest) {
    const rows=(
      await query(
        `SELECT p.id,p.sku,p.barcode,p.name,p.category,p.hsn_code,p.gst_rate_bps,p.unit,
          p.sale_price_minor,${req.principal.canViewCost ? "p.cost_price_minor," : ""}p.reorder_level,p.opening_stock,
          p.is_active,p.is_sample,p.created_at,
          COALESCE(SUM(m.quantity_delta),0)::integer AS stock_on_hand,
          COALESCE((SELECT SUM(r.quantity_reserved) FROM inventory.stock_reservations r JOIN finance.sales_orders so ON so.organization_id=r.organization_id AND so.id=r.sales_order_id WHERE r.organization_id=p.organization_id AND r.product_id=p.id AND ($2::uuid IS NULL OR r.branch_id=$2) AND so.status IN('confirmed','partially_invoiced','on_hold')),0)::integer AS reserved_quantity,
          (COALESCE(SUM(m.quantity_delta),0)-COALESCE((SELECT SUM(r.quantity_reserved) FROM inventory.stock_reservations r JOIN finance.sales_orders so ON so.organization_id=r.organization_id AND so.id=r.sales_order_id WHERE r.organization_id=p.organization_id AND r.product_id=p.id AND ($2::uuid IS NULL OR r.branch_id=$2) AND so.status IN('confirmed','partially_invoiced','on_hold')),0))::integer AS available_stock,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('branch_id',bs.branch_id,'branch_name',b.name,'quantity_on_hand',bs.qty,'reserved_quantity',bs.reserved,'available_quantity',bs.qty-bs.reserved) ORDER BY b.name) FROM (SELECT m2.branch_id,COALESCE(SUM(m2.quantity_delta),0)::int qty,COALESCE((SELECT SUM(r2.quantity_reserved) FROM inventory.stock_reservations r2 WHERE r2.organization_id=p.organization_id AND r2.product_id=p.id AND r2.branch_id=m2.branch_id),0)::int reserved FROM inventory.stock_movements m2 WHERE m2.organization_id=p.organization_id AND m2.product_id=p.id AND m2.branch_id=ANY($3::uuid[]) GROUP BY m2.branch_id) bs JOIN core.branches b ON b.organization_id=p.organization_id AND b.id=bs.branch_id),'[]'::jsonb) AS branch_stock
         FROM inventory.products p
         LEFT JOIN inventory.stock_movements m ON m.organization_id=p.organization_id AND m.product_id=p.id AND ($2::uuid IS NULL OR m.branch_id=$2)
         WHERE p.organization_id=$1
         GROUP BY p.id
         ORDER BY p.is_active DESC,lower(p.name),p.sku`,
        [req.principal.organizationId,req.principal.branchId,req.principal.branchAccessIds],
      )
    ).rows;
    return req.principal.canViewCost?rows:rows.map(({cost_price_minor:_hidden,...product})=>product);
  }

  @Get("inventory/movements")
  async movements(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT m.id,m.product_id,m.movement_type,m.quantity_delta,m.stock_before,m.stock_after,
          m.reason,m.reference_type,m.reference_id,m.invoice_id,m.created_by,m.created_at,
          p.sku,p.name AS product_name,u.email AS created_by_email
         FROM inventory.stock_movements m
         JOIN inventory.products p ON p.organization_id=m.organization_id AND p.id=m.product_id
         LEFT JOIN core.users u ON u.id=m.created_by
         WHERE m.organization_id=$1 AND ($2::uuid IS NULL OR m.branch_id=$2)
         ORDER BY m.created_at DESC,m.id DESC
         LIMIT 200`,
        [req.principal.organizationId,req.principal.branchId],
      )
    ).rows;
  }

  @Post("inventory/products")
  async createProduct(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      sku?: string;
      barcode?: string;
      name?: string;
      category?: string;
      hsnCode?: string;
      gstRateBps?: number;
      unit?: string;
      salePriceMinor?: number;
      costPriceMinor?: number;
      reorderLevel?: number;
      openingStock?: number;
    },
  ) {
    const sku = body.sku?.trim().toUpperCase();
    const barcode = body.barcode?.trim() || null;
    const category = body.category?.trim() || null;
    const hsnCode = body.hsnCode?.trim().toUpperCase() || null;
    const salePrice = body.salePriceMinor ?? 0;
    const costPrice = body.costPriceMinor ?? 0;
    const reorderLevel = body.reorderLevel ?? 0;
    const openingStock = body.openingStock ?? 0;
    const gstRateBps = body.gstRateBps ?? 0;
    if (body.costPriceMinor !== undefined && !req.principal.canViewCost) throw new (require("@nestjs/common").ForbiddenException)("Purchase-price permission is required to enter product cost.");
    if (
      !validText(sku, 60) ||
      !/^[A-Z0-9][A-Z0-9._/-]*$/.test(sku) ||
      (barcode !== null && !/^[\x21-\x7E]{1,80}$/.test(barcode)) ||
      !validText(body.name) ||
      (category !== null && category.length > 100) ||
      (hsnCode !== null && !/^[A-Z0-9-]{2,20}$/.test(hsnCode)) ||
      !validText(body.unit ?? "pcs", 20) ||
      !wholeNumber(salePrice) ||
      !wholeNumber(costPrice) ||
      !wholeNumber(reorderLevel) ||
      !wholeNumber(openingStock) ||
      !wholeNumber(gstRateBps) ||
      gstRateBps > 10000 ||
      openingStock > 100000000
    )
      throw new BadRequestException(
        "Enter a valid SKU, product name, category, HSN, GST rate, unit and non-negative price and stock values",
      );
    try {
      return await transaction(async (client) => {
        const created = await client.query(
          `INSERT INTO inventory.products(
             organization_id,sku,barcode,name,category,hsn_code,gst_rate_bps,unit,
             sale_price_minor,cost_price_minor,reorder_level,opening_stock
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id,sku,barcode,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,
             cost_price_minor,reorder_level,opening_stock,is_active,is_sample,created_at`,
          [
            req.principal.organizationId,
            sku,
            barcode,
            body.name!.trim(),
            category,
            hsnCode,
            gstRateBps,
            (body.unit ?? "pcs").trim(),
            salePrice,
            costPrice,
            reorderLevel,
            openingStock,
          ],
        );
        const product = created.rows[0];
        if (openingStock > 0)
          await recordStockMovement(client, {
            organizationId: req.principal.organizationId,
            branchId: req.principal.branchId,
            productId: product.id,
            quantityDelta: openingStock,
            movementType: "opening",
            reason: "Opening stock",
            userId: req.principal.userId,
            referenceType: "product_opening",
            referenceId: product.id,
          });
        await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'product_created','product',$3,$4)",[req.principal.organizationId,req.principal.userId,product.id,JSON.stringify({sku,name:body.name,salePriceMinor:salePrice})]);
        const {cost_price_minor:_cost,...safeProduct}=product;
        return { ...safeProduct,...(req.principal.canViewCost?{cost_price_minor:product.cost_price_minor}:{}),stock_on_hand:openingStock };
      });
    } catch (error) {
      duplicate(error);
    }
  }

  @Patch("inventory/products/:id")
  async updateProduct(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      sku?: string;
      barcode?: string;
      name?: string;
      category?: string | null;
      hsnCode?: string | null;
      gstRateBps?: number;
      unit?: string;
      salePriceMinor?: number;
      costPriceMinor?: number;
      reorderLevel?: number;
      isActive?: boolean;
    },
  ) {
    if (!uuid(id)) throw new BadRequestException("Invalid product ID");
    const sku = body.sku?.trim().toUpperCase();
    const barcode = body.barcode?.trim();
    const name = body.name?.trim();
    const unit = body.unit?.trim();
    const category = body.category === undefined ? undefined : body.category?.trim() || null;
    const hsnCode = body.hsnCode === undefined ? undefined : body.hsnCode?.trim().toUpperCase() || null;
    if (body.costPriceMinor !== undefined && !req.principal.canViewCost) throw new (require("@nestjs/common").ForbiddenException)("Purchase-price permission is required to change product cost.");
    if (
      (sku !== undefined && (!validText(sku, 60) || !/^[A-Z0-9][A-Z0-9._/-]*$/.test(sku))) ||
      (barcode !== undefined && barcode !== "" && !/^[\x21-\x7E]{1,80}$/.test(barcode)) ||
      (name !== undefined && !validText(name)) ||
      (unit !== undefined && !validText(unit, 20)) ||
      (category !== undefined && category !== null && category.length > 100) ||
      (hsnCode !== undefined && hsnCode !== null && !/^[A-Z0-9-]{2,20}$/.test(hsnCode)) ||
      (body.gstRateBps !== undefined && (!wholeNumber(body.gstRateBps) || body.gstRateBps > 10000)) ||
      (body.salePriceMinor !== undefined && !wholeNumber(body.salePriceMinor)) ||
      (body.costPriceMinor !== undefined && !wholeNumber(body.costPriceMinor)) ||
      (body.reorderLevel !== undefined && !wholeNumber(body.reorderLevel)) ||
      (body.isActive !== undefined && typeof body.isActive !== "boolean")
    )
      throw new BadRequestException("Check the product details and enter valid non-negative values.");
    try {
      return await transaction(async (client) => {
        const before=(await client.query<{sale_price_minor:string;cost_price_minor:string}>("SELECT sale_price_minor,cost_price_minor FROM inventory.products WHERE organization_id=$1 AND id=$2 FOR UPDATE",[req.principal.organizationId,id])).rows[0];
        if(!before)throw new NotFoundException("Product not found");
        const result = await client.query(
          `UPDATE inventory.products SET
             sku=COALESCE($3,sku),name=COALESCE($4,name),barcode=COALESCE(NULLIF($5,''),barcode),
             category=CASE WHEN $6::boolean THEN $7 ELSE category END,
             hsn_code=CASE WHEN $8::boolean THEN $9 ELSE hsn_code END,
             gst_rate_bps=COALESCE($10,gst_rate_bps),unit=COALESCE($11,unit),
             sale_price_minor=COALESCE($12,sale_price_minor),cost_price_minor=COALESCE($13,cost_price_minor),
             reorder_level=COALESCE($14,reorder_level),is_active=COALESCE($15,is_active),is_sample=false
           WHERE organization_id=$1 AND id=$2
           RETURNING id,sku,barcode,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,cost_price_minor,
             reorder_level,opening_stock,is_active,is_sample,created_at`,
          [
            req.principal.organizationId,
            id,
            sku ?? null,
            name ?? null,
            barcode ?? null,
            body.category !== undefined,
            category ?? null,
            body.hsnCode !== undefined,
            hsnCode ?? null,
            body.gstRateBps ?? null,
            unit ?? null,
            body.salePriceMinor ?? null,
            body.costPriceMinor ?? null,
            body.reorderLevel ?? null,
            body.isActive ?? null,
          ],
        );
        if (!result.rowCount) throw new NotFoundException("Product not found");
        if((body.salePriceMinor!==undefined&&String(body.salePriceMinor)!==before.sale_price_minor)||(body.costPriceMinor!==undefined&&String(body.costPriceMinor)!==before.cost_price_minor))await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'product_price_changed','product',$3,$4)",[req.principal.organizationId,req.principal.userId,id,JSON.stringify({salePriceChanged:body.salePriceMinor!==undefined&&String(body.salePriceMinor)!==before.sale_price_minor,costPriceChanged:body.costPriceMinor!==undefined&&String(body.costPriceMinor)!==before.cost_price_minor})]);
        await client.query(
          `UPDATE core.organizations SET sample_data_loaded_at=CASE
             WHEN EXISTS(SELECT 1 FROM inventory.products WHERE organization_id=$1 AND is_sample=true)
             THEN sample_data_loaded_at ELSE NULL END WHERE id=$1`,
          [req.principal.organizationId],
        );
        const {cost_price_minor:_cost,...safeProduct}=result.rows[0];return { ...safeProduct,...(req.principal.canViewCost?{cost_price_minor:result.rows[0].cost_price_minor}:{}) };
      });
    } catch (error) {
      duplicate(error);
    }
  }

  @Post("inventory/products/:id/movements")
  async recordMovement(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { direction?: string; quantity?: number; reason?: string; movementType?: string },
  ) {
    if (req.principal.role === "cashier" || req.principal.role === "member") throw new (require("@nestjs/common").ForbiddenException)("Manager permission is required to adjust stock.");
    const direction = body.direction;
    const movementType = body.movementType ?? (direction === "in" ? "stock_in" : "correction");
    if (
      !uuid(id) ||
      !["in", "out"].includes(direction || "") ||
      !Number.isSafeInteger(body.quantity) ||
      (body.quantity ?? 0) < 1 ||
      (body.quantity ?? 0) > 100000000 ||
      !validText(body.reason, 200) ||
      !["purchase", "stock_in", "damage", "correction", "return"].includes(movementType) ||
      (direction === "out" && ["purchase", "stock_in", "return"].includes(movementType)) ||
      (direction === "in" && ["damage", "correction"].includes(movementType))
    )
      throw new BadRequestException("Choose a valid stock movement, product, positive whole quantity and reason.");
    const org = req.principal.organizationId;
    const quantity = body.quantity!;
    return transaction(async (client) => {
      const product = await client.query<{ id: string }>(
        "SELECT id FROM inventory.products WHERE organization_id=$1 AND id=$2 AND is_active=true FOR UPDATE",
        [org, id],
      );
      if (!product.rowCount) throw new NotFoundException("Product not found or inactive");
      const delta = direction === "in" ? quantity : -quantity;
      const current = await client.query<{ stock: number }>(
        "SELECT COALESCE(SUM(quantity_delta),0)::integer AS stock FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2 AND branch_id=$3",
        [org, id, req.principal.branchId],
      );
      const settings = await client.query<{ allow_negative_stock: boolean }>(
        "SELECT allow_negative_stock FROM core.organizations WHERE id=$1",
        [org],
      );
      if (delta < 0 && !settings.rows[0]?.allow_negative_stock && current.rows[0].stock < quantity)
        throw new ConflictException(`Stock out exceeds available stock. Available: ${current.rows[0].stock}; requested: ${quantity}.`);
      const movement = await recordStockMovement(client, {
        organizationId: org,
        branchId: req.principal.branchId,
        productId: id,
        quantityDelta: delta,
        movementType,
        reason: body.reason!.trim(),
        userId: req.principal.userId,
        referenceType: "manual_adjustment",
      });
      await client.query("UPDATE inventory.products SET is_sample=false WHERE organization_id=$1 AND id=$2", [org, id]);
      await client.query(
        `UPDATE core.organizations SET sample_data_loaded_at=CASE
           WHEN EXISTS(SELECT 1 FROM inventory.products WHERE organization_id=$1 AND is_sample=true)
           THEN sample_data_loaded_at ELSE NULL END WHERE id=$1`,
        [org],
      );
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'stock_adjusted','product',$3,$4)",[org,req.principal.userId,id,JSON.stringify({movementId:movement.id,delta,reason:body.reason})]);
      return { ...movement, stock_on_hand: current.rows[0].stock + delta };
    });
  }

  @Post("inventory/sample-data")
  async loadSampleData(@Req() req: AuthedRequest) {
    const org = req.principal.organizationId;
    return transaction(async (client) => {
      const workspace = await client.query<{ status: string; sample_data_loaded_at: Date | null }>(
        `SELECT l.status,o.sample_data_loaded_at FROM core.organizations o
         JOIN core.licenses l ON l.organization_id=o.id WHERE o.id=$1 FOR UPDATE OF o`,
        [org],
      );
      if (!workspace.rowCount) throw new NotFoundException("Workspace not found");
      if (workspace.rows[0].status !== "trial")
        throw new ConflictException("Sample data is available only in trial workspaces.");
      if (workspace.rows[0].sample_data_loaded_at)
        return { loaded: false, message: "Sample products are already loaded." };
      const samples = [
        { sku: "DEMO-A4-500", name: "A4 Copy Paper (500 sheets)", category: "Office supplies", unit: "ream", sale: 45000, cost: 32000, reorder: 10, stock: 48, hsn: "480256", gst: 1800 },
        { sku: "DEMO-INK-BLK", name: "Black Printer Ink", category: "Office supplies", unit: "pcs", sale: 125000, cost: 88000, reorder: 5, stock: 12, hsn: "321590", gst: 1800 },
        { sku: "DEMO-BOX-M", name: "Shipping Box (Medium)", category: "Packaging", unit: "pcs", sale: 18000, cost: 11000, reorder: 20, stock: 75, hsn: "481910", gst: 1800 },
      ];
      for (const sample of samples) {
        const collision = await client.query(
          "SELECT id FROM inventory.products WHERE organization_id=$1 AND lower(sku)=lower($2)",
          [org, sample.sku],
        );
        if (collision.rowCount)
          throw new ConflictException(`Sample SKU ${sample.sku} already exists. Rename or remove that product, then load sample data.`);
        const product = await client.query<{ id: string }>(
          `INSERT INTO inventory.products(
             organization_id,sku,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,
             cost_price_minor,reorder_level,opening_stock,is_sample
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true) RETURNING id`,
          [org, sample.sku, sample.name, sample.category, sample.hsn, sample.gst, sample.unit, sample.sale, sample.cost, sample.reorder, sample.stock],
        );
        await recordStockMovement(client, {
          organizationId: org,
          branchId: req.principal.branchId,
          productId: product.rows[0].id,
          quantityDelta: sample.stock,
          movementType: "opening",
          reason: "SAMPLE DATA: opening stock",
          userId: req.principal.userId,
          referenceType: "sample_data",
          referenceId: product.rows[0].id,
        });
      }
      await client.query("UPDATE core.organizations SET sample_data_loaded_at=now() WHERE id=$1", [org]);
      return { loaded: true, count: samples.length, message: "Sample products were added. They are marked as sample data and can be removed." };
    });
  }

  @Post("inventory/sample-data/remove")
  async removeSampleData(@Req() req: AuthedRequest) {
    const org = req.principal.organizationId;
    return transaction(async (client) => {
      const workspace = await client.query("SELECT sample_data_loaded_at FROM core.organizations WHERE id=$1 FOR UPDATE", [org]);
      if (!workspace.rowCount) throw new NotFoundException("Workspace not found");
      const samples = await client.query<{ id: string }>(
        "SELECT id FROM inventory.products WHERE organization_id=$1 AND is_sample=true FOR UPDATE",
        [org],
      );
      if (!samples.rowCount) return { removed: 0, message: "There are no removable sample products in this workspace." };
      const ids = samples.rows.map((product) => product.id);
      const linked = await client.query(
        "SELECT 1 FROM finance.invoice_lines WHERE organization_id=$1 AND product_id=ANY($2::uuid[]) LIMIT 1",
        [org, ids],
      );
      if (linked.rowCount)
        throw new ConflictException("Sample products are used by an invoice. Cancel or remove that invoice before removing sample data.");
      await client.query("DELETE FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=ANY($2::uuid[])", [org, ids]);
      await client.query("DELETE FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[])", [org, ids]);
      await client.query("UPDATE core.organizations SET sample_data_loaded_at=NULL WHERE id=$1", [org]);
      return { removed: ids.length, message: "Unused sample products and their sample movements were removed." };
    });
  }
}
