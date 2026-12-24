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
const duplicate = (error: unknown, message: string): never => {
  if ((error as { code?: string }).code === "23505")
    throw new ConflictException(message);
  throw error;
};

@Controller()
@UseGuards(AuthGuard)
export class FinanceController {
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
    },
  ) {
    const email = body.email?.trim() || null;
    const phone = body.phoneE164?.trim() || null;
    if (
      !["customer", "vendor"].includes(body.kind || "") ||
      !validText(body.name) ||
      (email &&
        (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) ||
      (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) ||
      (body.whatsappOptIn && !phone) ||
      (body.whatsappOptIn !== undefined &&
        typeof body.whatsappOptIn !== "boolean")
    ) {
      throw new BadRequestException(
        "Enter a valid kind, name, email, E.164 phone number, and WhatsApp consent",
      );
    }
    const result = await query(
      "INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,whatsapp_opt_in_at) VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() ELSE NULL END) RETURNING id,kind,name,email,phone_e164,whatsapp_opt_in_at",
      [
        req.principal.organizationId,
        body.kind,
        body.name.trim(),
        email,
        phone,
        body.whatsappOptIn === true,
      ],
    );
    return result.rows[0];
  }

  @Get("parties")
  async parties(@Req() req: AuthedRequest) {
    return (
      await query(
        "SELECT id,kind,name,email,phone_e164,whatsapp_opt_in_at FROM core.parties WHERE organization_id=$1 ORDER BY name",
        [req.principal.organizationId],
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
      lines?: {
        description?: string;
        quantity?: number;
        unitPriceMinor?: number;
      }[];
    },
  ) {
    if (
      !uuid(body.customerId) ||
      !validText(body.number, 40) ||
      !/^[A-Z]{3}$/.test(body.currency || "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.dueAt || "") ||
      (body.billingPeriod !== undefined &&
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.billingPeriod)) ||
      (body.sacCode !== undefined &&
        !/^[A-Z0-9-]{4,20}$/i.test(body.sacCode)) ||
      (body.reverseCharge !== undefined &&
        typeof body.reverseCharge !== "boolean") ||
      (body.discountMinor !== undefined && !money(body.discountMinor)) ||
      (body.cgstRateBps !== undefined && !taxRate(body.cgstRateBps)) ||
      (body.sgstRateBps !== undefined && !taxRate(body.sgstRateBps)) ||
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
    ) {
      throw new BadRequestException(
        "Valid customer, number, currency, due date and lines required",
      );
    }
    const subtotal = body.lines.reduce(
      (sum, line) => sum + line.quantity! * line.unitPriceMinor!,
      0,
    );
    const discount = body.discountMinor ?? 0;
    if (
      !Number.isSafeInteger(subtotal) ||
      subtotal <= 0 ||
      discount >= subtotal
    ) {
      throw new BadRequestException(
        "Invoice subtotal must be positive and discount must be lower than the subtotal",
      );
    }
    const taxable = subtotal - discount;
    const cgstRateBps = body.cgstRateBps ?? 0;
    const sgstRateBps = body.sgstRateBps ?? 0;
    const cgst = taxAmount(taxable, cgstRateBps);
    const sgst = taxAmount(taxable, sgstRateBps);
    const total = taxable + cgst + sgst;
    if (!Number.isSafeInteger(total) || total <= 0) {
      throw new BadRequestException(
        "Invoice total must be positive and within safe integer range",
      );
    }
    const org = req.principal.organizationId;
    try {
      return await transaction(async (client) => {
        const party = await client.query(
          "SELECT 1 FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind=$3",
          [org, body.customerId, "customer"],
        );
        if (!party.rowCount)
          throw new BadRequestException("Customer not found");
        const created = await client.query<{ id: string }>(
          `
          INSERT INTO finance.invoices(organization_id,customer_id,number,currency,due_at,billing_period,sac_code,reverse_charge,
            discount_minor,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,total_minor)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
          [
            org,
            body.customerId,
            body.number!.trim(),
            body.currency,
            body.dueAt,
            body.billingPeriod ?? null,
            body.sacCode?.trim().toUpperCase() ?? null,
            body.reverseCharge ?? false,
            discount,
            taxable,
            cgstRateBps,
            cgst,
            sgstRateBps,
            sgst,
            total,
          ],
        );
        for (const line of body.lines!) {
          await client.query(
            "INSERT INTO finance.invoice_lines(organization_id,invoice_id,description,quantity,unit_price_minor) VALUES($1,$2,$3,$4,$5)",
            [
              org,
              created.rows[0].id,
              line.description!.trim(),
              line.quantity,
              line.unitPriceMinor,
            ],
          );
        }
        return {
          id: created.rows[0].id,
          subtotalMinor: subtotal,
          discountMinor: discount,
          taxableMinor: taxable,
          cgstMinor: cgst,
          sgstMinor: sgst,
          totalMinor: total,
          status: "draft",
        };
      });
    } catch (error) {
      duplicate(error, "Invoice number already exists");
    }
  }

  @Get("finance/invoices")
  async invoices(@Req() req: AuthedRequest) {
    return (
      await query(
        `SELECT i.id,i.number,i.status,i.currency,i.due_at,i.total_minor,i.paid_minor,i.created_at,i.issued_at,p.name AS customer
      FROM finance.invoices i JOIN core.parties p ON p.id=i.customer_id
      WHERE i.organization_id=$1 ORDER BY i.created_at DESC`,
        [req.principal.organizationId],
      )
    ).rows;
  }

  @Get("finance/invoices/:id")
  async invoice(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    const org = req.principal.organizationId;
    const invoice = (
      await query(
        `SELECT i.*, p.name AS customer_name, p.email AS customer_email, p.phone_e164 AS customer_phone_e164,
      p.whatsapp_opt_in_at AS customer_whatsapp_opt_in_at
      FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
      WHERE i.organization_id=$1 AND i.id=$2`,
        [org, id],
      )
    ).rows[0];
    if (!invoice) throw new NotFoundException("Invoice not found");
    const lines = (
      await query(
        "SELECT id,description,quantity,unit_price_minor FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id",
        [org, id],
      )
    ).rows;
    const payments = (
      await query(
        "SELECT id,amount_minor,reference,payment_mode,received_at FROM finance.payments WHERE organization_id=$1 AND invoice_id=$2 ORDER BY received_at",
        [org, id],
      )
    ).rows;
    return { ...invoice, lines, payments };
  }

  @Post("finance/invoices/:id/issue")
  async issue(@Req() req: AuthedRequest, @Param("id") id: string) {
    if (!uuid(id)) throw new BadRequestException("Invalid invoice ID");
    const result = await query(
      "UPDATE finance.invoices SET status='issued',issued_at=now() WHERE organization_id=$1 AND id=$2 AND status='draft' RETURNING id,status,issued_at",
      [req.principal.organizationId, id],
    );
    if (!result.rowCount)
      throw new ConflictException("Invoice is missing or is not a draft");
    return result.rows[0];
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
        }>(
          "SELECT status,total_minor,paid_minor FROM finance.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE",
          [org, id],
        );
        const invoice = found.rows[0];
        if (!invoice) throw new NotFoundException("Invoice not found");
        if (
          invoice.status !== "issued" ||
          BigInt(invoice.paid_minor) + BigInt(body.amountMinor!) >
            BigInt(invoice.total_minor)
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
        return { payment: payment.rows[0], invoice: updated.rows[0] };
      });
    } catch (error) {
      duplicate(error, "Payment reference already used for this invoice");
    }
  }
}
