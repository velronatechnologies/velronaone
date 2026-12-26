import { ConflictException } from "@nestjs/common";
import { PoolClient } from "pg";

export type StockMovementInput = {
  organizationId: string;
  branchId?: string | null;
  productId: string;
  quantityDelta: number;
  movementType: string;
  reason: string;
  userId: string;
  referenceType?: string | null;
  referenceId?: string | null;
};

export async function currentStock(
  client: PoolClient,
  organizationId: string,
  productId: string,
  branchId?: string | null,
): Promise<number> {
  const result = await client.query<{ stock: number }>(
    `SELECT COALESCE(SUM(quantity_delta),0)::integer AS stock
     FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2
       AND branch_id=COALESCE($3::uuid,(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default))`,
    [organizationId, productId, branchId ?? null],
  );
  return result.rows[0].stock;
}

export async function recordStockMovement(
  client: PoolClient,
  input: StockMovementInput,
) {
  if (!Number.isSafeInteger(input.quantityDelta) || input.quantityDelta === 0)
    throw new ConflictException("A stock movement must change stock by a whole quantity.");
  const before = await currentStock(client, input.organizationId, input.productId, input.branchId);
  const after = before + input.quantityDelta;
  if (!Number.isSafeInteger(after) || after > 2147483647 || after < -2147483648)
    throw new ConflictException("The stock quantity is outside the supported range.");
  const inserted = await client.query(
    `INSERT INTO inventory.stock_movements(
       organization_id,branch_id,product_id,movement_type,quantity_delta,stock_before,stock_after,
       reason,reference_type,reference_id,invoice_id,created_by
     ) VALUES($1,COALESCE($12::uuid,(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default)),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING id,product_id,movement_type,quantity_delta,stock_before,stock_after,
       reason,reference_type,reference_id,invoice_id,created_by,created_at`,
    [
      input.organizationId,
      input.productId,
      input.movementType,
      input.quantityDelta,
      before,
      after,
      input.reason,
      input.referenceType ?? null,
      input.referenceId ?? input.productId,
      input.referenceType === "invoice" || input.referenceType === "invoice_edit"
        ? input.referenceId ?? null
        : null,
      input.userId,
      input.branchId ?? null,
    ],
  );
  return inserted.rows[0];
}
