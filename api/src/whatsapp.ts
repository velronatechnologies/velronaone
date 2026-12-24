import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query } from "./db";

type MessageType = "invoice" | "reminder" | "receipt";
type InvoiceMessage = {
  id: string;
  number: string;
  status: "draft" | "issued" | "paid";
  currency: string;
  total_minor: string;
  paid_minor: string;
  due_at: string;
  phone_e164: string | null;
  whatsapp_opt_in_at: Date | null;
  customer: string;
  email: string | null;
};
const config: Record<MessageType, string> = {
  invoice: "WHATSAPP_TEMPLATE_INVOICE",
  reminder: "WHATSAPP_TEMPLATE_REMINDER",
  receipt: "WHATSAPP_TEMPLATE_RECEIPT",
};

function encryptionKey() {
  const raw = process.env.WHATSAPP_ENCRYPTION_KEY?.trim() || "";
  if (!/^[a-f\d]{64}$/i.test(raw))
    throw new ServiceUnavailableException(
      "WhatsApp connection encryption is not configured.",
    );
  return Buffer.from(raw, "hex");
}

function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, iv, tag: cipher.getAuthTag() };
}

function decryptToken(ciphertext: Buffer, iv: Buffer, tag: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

@Controller("finance/invoices")
@UseGuards(AuthGuard)
export class WhatsAppController {
  @Post(":id/whatsapp/:type")
  async sendInvoiceMessage(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Param("type") type: string,
    @Body() body: { paymentId?: string },
  ) {
    if (!["invoice", "reminder", "receipt"].includes(type))
      throw new BadRequestException(
        "Message type must be invoice, reminder or receipt",
      );
    const messageType = type as MessageType;
    const { organizationId } = req.principal;
    const found = await query<InvoiceMessage>(
      `
      SELECT i.id, i.number, i.status, i.currency, i.total_minor, i.paid_minor, i.due_at,
        p.phone_e164, p.whatsapp_opt_in_at, p.name AS customer, p.email
      FROM finance.invoices i JOIN core.parties p ON p.id = i.customer_id
      WHERE i.organization_id = $1 AND i.id = $2`,
      [organizationId, id],
    );
    const invoice = found.rows[0];
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (!invoice.phone_e164 || !invoice.whatsapp_opt_in_at)
      throw new BadRequestException(
        "Add a customer WhatsApp number and record their opt-in before messaging",
      );
    if (messageType === "invoice" && invoice.status === "draft")
      throw new BadRequestException(
        "Issue the invoice before sending it on WhatsApp",
      );
    if (
      messageType === "reminder" &&
      (invoice.status === "draft" ||
        Number(invoice.total_minor) <= Number(invoice.paid_minor))
    )
      throw new BadRequestException(
        "Only an issued invoice with an outstanding balance can receive a reminder",
      );
    if (messageType === "invoice" && invoice.total_minor === "0")
      throw new BadRequestException("Invoice total must be greater than zero");

    let payment:
      | {
          id: string;
          amount_minor: string;
          reference: string;
          received_at: Date;
        }
      | undefined;
    if (messageType === "receipt") {
      if (!body.paymentId)
        throw new BadRequestException("paymentId is required for a receipt");
      payment = (
        await query<{
          id: string;
          amount_minor: string;
          reference: string;
          received_at: Date;
        }>(
          "SELECT id, amount_minor, reference, received_at FROM finance.payments WHERE organization_id=$1 AND invoice_id=$2 AND id=$3",
          [organizationId, id, body.paymentId],
        )
      ).rows[0];
      if (!payment)
        throw new NotFoundException("Payment not found for this invoice");
    }

    const templateName = process.env[config[messageType]];
    const connection = (
      await query<{
        access_token_ciphertext: Buffer;
        access_token_iv: Buffer;
        access_token_tag: Buffer;
        phone_number_id: string;
      }>(
        "SELECT access_token_ciphertext,access_token_iv,access_token_tag,phone_number_id FROM finance.whatsapp_connections WHERE organization_id=$1",
        [organizationId],
      )
    ).rows[0];
    const token = connection
      ? decryptToken(
          connection.access_token_ciphertext,
          connection.access_token_iv,
          connection.access_token_tag,
        )
      : process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId =
      connection?.phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!templateName || !token || !phoneNumberId)
      throw new ServiceUnavailableException(
        "WhatsApp is not configured for this company. Connect its WhatsApp Business account and configure approved templates.",
      );
    const amount = (minor: string) => (Number(minor) / 100).toFixed(2);
    const balance = String(
      Number(invoice.total_minor) - Number(invoice.paid_minor),
    );
    const variables: Record<MessageType, string[]> = {
      invoice: [
        invoice.customer,
        invoice.number,
        `${invoice.currency} ${amount(invoice.total_minor)}`,
        new Date(invoice.due_at).toISOString().slice(0, 10),
      ],
      reminder: [
        invoice.customer,
        invoice.number,
        `${invoice.currency} ${amount(balance)}`,
        new Date(invoice.due_at).toISOString().slice(0, 10),
      ],
      receipt: [
        invoice.customer,
        invoice.number,
        `${invoice.currency} ${amount(payment!.amount_minor)}`,
        payment!.reference,
      ],
    };
    const params = variables[messageType].map((text) => ({
      type: "text",
      text,
    }));
    const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION || "v23.0";
    let status: "sent" | "failed" = "failed";
    let providerMessageId: string | null = null;
    let errorCode: string | null = null;
    try {
      const response = await fetch(
        `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: invoice.phone_e164,
            type: "template",
            template: {
              name: templateName,
              language: {
                code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US",
              },
              components: [{ type: "body", parameters: params }],
            },
          }),
          signal: AbortSignal.timeout(15000),
        },
      );
      const data = (await response.json()) as {
        messages?: { id?: string }[];
        error?: { code?: number | string };
      };
      if (!response.ok) errorCode = String(data.error?.code || response.status);
      else {
        status = "sent";
        providerMessageId = data.messages?.[0]?.id || null;
      }
    } catch (error) {
      errorCode =
        error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "network_error";
    }

    await query(
      `INSERT INTO finance.whatsapp_messages(organization_id,party_id,invoice_id,payment_id,message_type,status,provider_message_id,error_code)
      SELECT $1, i.customer_id, i.id, $3, $4, $5, $6, $7 FROM finance.invoices i WHERE i.organization_id=$1 AND i.id=$2`,
      [
        organizationId,
        id,
        payment?.id || null,
        messageType,
        status,
        providerMessageId,
        errorCode,
      ],
    );
    if (status === "failed")
      throw new ServiceUnavailableException(
        `WhatsApp send failed (${errorCode}). Check template approval and phone number configuration.`,
      );
    return { status, providerMessageId, messageType };
  }

  @Get(":id/whatsapp")
  async messageHistory(@Req() req: AuthedRequest, @Param("id") id: string) {
    const invoice = await query(
      "SELECT 1 FROM finance.invoices WHERE organization_id=$1 AND id=$2",
      [req.principal.organizationId, id],
    );
    if (!invoice.rowCount) throw new NotFoundException("Invoice not found");
    return (
      await query(
        `SELECT id,message_type,status,provider_message_id,error_code,created_at
      FROM finance.whatsapp_messages WHERE organization_id=$1 AND invoice_id=$2 ORDER BY created_at DESC LIMIT 50`,
        [req.principal.organizationId, id],
      )
    ).rows;
  }
}

@Controller("finance/whatsapp")
@UseGuards(AuthGuard)
export class WhatsAppStatusController {
  @Get("status")
  async status(@Req() req: AuthedRequest) {
    const connection = (
      await query<{
        display_name: string;
        display_phone_number: string;
        display_name_verified: boolean;
        connected_at: Date;
      }>(
        "SELECT display_name,display_phone_number,display_name_verified,connected_at FROM finance.whatsapp_connections WHERE organization_id=$1",
        [req.principal.organizationId],
      )
    ).rows[0];
    const required = [
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_PHONE_NUMBER_ID",
      ...Object.values(config),
    ];
    const templateMissing = Object.values(config).filter(
      (name) => !process.env[name]?.trim(),
    );
    const legacyReady = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() &&
      templateMissing.length === 0,
    );
    const signupMissing = ["META_APP_ID", "META_APP_SECRET"].filter(
      (name) => !process.env[name]?.trim(),
    );
    if (
      !/^[a-f\d]{64}$/i.test(process.env.WHATSAPP_ENCRYPTION_KEY?.trim() || "")
    )
      signupMissing.push("WHATSAPP_ENCRYPTION_KEY (must be 64 hex characters)");
    return {
      ready: Boolean(connection) ? templateMissing.length === 0 : legacyReady,
      missing: connection
        ? templateMissing
        : required.filter((name) => !process.env[name]?.trim()),
      connected: Boolean(connection),
      display_name: connection?.display_name || null,
      display_phone_number: connection?.display_phone_number || null,
      display_name_verified: connection?.display_name_verified || false,
      connected_at: connection?.connected_at || null,
      embedded_signup_ready: signupMissing.length === 0,
      signup_missing: signupMissing,
    };
  }

  @Post("connect")
  async connect(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      code?: string;
      wabaId?: string;
      phoneNumberId?: string;
      businessId?: string;
    },
  ) {
    const appId = process.env.META_APP_ID?.trim();
    const appSecret = process.env.META_APP_SECRET?.trim();
    if (!appId || !appSecret)
      throw new ServiceUnavailableException(
        "Meta Embedded Signup is not configured on the API.",
      );
    const key = process.env.WHATSAPP_ENCRYPTION_KEY?.trim() || "";
    if (!/^[a-f\d]{64}$/i.test(key))
      throw new ServiceUnavailableException(
        "WhatsApp connection encryption is not configured with a 32-byte hexadecimal key.",
      );
    if (
      typeof body.code !== "string" ||
      !body.code ||
      body.code.length > 4096 ||
      typeof body.wabaId !== "string" ||
      !/^\d{5,32}$/.test(body.wabaId) ||
      typeof body.phoneNumberId !== "string" ||
      !/^\d{5,32}$/.test(body.phoneNumberId) ||
      (body.businessId &&
        (typeof body.businessId !== "string" ||
          !/^\d{5,32}$/.test(body.businessId)))
    )
      throw new BadRequestException(
        "Meta signup did not return valid WhatsApp Business account details.",
      );
    const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION || "v23.0";
    let token: string;
    try {
      const exchangeUrl = new URL(
        `https://graph.facebook.com/${apiVersion}/oauth/access_token`,
      );
      exchangeUrl.searchParams.set("client_id", appId);
      exchangeUrl.searchParams.set("client_secret", appSecret);
      exchangeUrl.searchParams.set("code", body.code);
      const response = await fetch(exchangeUrl, {
        signal: AbortSignal.timeout(15000),
      });
      const data = (await response.json()) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!response.ok || !data.access_token)
        throw new Error(
          data.error?.message ||
            `Meta token exchange failed (${response.status})`,
        );
      token = data.access_token;
    } catch (error) {
      throw new ServiceUnavailableException(
        `Could not finish Meta signup: ${error instanceof Error ? error.message : "network error"}`,
      );
    }
    let phone:
      | { id: string; display_phone_number?: string; verified_name?: string }
      | undefined;
    try {
      const phoneUrl = new URL(
        `https://graph.facebook.com/${apiVersion}/${body.wabaId}/phone_numbers`,
      );
      phoneUrl.searchParams.set(
        "fields",
        "id,display_phone_number,verified_name",
      );
      const response = await fetch(phoneUrl, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = (await response.json()) as {
        data?: {
          id: string;
          display_phone_number?: string;
          verified_name?: string;
        }[];
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          data.error?.message ||
            `Meta phone verification failed (${response.status})`,
        );
      phone = data.data?.find((item) => item.id === body.phoneNumberId);
      if (!phone)
        throw new Error(
          "The selected phone number is not part of the connected WhatsApp Business account.",
        );
    } catch (error) {
      throw new BadRequestException(
        `Meta did not confirm this shop number: ${error instanceof Error ? error.message : "verification failed"}`,
      );
    }
    const org = (
      await query<{ name: string; trade_name: string | null }>(
        "SELECT name,trade_name FROM core.organizations WHERE id=$1",
        [req.principal.organizationId],
      )
    ).rows[0];
    if (!org) throw new NotFoundException("Company workspace not found");
    const encrypted = encryptToken(token);
    const displayName =
      phone.verified_name?.trim() || org.trade_name || org.name;
    const saved = await query(
      `INSERT INTO finance.whatsapp_connections(organization_id,business_id,waba_id,phone_number_id,display_phone_number,display_name,display_name_verified,access_token_ciphertext,access_token_iv,access_token_tag)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT(organization_id) DO UPDATE SET business_id=EXCLUDED.business_id,waba_id=EXCLUDED.waba_id,phone_number_id=EXCLUDED.phone_number_id,
       display_phone_number=EXCLUDED.display_phone_number,display_name=EXCLUDED.display_name,display_name_verified=EXCLUDED.display_name_verified,
       access_token_ciphertext=EXCLUDED.access_token_ciphertext,access_token_iv=EXCLUDED.access_token_iv,access_token_tag=EXCLUDED.access_token_tag,updated_at=now()
       RETURNING display_name,display_phone_number,display_name_verified,connected_at`,
      [
        req.principal.organizationId,
        body.businessId || null,
        body.wabaId,
        body.phoneNumberId,
        phone.display_phone_number || "",
        displayName,
        Boolean(phone.verified_name),
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
      ],
    );
    return saved.rows[0];
  }

  @Post("disconnect")
  async disconnect(@Req() req: AuthedRequest) {
    await query(
      "DELETE FROM finance.whatsapp_connections WHERE organization_id=$1",
      [req.principal.organizationId],
    );
    return { disconnected: true };
  }
}

@Controller("parties")
@UseGuards(AuthGuard)
export class WhatsAppContactController {
  @Post(":id/whatsapp-consent")
  async setConsent(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { phoneE164?: string; optedIn?: boolean },
  ) {
    if (
      typeof body.optedIn !== "boolean" ||
      (body.optedIn && !/^\+[1-9]\d{7,14}$/.test(body.phoneE164 || ""))
    )
      throw new BadRequestException(
        "Opt-in status and a valid E.164 phone number are required",
      );
    const result = await query(
      `UPDATE core.parties SET phone_e164=$3,whatsapp_opt_in_at=CASE WHEN $4 THEN now() ELSE NULL END
      WHERE organization_id=$1 AND id=$2 RETURNING id,phone_e164,whatsapp_opt_in_at`,
      [
        req.principal.organizationId,
        id,
        body.optedIn ? body.phoneE164 : null,
        body.optedIn,
      ],
    );
    if (!result.rowCount)
      throw new NotFoundException("Customer or vendor not found");
    return result.rows[0];
  }
}
