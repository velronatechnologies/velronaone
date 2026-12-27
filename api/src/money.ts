import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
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
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AuthGuard, AuthedRequest } from "./auth";
import { query, transaction } from "./db";

const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validText = (value: unknown, max = 160): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.trim().length <= max;
const minor = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const modes = ["cash", "upi", "bank_transfer", "cheque", "card", "other"];
function dateRange(from?: string, to?: string) {
  const today = new Date().toISOString().slice(0, 10);
  const start = from || `${today.slice(0, 7)}-01`,
    end = to || today;
  if (!validDate(start) || !validDate(end) || start > end)
    throw new BadRequestException(
      "Choose a valid date range with the start date on or before the end date.",
    );
  return [start, end] as const;
}
const org = (req: AuthedRequest) => req.principal.organizationId;
const audit = async (
  client: PoolClient,
  organizationId: string,
  userId: string,
  action: string,
  type: string,
  id: string,
  details: unknown,
) =>
  client.query(
    "INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)",
    [organizationId, userId, action, type, id, JSON.stringify(details)],
  );

@Controller()
@UseGuards(AuthGuard)
export class MoneyController {
  @Get("money/accounts")
  async accounts(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT a.id,a.name,a.account_type,a.is_default,a.is_active,a.opening_balance_minor,a.opening_date,COALESCE(SUM(CASE WHEN m.direction='in' THEN m.amount_minor ELSE -m.amount_minor END),0)::text balance_minor FROM finance.money_accounts a LEFT JOIN finance.money_movements m ON m.organization_id=a.organization_id AND m.account_id=a.id WHERE a.organization_id=$1 AND ($2::uuid IS NULL OR a.branch_id=$2) GROUP BY a.id ORDER BY a.account_type,a.is_default DESC,a.name`,
        [org(req),req.principal.branchId],
      )
    ).rows;
  }

  @Post("money/accounts")
  async createAccount(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      name?: string;
      accountType?: string;
      openingBalanceMinor?: number;
      openingDate?: string;
    },
  ) {
    if (
      !validText(body.name, 100) ||
      !["cash", "bank", "upi"].includes(body.accountType || "") ||
      !minor(body.openingBalanceMinor) ||
      !validDate(body.openingDate)
    )
      throw new BadRequestException(
        "Enter an account name, account type, non-negative opening balance and valid opening date.",
      );
    return transaction(async (client) => {
      const id = randomUUID(),
        code = `${body.accountType!.toUpperCase()}-${id.slice(0, 8).toUpperCase()}`;
      const result = await client.query(
        `INSERT INTO finance.money_accounts(organization_id,branch_id,code,name,account_type,opening_balance_minor,opening_date,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,name,account_type,is_default,is_active,opening_balance_minor,opening_date`,
        [
          org(req),
          req.principal.branchId,
          code,
          body.name!.trim(),
          body.accountType,
          body.openingBalanceMinor,
          body.openingDate,
          req.principal.userId,
        ],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "money_account_created",
        "money_account",
        id,
        {
          name: body.name,
          accountType: body.accountType,
          openingBalanceMinor: body.openingBalanceMinor,
        },
      );
      return result.rows[0];
    });
  }

  @Patch("money/accounts/:id")
  async updateAccount(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { name?: string; isActive?: boolean },
  ) {
    if (
      !uuid(id) ||
      (body.name !== undefined && !validText(body.name, 100)) ||
      (body.isActive !== undefined && typeof body.isActive !== "boolean")
    )
      throw new BadRequestException(
        "Enter a valid account name and active state.",
      );
    return transaction(async (client) => {
      const current = (
        await client.query(
          "SELECT id,name,is_active FROM finance.money_accounts WHERE organization_id=$1 AND id=$2 FOR UPDATE",
          [org(req), id],
        )
      ).rows[0];
      if (!current)
        throw new NotFoundException(
          "Money account not found in this workspace.",
        );
      if (body.isActive === false) {
        const movement = (
          await client.query(
            "SELECT 1 FROM finance.money_movements WHERE organization_id=$1 AND account_id=$2 AND occurred_on>=current_date LIMIT 1",
            [org(req), id],
          )
        ).rowCount;
        if (movement)
          throw new ConflictException(
            "This account has today's movements. Keep it active until they are reconciled.",
          );
      }
      const result = await client.query(
        "UPDATE finance.money_accounts SET name=COALESCE($3,name),is_active=COALESCE($4,is_active) WHERE organization_id=$1 AND id=$2 RETURNING id,name,account_type,is_default,is_active,opening_balance_minor,opening_date",
        [org(req), id, body.name?.trim() ?? null, body.isActive ?? null],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "money_account_changed",
        "money_account",
        id,
        { name: body.name, isActive: body.isActive },
      );
      return result.rows[0];
    });
  }

  @Get("money/categories")
  async categories(@Req() req: AuthedRequest) {
    return (
      await query(
        "SELECT id,name,is_system,is_active FROM finance.expense_categories WHERE organization_id=$1 AND is_active ORDER BY is_system DESC,name",
        [org(req)],
      )
    ).rows;
  }

  @Post("money/categories")
  async addCategory(
    @Req() req: AuthedRequest,
    @Body() body: { name?: string },
  ) {
    if (!validText(body.name, 80))
      throw new BadRequestException(
        "Category name is required and must be 80 characters or fewer.",
      );
    try {
      return await transaction(async (client) => {
        const result = await client.query(
          "INSERT INTO finance.expense_categories(organization_id,name,created_by) VALUES($1,$2,$3) RETURNING id,name,is_system,is_active",
          [org(req), body.name!.trim(), req.principal.userId],
        );
        await audit(
          client,
          org(req),
          req.principal.userId,
          "expense_category_created",
          "expense_category",
          result.rows[0].id,
          { name: body.name },
        );
        return result.rows[0];
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new ConflictException(
          "An expense category with this name already exists.",
        );
      throw error;
    }
  }

  @Get("expenses")
  async expenses(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("categoryId") categoryId?: string,
    @Query("accountId") accountId?: string,
  ) {
    const [start, end] = dateRange(from, to);
    if ((categoryId && !uuid(categoryId)) || (accountId && !uuid(accountId)))
      throw new BadRequestException(
        "Invalid account or expense category filter.",
      );
    return (
      await query(
        `SELECT e.id,e.expense_date,e.amount_minor,e.paid_to,e.payment_mode,e.bill_reference,e.notes,e.vendor_gstin,e.taxable_minor,e.cgst_minor,e.sgst_minor,e.igst_minor,e.account_id,a.name account_name,e.category_id,c.name category,e.created_by,e.created_at,e.updated_at FROM finance.expenses e JOIN finance.money_accounts a ON a.organization_id=e.organization_id AND a.id=e.account_id JOIN finance.expense_categories c ON c.organization_id=e.organization_id AND c.id=e.category_id WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND e.expense_date BETWEEN $2::date AND $3::date AND($4::uuid IS NULL OR e.category_id=$4) AND($5::uuid IS NULL OR e.account_id=$5) AND($6::uuid IS NULL OR e.branch_id=$6) ORDER BY e.expense_date DESC,e.created_at DESC`,
        [org(req), start, end, categoryId || null, accountId || null, req.principal.branchId],
      )
    ).rows;
  }

  @Post("expenses")
  async createExpense(@Req() req: AuthedRequest, @Body() body: ExpenseBody) {
    this.validateExpense(body);
    return transaction(async (client) => {
      await this.assertAccount(client, org(req), body.accountId!, req.principal.branchId);
      await this.assertCategory(client, org(req), body.categoryId!);
      const result = await client.query(
        `INSERT INTO finance.expenses(organization_id,category_id,account_id,expense_date,amount_minor,paid_to,payment_mode,bill_reference,notes,vendor_gstin,taxable_minor,cgst_minor,sgst_minor,igst_minor,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          org(req),
          body.categoryId,
          body.accountId,
          body.expenseDate,
          body.amountMinor,
          body.paidTo!.trim(),
          body.paymentMode,
          body.billReference?.trim() || null,
          body.notes?.trim() || null,
          body.vendorGstin?.trim().toUpperCase() || null,
          body.taxableMinor,
          body.cgstMinor,
          body.sgstMinor,
          body.igstMinor,
          req.principal.userId,
        ],
      );
      const row = result.rows[0];
      await audit(
        client,
        org(req),
        req.principal.userId,
        "expense_created",
        "expense",
        row.id,
        {
          amountMinor: row.amount_minor,
          categoryId: row.category_id,
          accountId: row.account_id,
        },
      );
      return row;
    });
  }

  @Patch("expenses/:id")
  async editExpense(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: ExpenseBody,
  ) {
    if (!uuid(id)) throw new BadRequestException("Expense ID is invalid.");
    this.validateExpense(body);
    return transaction(async (client) => {
      const current = (
        await client.query(
          "SELECT id FROM finance.expenses WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE",
          [org(req), id],
        )
      ).rows[0];
      if (!current)
        throw new NotFoundException("Expense not found in this workspace.");
      await this.assertAccount(client, org(req), body.accountId!, req.principal.branchId);
      await this.assertCategory(client, org(req), body.categoryId!);
      const result = await client.query(
        `UPDATE finance.expenses SET category_id=$3,account_id=$4,expense_date=$5,amount_minor=$6,paid_to=$7,payment_mode=$8,bill_reference=$9,notes=$10,vendor_gstin=$11,taxable_minor=$12,cgst_minor=$13,sgst_minor=$14,igst_minor=$15,updated_by=$16,updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING *`,
        [
          org(req),
          id,
          body.categoryId,
          body.accountId,
          body.expenseDate,
          body.amountMinor,
          body.paidTo!.trim(),
          body.paymentMode,
          body.billReference?.trim() || null,
          body.notes?.trim() || null,
          body.vendorGstin?.trim().toUpperCase() || null,
          body.taxableMinor,
          body.cgstMinor,
          body.sgstMinor,
          body.igstMinor,
          req.principal.userId,
        ],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "expense_edited",
        "expense",
        id,
        {
          amountMinor: body.amountMinor,
          categoryId: body.categoryId,
          accountId: body.accountId,
        },
      );
      return result.rows[0];
    });
  }

  @Delete("expenses/:id")
  async deleteExpense(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Expense ID is invalid.");
    return transaction(async (client) => {
      const result = await client.query(
        "UPDATE finance.expenses SET deleted_at=now(),updated_by=$3,updated_at=now() WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,amount_minor,paid_to",
        [org(req), id, req.principal.userId],
      );
      if (!result.rowCount)
        throw new NotFoundException("Expense not found in this workspace.");
      await audit(
        client,
        org(req),
        req.principal.userId,
        "expense_deleted",
        "expense",
        id,
        {
          amountMinor: result.rows[0].amount_minor,
          paidTo: result.rows[0].paid_to,
        },
      );
      return { deleted: true, id };
    });
  }

  @Get("money/day-book")
  async dayBook(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("accountId") accountId?: string,
    @Query("type") type?: string,
  ) {
    const [start, end] = dateRange(from, to);
    if (accountId && !uuid(accountId))
      throw new BadRequestException("Account filter is invalid.");
    if (
      type &&
      !/^(opening|customer_payment|pos_payment|supplier_payment|customer_refund|supplier_refund|expense|owner_drawing|capital_introduced|transfer_out|transfer_in|cash_variance)$/.test(
        type,
      )
    )
      throw new BadRequestException("Movement type filter is invalid.");
    const organizationId = org(req);
    const summaries = await query(
      `SELECT a.id,a.name,a.account_type,(COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on<$2::date AND m.direction='in'),0)-COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on<$2::date AND m.direction='out'),0))::text opening_minor,COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on BETWEEN $2::date AND $3::date AND m.direction='in'),0)::text money_in_minor,COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on BETWEEN $2::date AND $3::date AND m.direction='out'),0)::text money_out_minor,(COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on<=$3::date AND m.direction='in'),0)-COALESCE(SUM(m.amount_minor) FILTER(WHERE m.occurred_on<=$3::date AND m.direction='out'),0))::text closing_minor FROM finance.money_accounts a LEFT JOIN finance.money_movements m ON m.organization_id=a.organization_id AND m.account_id=a.id WHERE a.organization_id=$1 AND a.is_active AND($4::uuid IS NULL OR a.id=$4) AND($5::uuid IS NULL OR a.branch_id=$5) GROUP BY a.id ORDER BY a.account_type,a.name`,
      [organizationId, start, end, accountId || null, req.principal.branchId],
    );
    const rows = await query(
      `WITH ordered AS(SELECT m.*,a.name account_name,a.account_type,SUM(CASE WHEN m.direction='in' THEN m.amount_minor ELSE -m.amount_minor END) OVER(PARTITION BY m.account_id ORDER BY m.occurred_on,m.created_at,m.id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::text running_balance_minor FROM finance.money_movements m JOIN finance.money_accounts a ON a.organization_id=m.organization_id AND a.id=m.account_id WHERE m.organization_id=$1 AND m.occurred_on<=$3::date AND($4::uuid IS NULL OR m.account_id=$4) AND($7::uuid IS NULL OR m.branch_id=$7)) SELECT ordered.id,ordered.account_id,ordered.account_name,ordered.account_type,ordered.movement_type,ordered.direction,ordered.amount_minor,ordered.occurred_on,ordered.reference,ordered.source_type,ordered.source_id,ordered.transfer_id,ordered.actor_user_id,ordered.running_balance_minor,CASE WHEN ordered.source_type='invoice_payment' THEN 'invoice' WHEN ordered.source_type='customer_receipt' THEN 'customer_receipt' WHEN ordered.source_type='supplier_payment' THEN 'supplier' WHEN ordered.source_type='return_refund' THEN rr.document_type WHEN ordered.source_type='expense' THEN 'expense' ELSE ordered.source_type END source_document_type,COALESCE(pay.invoice_id,receipt.customer_id,sup.supplier_id,rr.document_id,ordered.source_id) source_document_id FROM ordered LEFT JOIN finance.payments pay ON pay.organization_id=$6 AND ordered.source_type='invoice_payment' AND pay.id=ordered.source_id LEFT JOIN finance.customer_receipts receipt ON receipt.organization_id=$6 AND ordered.source_type='customer_receipt' AND receipt.id=ordered.source_id LEFT JOIN finance.supplier_payments sup ON sup.organization_id=$6 AND ordered.source_type='supplier_payment' AND sup.id=ordered.source_id LEFT JOIN finance.return_refunds rr ON rr.organization_id=$6 AND ordered.source_type='return_refund' AND rr.id=ordered.source_id WHERE ordered.occurred_on >= $2::date AND($5::text IS NULL OR ordered.movement_type=$5) ORDER BY ordered.occurred_on DESC,ordered.created_at DESC,ordered.id DESC`,
      [organizationId,start,end,accountId||null,type||null,organizationId,req.principal.branchId],
    );
    return { from: start, to: end, accounts: summaries.rows, rows: rows.rows };
  }

  @Get("money/accounts/:id/statement")
  async accountStatement(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    if (!uuid(id)) throw new BadRequestException("Account ID is invalid.");
    const account = await query("SELECT id FROM finance.money_accounts WHERE organization_id=$1 AND id=$2 AND ($3::uuid IS NULL OR branch_id=$3)", [org(req), id, req.principal.branchId]);
    if (!account.rowCount) throw new NotFoundException("Money account not found in this workspace or branch.");
    return this.dayBook(req, from, to, id);
  }

  @Post("money/transfers")
  async transfer(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      fromAccountId?: string;
      toAccountId?: string;
      amountMinor?: number;
      date?: string;
      reference?: string;
      notes?: string;
    },
  ) {
    if (
      !uuid(body.fromAccountId) ||
      !uuid(body.toAccountId) ||
      body.fromAccountId === body.toAccountId ||
      !Number.isSafeInteger(body.amountMinor) ||
      (body.amountMinor || 0) < 1 ||
      !validDate(body.date) ||
      !validText(body.reference, 120) ||
      (body.notes !== undefined && typeof body.notes !== "string")
    )
      throw new BadRequestException(
        "Choose two different accounts and enter a positive amount, date and reference.",
      );
    return transaction(async (client) => {
      const accounts = (
        await client.query(
          "SELECT id,name FROM finance.money_accounts WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active ORDER BY id FOR UPDATE",
          [org(req), [body.fromAccountId, body.toAccountId]],
        )
      ).rows;
      if (accounts.length !== 2)
        throw new NotFoundException(
          "One or both accounts are missing or inactive in this workspace.",
        );
      const balance = await this.balanceAt(
        client,
        org(req),
        body.fromAccountId!,
        body.date!,
      );
      if (body.amountMinor! > balance)
        throw new ConflictException(
          `Transfer exceeds the source account balance of ${balance} minor units.`,
        );
      const id = randomUUID();
      await client.query(
        `INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,transfer_id,actor_user_id) VALUES($1,$2,'transfer_out','out',$3,$4,$5,'transfer_out',$6,$6,$7),($1,$8,'transfer_in','in',$3,$4,$5,'transfer_in',$6,$6,$7)`,
        [
          org(req),
          body.fromAccountId,
          body.amountMinor,
          body.date,
          body.reference!.trim(),
          id,
          req.principal.userId,
          body.toAccountId,
        ],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "money_transfer_created",
        "money_transfer",
        id,
        {
          fromAccountId: body.fromAccountId,
          toAccountId: body.toAccountId,
          amountMinor: body.amountMinor,
          reference: body.reference,
        },
      );
      return { id, amount_minor: body.amountMinor };
    });
  }

  @Post("money/capital")
  async capital(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      accountId?: string;
      amountMinor?: number;
      date?: string;
      direction?: string;
      reference?: string;
      notes?: string;
    },
  ) {
    if (
      !uuid(body.accountId) ||
      !Number.isSafeInteger(body.amountMinor) ||
      (body.amountMinor || 0) < 1 ||
      !validDate(body.date) ||
      !["capital_introduced", "owner_drawing"].includes(body.direction || "") ||
      !validText(body.reference, 120)
    )
      throw new BadRequestException(
        "Enter a valid account, amount, date, reference and capital/drawing type.",
      );
    return this.manualMovement(
      req,
      body.accountId!,
      body.amountMinor!,
      body.date!,
      body.direction as "capital_introduced" | "owner_drawing",
      body.reference!.trim(),
    );
  }

  @Post("money/cash-verifications")
  async verifyCash(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      accountId?: string;
      date?: string;
      countedBalanceMinor?: number;
      reason?: string;
    },
  ) {
    if (
      !uuid(body.accountId) ||
      !validDate(body.date) ||
      !minor(body.countedBalanceMinor) ||
      !validText(body.reason, 500)
    )
      throw new BadRequestException(
        "Enter a cash account, verification date, counted balance and reason.",
      );
    return transaction(async (client) => {
      const account = (
        await client.query(
          "SELECT id,name,account_type FROM finance.money_accounts WHERE organization_id=$1 AND id=$2 AND is_active FOR UPDATE",
          [org(req), body.accountId],
        )
      ).rows[0];
      if (!account)
        throw new NotFoundException("Account not found in this workspace.");
      if (account.account_type !== "cash")
        throw new BadRequestException(
          "Physical cash verification is available for cash accounts only.",
        );
      const system = await this.balanceAt(
        client,
        org(req),
        body.accountId!,
        body.date!,
      );
      const variance = body.countedBalanceMinor! - system;
      const result = await client.query(
        "INSERT INTO finance.cash_verifications(organization_id,account_id,verified_on,system_balance_minor,counted_balance_minor,variance_minor,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,system_balance_minor,counted_balance_minor,variance_minor",
        [
          org(req),
          body.accountId,
          body.date,
          system,
          body.countedBalanceMinor,
          variance,
          body.reason!.trim(),
          req.principal.userId,
        ],
      );
      const row = result.rows[0];
      if (variance !== 0)
        await client.query(
          "INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id) VALUES($1,$2,'cash_variance',$3,$4,$5,$6,'cash_verification',$7,$8)",
          [
            org(req),
            body.accountId,
            variance > 0 ? "in" : "out",
            Math.abs(variance),
            body.date,
            `Cash count variance: ${body.reason!.trim()}`,
            row.id,
            req.principal.userId,
          ],
        );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "cash_variance_recorded",
        "cash_verification",
        row.id,
        {
          accountId: body.accountId,
          systemBalanceMinor: system,
          countedBalanceMinor: body.countedBalanceMinor,
          varianceMinor: variance,
          reason: body.reason,
        },
      );
      return row;
    });
  }

  @Get("money/summary")
  async summary(@Req() req: AuthedRequest) {
    const result = await query(
      `SELECT a.account_type,(COALESCE(SUM(m.amount_minor) FILTER(WHERE m.direction='in'),0)-COALESCE(SUM(m.amount_minor) FILTER(WHERE m.direction='out'),0))::text balance_minor FROM finance.money_accounts a LEFT JOIN finance.money_movements m ON m.organization_id=a.organization_id AND m.account_id=a.id WHERE a.organization_id=$1 AND a.is_active AND ($2::uuid IS NULL OR a.branch_id=$2) GROUP BY a.account_type`,
      [org(req), req.principal.branchId],
    );
    const expense = await query(
      "SELECT COALESCE(SUM(amount_minor),0)::text amount_minor FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL AND expense_date>=date_trunc('month',current_date)::date AND expense_date<=current_date AND ($2::uuid IS NULL OR branch_id=$2)",
      [org(req), req.principal.branchId],
    );
    const flow = await query(
      "SELECT COALESCE(SUM(amount_minor) FILTER(WHERE direction='in'),0)::text money_in_minor,COALESCE(SUM(amount_minor) FILTER(WHERE direction='out'),0)::text money_out_minor FROM finance.money_movements WHERE organization_id=$1 AND occurred_on>=date_trunc('month',current_date)::date AND occurred_on<=current_date AND ($2::uuid IS NULL OR branch_id=$2)",
      [org(req), req.principal.branchId],
    );
    const accounts = Object.fromEntries(
      result.rows.map((row) => [row.account_type, Number(row.balance_minor)]),
    );
    return {
      cash_minor: accounts.cash || 0,
      bank_minor: accounts.bank || 0,
      upi_minor: accounts.upi || 0,
      expenses_month_minor: expense.rows[0].amount_minor,
      net_cash_flow_month_minor: String(
        Number(flow.rows[0].money_in_minor) -
          Number(flow.rows[0].money_out_minor),
      ),
    };
  }

  @Get("money/pnl")
  async pnl(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    if (!req.principal.canViewCost)
      throw new ForbiddenException(
        "You don't have permission to view profit and loss.",
      );
    const [start, end] = dateRange(from, to);
    const row = (
      await query(
        `WITH sales AS(SELECT COALESCE(SUM(i.taxable_minor),0) amount FROM finance.invoices i WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND i.issued_at::date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR i.branch_id=$4)),sales_returns AS(SELECT COALESCE(SUM(c.taxable_minor),0) amount FROM finance.credit_notes c WHERE c.organization_id=$1 AND c.status='issued' AND c.issued_at::date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR c.branch_id=$4)),cogs AS(SELECT COALESCE(SUM(l.quantity*COALESCE(h.new_cost_minor,p.cost_price_minor,0)),0) amount FROM finance.invoice_lines l JOIN finance.invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id LEFT JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id LEFT JOIN LATERAL(SELECT h.new_cost_minor FROM inventory.product_cost_history h WHERE h.organization_id=l.organization_id AND h.product_id=l.product_id AND h.created_at<=COALESCE(i.issued_at,i.created_at) ORDER BY h.created_at DESC LIMIT 1)h ON true WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND i.issued_at::date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR i.branch_id=$4)),resale_returns AS(SELECT COALESCE(SUM(l.quantity*COALESCE(h.new_cost_minor,p.cost_price_minor,0)),0) amount FROM finance.credit_note_lines l JOIN finance.credit_notes c ON c.organization_id=l.organization_id AND c.id=l.credit_note_id JOIN finance.invoices i ON i.organization_id=c.organization_id AND i.id=c.invoice_id LEFT JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id LEFT JOIN LATERAL(SELECT h.new_cost_minor FROM inventory.product_cost_history h WHERE h.organization_id=l.organization_id AND h.product_id=l.product_id AND h.created_at<=COALESCE(i.issued_at,i.created_at) ORDER BY h.created_at DESC LIMIT 1)h ON true WHERE c.organization_id=$1 AND c.status='issued' AND c.issued_at::date BETWEEN $2::date AND $3::date AND l.item_condition='resaleable' AND ($4::uuid IS NULL OR c.branch_id=$4)),expense AS(SELECT COALESCE(SUM(amount_minor),0) amount FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL AND expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR branch_id=$4)) SELECT sales.amount-sales_returns.amount sales_net_minor,cogs.amount-resale_returns.amount cogs_minor,(sales.amount-sales_returns.amount-cogs.amount+resale_returns.amount) gross_profit_minor,expense.amount expenses_minor,(sales.amount-sales_returns.amount-cogs.amount+resale_returns.amount-expense.amount) net_profit_estimate_minor FROM sales,sales_returns,cogs,resale_returns,expense`,
        [org(req), start, end, req.principal.branchId],
      )
    ).rows[0];
    const byCategory = (
      await query(
        "SELECT c.name category,SUM(e.amount_minor)::text amount_minor FROM finance.expenses e JOIN finance.expense_categories c ON c.organization_id=e.organization_id AND c.id=e.category_id WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND e.expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR e.branch_id=$4) GROUP BY c.id,c.name ORDER BY SUM(e.amount_minor) DESC",
        [org(req), start, end, req.principal.branchId],
      )
    ).rows;
    return {
      from: start,
      to: end,
      notice:
        "Management P&L estimate; not audited financial statements. Sales are net of issued credit notes; cost uses cost history at the invoice date and reverses resaleable returns.",
      ...row,
      expenses_by_category: byCategory,
    };
  }

  @Get("money/expense-report")
  async expenseReport(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const [start, end] = dateRange(from, to);
    const [byCategory, byMonth, byAccount] = await Promise.all([
      query(
        "SELECT c.name category,COALESCE(SUM(e.amount_minor),0)::text amount_minor,COUNT(*)::int count FROM finance.expenses e JOIN finance.expense_categories c ON c.organization_id=e.organization_id AND c.id=e.category_id WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND e.expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR e.branch_id=$4) GROUP BY c.id,c.name ORDER BY SUM(e.amount_minor) DESC",
        [org(req), start, end, req.principal.branchId],
      ),
      query(
        "SELECT to_char(date_trunc('month',expense_date),'YYYY-MM') AS expense_month,COALESCE(SUM(amount_minor),0)::text amount_minor FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL AND expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR branch_id=$4) GROUP BY 1 ORDER BY 1",
        [org(req), start, end, req.principal.branchId],
      ),
      query(
        "SELECT a.name account,COALESCE(SUM(e.amount_minor),0)::text amount_minor,COUNT(*)::int count FROM finance.expenses e JOIN finance.money_accounts a ON a.organization_id=e.organization_id AND a.id=e.account_id WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND e.expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR e.branch_id=$4) GROUP BY a.id,a.name ORDER BY SUM(e.amount_minor) DESC",
        [org(req), start, end, req.principal.branchId],
      ),
    ]);
    return {
      from: start,
      to: end,
      by_category: byCategory.rows,
      by_month: byMonth.rows,
      by_account: byAccount.rows,
    };
  }

  @Get("money/gst-expenses")
  async expenseGst(
    @Req() req: AuthedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const [start, end] = dateRange(from, to);
    return (
      await query(
        "SELECT COALESCE(SUM(taxable_minor),0)::text taxable_minor,COALESCE(SUM(cgst_minor),0)::text cgst_minor,COALESCE(SUM(sgst_minor),0)::text sgst_minor,COALESCE(SUM(igst_minor),0)::text igst_minor FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL AND expense_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR branch_id=$4)",
        [org(req), start, end, req.principal.branchId],
      )
    ).rows[0];
  }

  @Get("money/recurring")
  async recurring(@Req() req: AuthedRequest) {
    return (
      await query(
        "SELECT t.id,t.name,t.paid_to,t.amount_minor,t.payment_mode,t.due_day,t.notes,t.category_id,c.name category,t.account_id,a.name account_name,t.is_active FROM finance.recurring_expense_templates t JOIN finance.expense_categories c ON c.organization_id=t.organization_id AND c.id=t.category_id JOIN finance.money_accounts a ON a.organization_id=t.organization_id AND a.id=t.account_id WHERE t.organization_id=$1 AND ($2::uuid IS NULL OR a.branch_id=$2) ORDER BY t.due_day,t.name",
        [org(req), req.principal.branchId],
      )
    ).rows;
  }

  @Post("money/recurring")
  async createRecurring(
    @Req() req: AuthedRequest,
    @Body() body: RecurringBody,
  ) {
    this.validateRecurring(body);
    return transaction(async (client) => {
      await this.assertAccount(client, org(req), body.accountId!, req.principal.branchId);
      await this.assertCategory(client, org(req), body.categoryId!);
      const id = randomUUID();
      const result = await client.query(
        "INSERT INTO finance.recurring_expense_templates(organization_id,category_id,account_id,name,paid_to,amount_minor,payment_mode,due_day,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,name,paid_to,amount_minor,payment_mode,due_day,notes,category_id,account_id,is_active",
        [
          org(req),
          body.categoryId,
          body.accountId,
          body.name!.trim(),
          body.paidTo!.trim(),
          body.amountMinor,
          body.paymentMode,
          body.dueDay,
          body.notes?.trim() || null,
          req.principal.userId,
        ],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        "recurring_expense_created",
        "recurring_expense",
        id,
        { name: body.name, amountMinor: body.amountMinor },
      );
      return result.rows[0];
    });
  }

  @Patch("money/recurring/:id")
  async updateRecurring(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { isActive?: boolean },
  ) {
    if (!uuid(id) || typeof body.isActive !== "boolean")
      throw new BadRequestException(
        "Choose whether this recurring expense reminder is active.",
      );
    const result = await query(
      "UPDATE finance.recurring_expense_templates SET is_active=$3 WHERE organization_id=$1 AND id=$2 RETURNING id,name,is_active",
      [org(req), id, body.isActive],
    );
    if (!result.rowCount)
      throw new NotFoundException("Recurring expense reminder not found.");
    await query(
      "INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'recurring_expense_changed','recurring_expense',$3,$4)",
      [
        org(req),
        req.principal.userId,
        id,
        JSON.stringify({ isActive: body.isActive }),
      ],
    );
    return result.rows[0];
  }

  @Post("money/recurring/:id/generate")
  async generateRecurring(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { expenseDate?: string },
  ) {
    if (!uuid(id) || !validDate(body.expenseDate))
      throw new BadRequestException(
        "Enter a valid expense date to generate this reminder.",
      );
    const template = (
      await query(
        "SELECT * FROM finance.recurring_expense_templates WHERE organization_id=$1 AND id=$2 AND is_active",
        [org(req), id],
      )
    ).rows[0] as any;
    if (!template)
      throw new NotFoundException(
        "Active recurring expense reminder not found.",
      );
    return this.createExpense(req, {
      categoryId: template.category_id,
      accountId: template.account_id,
      expenseDate: body.expenseDate,
      amountMinor: Number(template.amount_minor),
      paidTo: template.paid_to,
      paymentMode: template.payment_mode,
      notes: template.notes,
      taxableMinor: Number(template.amount_minor),
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
    });
  }

  private validateExpense(body: ExpenseBody) {
    if (
      !uuid(body.categoryId) ||
      !uuid(body.accountId) ||
      !validDate(body.expenseDate) ||
      !Number.isSafeInteger(body.amountMinor) ||
      (body.amountMinor || 0) < 1 ||
      !validText(body.paidTo, 160) ||
      !modes.includes(body.paymentMode || "") ||
      (body.billReference !== undefined &&
        typeof body.billReference !== "string") ||
      (body.notes !== undefined && typeof body.notes !== "string")
    )
      throw new BadRequestException(
        "Enter an expense date, category, account, positive amount, paid-to name and payment mode.",
      );
    const taxable = body.taxableMinor ?? body.amountMinor;
    const cgst = body.cgstMinor ?? 0,
      sgst = body.sgstMinor ?? 0,
      igst = body.igstMinor ?? 0;
    if (
      !minor(taxable) ||
      !minor(cgst) ||
      !minor(sgst) ||
      !minor(igst) ||
      taxable + cgst + sgst + igst !== body.amountMinor
    )
      throw new BadRequestException(
        "Taxable value plus CGST, SGST and IGST must equal the expense total to the rupee cent.",
      );
    if (igst > 0 && (cgst > 0 || sgst > 0))
      throw new BadRequestException(
        "An expense must use either IGST or CGST/SGST, not both.",
      );
    if (
      body.vendorGstin !== undefined &&
      body.vendorGstin !== null &&
      body.vendorGstin !== "" &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(
        body.vendorGstin,
      )
    )
      throw new BadRequestException("Enter a valid 15-character GSTIN.");
  }
  private validateRecurring(body: RecurringBody) {
    if (
      !uuid(body.categoryId) ||
      !uuid(body.accountId) ||
      !validText(body.name, 100) ||
      !validText(body.paidTo, 160) ||
      !Number.isSafeInteger(body.amountMinor) ||
      (body.amountMinor || 0) < 1 ||
      !modes.includes(body.paymentMode || "") ||
      !Number.isInteger(body.dueDay) ||
      body.dueDay! < 1 ||
      body.dueDay! > 31 ||
      (body.notes !== undefined && typeof body.notes !== "string")
    )
      throw new BadRequestException(
        "Enter template name, payee, category, account, amount, payment mode and a due day from 1 to 31.",
      );
  }
  private async assertAccount(
    client: PoolClient,
    organizationId: string,
    id: string,
    branchId: string | null,
  ) {
    if (
      !(
        await client.query(
          "SELECT 1 FROM finance.money_accounts WHERE organization_id=$1 AND id=$2 AND is_active AND ($3::uuid IS NULL OR branch_id=$3)",
          [organizationId, id, branchId],
        )
      ).rowCount
    )
      throw new NotFoundException(
        "Active money account not found in this workspace.",
      );
  }
  private async assertCategory(
    client: PoolClient,
    organizationId: string,
    id: string,
  ) {
    if (
      !(
        await client.query(
          "SELECT 1 FROM finance.expense_categories WHERE organization_id=$1 AND id=$2 AND is_active",
          [organizationId, id],
        )
      ).rowCount
    )
      throw new NotFoundException(
        "Active expense category not found in this workspace.",
      );
  }
  private async balanceAt(
    client: PoolClient,
    organizationId: string,
    accountId: string,
    date: string,
  ) {
    const result = await client.query(
      "SELECT (COALESCE(SUM(amount_minor) FILTER(WHERE direction='in'),0)-COALESCE(SUM(amount_minor) FILTER(WHERE direction='out'),0))::text balance FROM finance.money_movements WHERE organization_id=$1 AND account_id=$2 AND occurred_on<=$3::date",
      [organizationId, accountId, date],
    );
    return Number(result.rows[0].balance);
  }
  private async manualMovement(
    req: AuthedRequest,
    accountId: string,
    amount: number,
    date: string,
    type: "capital_introduced" | "owner_drawing",
    reference: string,
  ) {
    return transaction(async (client) => {
      await this.assertAccount(client, org(req), accountId, req.principal.branchId);
      if (
        type === "owner_drawing" &&
        amount > (await this.balanceAt(client, org(req), accountId, date))
      )
        throw new ConflictException("Drawing exceeds the account balance.");
      const id = randomUUID();
      await client.query(
        "INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$3,$8,$9)",
        [
          org(req),
          accountId,
          type,
          type === "capital_introduced" ? "in" : "out",
          amount,
          date,
          reference,
          id,
          req.principal.userId,
        ],
      );
      await audit(
        client,
        org(req),
        req.principal.userId,
        type,
        "money_movement",
        id,
        { accountId, amountMinor: amount, date, reference },
      );
      return { id, type, amount_minor: amount };
    });
  }
}

type ExpenseBody = {
  categoryId?: string;
  accountId?: string;
  expenseDate?: string;
  amountMinor?: number;
  paidTo?: string;
  paymentMode?: string;
  billReference?: string;
  notes?: string;
  vendorGstin?: string | null;
  taxableMinor?: number;
  cgstMinor?: number;
  sgstMinor?: number;
  igstMinor?: number;
};
type RecurringBody = {
  categoryId?: string;
  accountId?: string;
  name?: string;
  paidTo?: string;
  amountMinor?: number;
  paymentMode?: string;
  dueDay?: number;
  notes?: string;
};
