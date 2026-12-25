import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";

const validText = (value: unknown, max = 160): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const wholeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const duplicate = (error: unknown): never => {
  if ((error as { code?: string }).code === "23505")
    throw new ConflictException("SKU already exists in this workspace");
  throw error;
};

@Controller()
@UseGuards(AuthGuard)
export class InventoryController {
  @Get("inventory/products")
  async products(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT p.id,p.sku,p.name,p.unit,p.sale_price_minor,p.cost_price_minor,p.reorder_level,p.is_active,p.created_at,
          COALESCE(SUM(m.quantity_delta),0)::integer AS stock_on_hand
         FROM inventory.products p
         LEFT JOIN inventory.stock_movements m ON m.organization_id=p.organization_id AND m.product_id=p.id
         WHERE p.organization_id=$1
         GROUP BY p.id
         ORDER BY p.is_active DESC,lower(p.name),p.sku`,
        [req.principal.organizationId],
      )
    ).rows;
  }

  @Get("inventory/movements")
  async movements(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT m.id,m.product_id,m.movement_type,m.quantity_delta,m.reason,m.invoice_id,m.created_at,p.sku,p.name AS product_name
         FROM inventory.stock_movements m
         JOIN inventory.products p ON p.organization_id=m.organization_id AND p.id=m.product_id
         WHERE m.organization_id=$1
         ORDER BY m.created_at DESC,m.id DESC
         LIMIT 100`,
        [req.principal.organizationId],
      )
    ).rows;
  }

  @Post("inventory/products")
  async createProduct(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      sku?: string;
      name?: string;
      unit?: string;
      salePriceMinor?: number;
      costPriceMinor?: number;
      reorderLevel?: number;
      openingStock?: number;
    },
  ) {
    const sku = body.sku?.trim().toUpperCase();
    const salePrice = body.salePriceMinor ?? 0;
    const costPrice = body.costPriceMinor ?? 0;
    const reorderLevel = body.reorderLevel ?? 0;
    const openingStock = body.openingStock ?? 0;
    if (
      !validText(sku, 60) ||
      !/^[A-Z0-9][A-Z0-9._/-]*$/.test(sku) ||
      !validText(body.name) ||
      !validText(body.unit ?? "pcs", 20) ||
      !wholeNumber(salePrice) ||
      !wholeNumber(costPrice) ||
      !wholeNumber(reorderLevel) ||
      !wholeNumber(openingStock) ||
      openingStock > 100000000
    )
      throw new BadRequestException(
        "Enter a valid SKU, product name, unit and non-negative prices and stock values",
      );
    try {
      return await transaction(async (client) => {
        const created = await client.query(
          `INSERT INTO inventory.products(organization_id,sku,name,unit,sale_price_minor,cost_price_minor,reorder_level)
           VALUES($1,$2,$3,$4,$5,$6,$7)
           RETURNING id,sku,name,unit,sale_price_minor,cost_price_minor,reorder_level,is_active,created_at`,
          [
            req.principal.organizationId,
            sku,
            body.name!.trim(),
            (body.unit ?? "pcs").trim(),
            salePrice,
            costPrice,
            reorderLevel,
          ],
        );
        const product = created.rows[0];
        if (openingStock > 0)
          await client.query(
            `INSERT INTO inventory.stock_movements(organization_id,product_id,movement_type,quantity_delta,reason)
             VALUES($1,$2,'opening',$3,'Opening stock')`,
            [req.principal.organizationId, product.id, openingStock],
          );
        return { ...product, stock_on_hand: openingStock };
      });
    } catch (error) {
      duplicate(error);
    }
  }

  @Post("inventory/products/:id/movements")
  async recordMovement(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { direction?: string; quantity?: number; reason?: string },
  ) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
      !["in", "out"].includes(body.direction || "") ||
      !Number.isSafeInteger(body.quantity) ||
      (body.quantity ?? 0) < 1 ||
      (body.quantity ?? 0) > 100000000 ||
      !validText(body.reason, 200)
    )
      throw new BadRequestException(
        "Select stock in or out, enter a positive whole quantity, and add a reason",
      );
    const org = req.principal.organizationId;
    const reason = body.reason!.trim();
    return transaction(async (client) => {
      const product = await client.query<{ id: string }>(
        "SELECT id FROM inventory.products WHERE organization_id=$1 AND id=$2 AND is_active=true FOR UPDATE",
        [org, id],
      );
      if (!product.rowCount) throw new NotFoundException("Product not found");
      const current = await client.query<{ stock: number }>(
        "SELECT COALESCE(SUM(quantity_delta),0)::integer AS stock FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2",
        [org, id],
      );
      const quantity = body.quantity!;
      const delta = body.direction === "in" ? quantity : -quantity;
      if (delta < 0 && current.rows[0].stock < quantity)
        throw new ConflictException("Stock out quantity exceeds stock on hand");
      const movement = await client.query(
        `INSERT INTO inventory.stock_movements(organization_id,product_id,movement_type,quantity_delta,reason)
         VALUES($1,$2,$3,$4,$5)
         RETURNING id,product_id,movement_type,quantity_delta,reason,created_at`,
        [org, id, body.direction === "in" ? "received" : "removed", delta, reason],
      );
      return {
        ...movement.rows[0],
        stock_on_hand: current.rows[0].stock + delta,
      };
    });
  }
}
