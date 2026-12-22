import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { AuthedRequest, AuthGuard } from './auth';
import { query } from './db';

type MessageType = 'invoice' | 'reminder' | 'receipt';
type InvoiceMessage = { id: string; number: string; status: 'draft' | 'issued' | 'paid'; currency: string; total_minor: string; paid_minor: string; due_at: string; phone_e164: string | null; whatsapp_opt_in_at: Date | null; customer: string; email: string | null };
const config: Record<MessageType, string> = {
  invoice: 'WHATSAPP_TEMPLATE_INVOICE',
  reminder: 'WHATSAPP_TEMPLATE_REMINDER',
  receipt: 'WHATSAPP_TEMPLATE_RECEIPT',
};

@Controller('finance/invoices')
@UseGuards(AuthGuard)
export class WhatsAppController {
  @Post(':id/whatsapp/:type')
  async sendInvoiceMessage(@Req() req: AuthedRequest, @Param('id') id: string, @Param('type') type: string, @Body() body: { paymentId?: string }) {
    if (!['invoice', 'reminder', 'receipt'].includes(type)) throw new BadRequestException('Message type must be invoice, reminder or receipt');
    const messageType = type as MessageType;
    const { organizationId } = req.principal;
    const found = await query<InvoiceMessage>(`
      SELECT i.id, i.number, i.status, i.currency, i.total_minor, i.paid_minor, i.due_at,
        p.phone_e164, p.whatsapp_opt_in_at, p.name AS customer, p.email
      FROM finance.invoices i JOIN core.parties p ON p.id = i.customer_id
      WHERE i.organization_id = $1 AND i.id = $2`, [organizationId, id]);
    const invoice = found.rows[0];
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (!invoice.phone_e164 || !invoice.whatsapp_opt_in_at) throw new BadRequestException('Add a customer WhatsApp number and record their opt-in before messaging');
    if (messageType === 'invoice' && invoice.status === 'draft') throw new BadRequestException('Issue the invoice before sending it on WhatsApp');
    if (messageType === 'reminder' && (invoice.status === 'draft' || Number(invoice.total_minor) <= Number(invoice.paid_minor))) throw new BadRequestException('Only an issued invoice with an outstanding balance can receive a reminder');
    if (messageType === 'invoice' && invoice.total_minor === '0') throw new BadRequestException('Invoice total must be greater than zero');

    let payment: { id: string; amount_minor: string; reference: string; received_at: Date } | undefined;
    if (messageType === 'receipt') {
      if (!body.paymentId) throw new BadRequestException('paymentId is required for a receipt');
      payment = (await query<{ id: string; amount_minor: string; reference: string; received_at: Date }>(
        'SELECT id, amount_minor, reference, received_at FROM finance.payments WHERE organization_id=$1 AND invoice_id=$2 AND id=$3',
        [organizationId, id, body.paymentId])).rows[0];
      if (!payment) throw new NotFoundException('Payment not found for this invoice');
    }

    const templateName = process.env[config[messageType]];
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!templateName || !token || !phoneNumberId) throw new ServiceUnavailableException('WhatsApp is not configured. Add the Cloud API credentials and approved template names.');
    const amount = (minor: string) => (Number(minor) / 100).toFixed(2);
    const balance = String(Number(invoice.total_minor) - Number(invoice.paid_minor));
    const variables: Record<MessageType, string[]> = {
      invoice: [invoice.customer, invoice.number, `${invoice.currency} ${amount(invoice.total_minor)}`, new Date(invoice.due_at).toISOString().slice(0, 10)],
      reminder: [invoice.customer, invoice.number, `${invoice.currency} ${amount(balance)}`, new Date(invoice.due_at).toISOString().slice(0, 10)],
      receipt: [invoice.customer, invoice.number, `${invoice.currency} ${amount(payment!.amount_minor)}`, payment!.reference],
    };
    const params = variables[messageType].map(text => ({ type: 'text', text }));
    const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION || 'v23.0';
    let status: 'sent' | 'failed' = 'failed';
    let providerMessageId: string | null = null;
    let errorCode: string | null = null;
    try {
      const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: invoice.phone_e164, type: 'template', template: { name: templateName, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en_US' }, components: [{ type: 'body', parameters: params }] } }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json() as { messages?: { id?: string }[]; error?: { code?: number | string } };
      if (!response.ok) errorCode = String(data.error?.code || response.status);
      else { status = 'sent'; providerMessageId = data.messages?.[0]?.id || null; }
    } catch (error) { errorCode = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network_error'; }

    await query(`INSERT INTO finance.whatsapp_messages(organization_id,party_id,invoice_id,payment_id,message_type,status,provider_message_id,error_code)
      SELECT $1, i.customer_id, i.id, $3, $4, $5, $6, $7 FROM finance.invoices i WHERE i.organization_id=$1 AND i.id=$2`,
      [organizationId, id, payment?.id || null, messageType, status, providerMessageId, errorCode]);
    if (status === 'failed') throw new ServiceUnavailableException(`WhatsApp send failed (${errorCode}). Check template approval and phone number configuration.`);
    return { status, providerMessageId, messageType };
  }

  @Get(':id/whatsapp')
  async messageHistory(@Req() req: AuthedRequest, @Param('id') id: string) {
    const invoice = await query('SELECT 1 FROM finance.invoices WHERE organization_id=$1 AND id=$2', [req.principal.organizationId, id]);
    if (!invoice.rowCount) throw new NotFoundException('Invoice not found');
    return (await query(`SELECT id,message_type,status,provider_message_id,error_code,created_at
      FROM finance.whatsapp_messages WHERE organization_id=$1 AND invoice_id=$2 ORDER BY created_at DESC LIMIT 50`,
      [req.principal.organizationId, id])).rows;
  }
}

@Controller('finance/whatsapp')
@UseGuards(AuthGuard)
export class WhatsAppStatusController {
  @Get('status')
  status() {
    const required = [
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_PHONE_NUMBER_ID',
      ...Object.values(config),
    ];
    const missing = required.filter(name => !process.env[name]?.trim());
    return { ready: missing.length === 0, missing };
  }
}

@Controller('parties')
@UseGuards(AuthGuard)
export class WhatsAppContactController {
  @Post(':id/whatsapp-consent')
  async setConsent(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: { phoneE164?: string; optedIn?: boolean }) {
    if (typeof body.optedIn !== 'boolean' || (body.optedIn && !/^\+[1-9]\d{7,14}$/.test(body.phoneE164 || ''))) throw new BadRequestException('Opt-in status and a valid E.164 phone number are required');
    const result = await query(`UPDATE core.parties SET phone_e164=$3,whatsapp_opt_in_at=CASE WHEN $4 THEN now() ELSE NULL END
      WHERE organization_id=$1 AND id=$2 RETURNING id,phone_e164,whatsapp_opt_in_at`, [req.principal.organizationId, id, body.optedIn ? body.phoneE164 : null, body.optedIn]);
    if (!result.rowCount) throw new NotFoundException('Customer or vendor not found');
    return result.rows[0];
  }
}
