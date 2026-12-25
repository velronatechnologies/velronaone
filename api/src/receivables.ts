import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";

const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const text = (value: unknown,max=100): value is string => typeof value === "string" && value.trim().length>0 && value.length<=max;
const validDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

@Controller()
@UseGuards(AuthGuard)
export class ReceivablesController {
  @Get("customers/:id/ledger")
  async customerLedger(@Req() req: AuthedRequest,@Param("id") id:string) {
    if(!uuid(id)) throw new BadRequestException("Invalid customer ID.");
    const org=req.principal.organizationId;
    const customer=(await query("SELECT id,name,opening_balance_minor FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[org,id])).rows[0];
    if(!customer) throw new NotFoundException("Customer not found.");
    const invoices=(await query(
      `SELECT i.id,i.number,i.status,i.currency,i.issued_at,i.due_at,i.total_minor,i.paid_minor,
        COALESCE(c.credited_minor,0)::text AS credited_minor,
        GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0),0)::text AS pending_minor
       FROM finance.invoices i LEFT JOIN (
         SELECT invoice_id,SUM(total_minor) AS credited_minor FROM finance.credit_notes WHERE organization_id=$1 GROUP BY invoice_id
       ) c ON c.invoice_id=i.id
       WHERE i.organization_id=$1 AND i.customer_id=$2 AND i.status IN ('issued','paid')
       ORDER BY i.issued_at DESC NULLS LAST,i.created_at DESC`,[org,id])).rows;
    const receipts=(await query("SELECT id,receipt_number,amount_minor,payment_mode,reference,received_at FROM finance.customer_receipts WHERE organization_id=$1 AND customer_id=$2 ORDER BY received_at DESC,created_at DESC",[org,id])).rows;
    const invoicedMinor=invoices.reduce((sum,row)=>sum+Number(row.total_minor)-Number(row.credited_minor),0);
    const paidMinor=invoices.reduce((sum,row)=>sum+Number(row.paid_minor),0);
    return {customer, invoices, receipts, invoiced_minor:invoicedMinor, paid_minor:paidMinor,
      pending_minor:Number(customer.opening_balance_minor)+invoicedMinor-paidMinor};
  }

  @Get("finance/customer-receipts")
  async receipts(@Req() req: AuthedRequest,@Query("customerId") customerId?:string) {
    if(customerId&&!uuid(customerId)) throw new BadRequestException("Invalid customer ID.");
    return (await query(
      `SELECT r.id,r.receipt_number,r.customer_id,p.name AS customer_name,r.amount_minor,r.payment_mode,r.reference,r.received_at,
        COALESCE(json_agg(json_build_object('invoice_id',a.invoice_id,'invoice_number',i.number,'amount_minor',a.amount_minor)) FILTER(WHERE a.id IS NOT NULL),'[]'::json) AS allocations
       FROM finance.customer_receipts r JOIN core.parties p ON p.organization_id=r.organization_id AND p.id=r.customer_id
       LEFT JOIN finance.customer_payment_allocations a ON a.organization_id=r.organization_id AND a.receipt_id=r.id
       LEFT JOIN finance.invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id
       WHERE r.organization_id=$1 AND ($2::uuid IS NULL OR r.customer_id=$2)
       GROUP BY r.id,p.name ORDER BY r.received_at DESC,r.created_at DESC`,[req.principal.organizationId,customerId||null]
    )).rows;
  }

  @Post("finance/customer-receipts")
  async collectPayment(@Req() req:AuthedRequest,@Body() body:{customerId?:string;receiptNumber?:string;amountMinor?:number;paymentMode?:string;reference?:string;receivedAt?:string;allocations?:{invoiceId?:string;amountMinor?:number}[]}) {
    if(!uuid(body.customerId)||!text(body.receiptNumber,40)||!Number.isSafeInteger(body.amountMinor)||(body.amountMinor||0)<1||!["cash","upi","bank_transfer","card","other"].includes(body.paymentMode||"")||!text(body.reference)||!validDate(body.receivedAt)||!Array.isArray(body.allocations)||body.allocations.length<1||body.allocations.length>100||body.allocations.some(a=>!uuid(a.invoiceId)||!Number.isSafeInteger(a.amountMinor)||(a.amountMinor||0)<1))
      throw new BadRequestException("Enter a customer, receipt number, positive amount, payment method, reference, date and invoice allocations.");
    const allocated=body.allocations!.reduce((sum,item)=>sum+item.amountMinor!,0);
    if(allocated!==body.amountMinor) throw new BadRequestException("Allocated invoice amounts must add up exactly to the payment amount.");
    const invoiceIds=[...new Set(body.allocations!.map(item=>item.invoiceId!))].sort();
    if(invoiceIds.length!==body.allocations!.length) throw new BadRequestException("Each invoice can appear only once in a receipt. Combine its allocation amount.");
    const org=req.principal.organizationId;
    return transaction(async(client)=>{
      const customer=await client.query("SELECT 1 FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[org,body.customerId]);
      if(!customer.rowCount) throw new NotFoundException("Customer not found in this workspace.");
      const found=await client.query<{id:string;customer_id:string;number:string;currency:string;status:string;total_minor:string;paid_minor:string}>(
        "SELECT id,customer_id,number,currency,status,total_minor,paid_minor FROM finance.invoices WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",[org,invoiceIds]);
      if(found.rowCount!==invoiceIds.length) throw new NotFoundException("One or more invoices were not found in this workspace.");
      const invoices=new Map(found.rows.map(item=>[item.id,item]));
      for(const allocation of body.allocations!){
        const invoice=invoices.get(allocation.invoiceId!)!;
        if(invoice.customer_id!==body.customerId) throw new ConflictException(`Invoice ${invoice.number} belongs to a different customer.`);
        if(!["issued","paid"].includes(invoice.status)) throw new ConflictException(`Invoice ${invoice.number} is not open for payment.`);
        const credits=await client.query<{credited:string}>("SELECT COALESCE(SUM(total_minor),0)::text AS credited FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2",[org,invoice.id]);
        const pending=Number(invoice.total_minor)-Number(invoice.paid_minor)-Number(credits.rows[0].credited);
        if(allocation.amountMinor!>pending) throw new ConflictException(`Payment allocation for ${invoice.number} exceeds its pending balance of ${pending} minor units.`);
      }
      const currencySet=new Set(found.rows.map(item=>item.currency.trim()));
      if(currencySet.size>1) throw new ConflictException("A single payment receipt cannot allocate across different currencies.");
      const receipt=await client.query<{id:string}>(
        "INSERT INTO finance.customer_receipts(organization_id,customer_id,receipt_number,amount_minor,payment_mode,reference,received_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [org,body.customerId,body.receiptNumber!.trim(),body.amountMinor,body.paymentMode,body.reference!.trim(),body.receivedAt,req.principal.userId]);
      for(const allocation of body.allocations!){
        const invoice=invoices.get(allocation.invoiceId!)!;
        await client.query("INSERT INTO finance.customer_payment_allocations(organization_id,receipt_id,invoice_id,amount_minor) VALUES($1,$2,$3,$4)",[org,receipt.rows[0].id,invoice.id,allocation.amountMinor]);
        const ref=`${body.receiptNumber!.trim()}-${invoice.id}`;
        await client.query("INSERT INTO finance.payments(organization_id,invoice_id,amount_minor,reference,payment_mode,received_at,receipt_id) VALUES($1,$2,$3,$4,$5,$6,$7)",[org,invoice.id,allocation.amountMinor,ref,body.paymentMode,body.receivedAt,receipt.rows[0].id]);
        const paid=Number(invoice.paid_minor)+allocation.amountMinor!;
        await client.query("UPDATE finance.invoices SET paid_minor=$3,status=CASE WHEN $3>=total_minor THEN 'paid' ELSE 'issued' END WHERE organization_id=$1 AND id=$2",[org,invoice.id,paid]);
      }
      return {id:receipt.rows[0].id,receiptNumber:body.receiptNumber,amountMinor:body.amountMinor,allocationCount:body.allocations!.length};
    }).catch((error:unknown)=>{if((error as {code?:string}).code==='23505') throw new ConflictException("Receipt number already exists in this workspace."); throw error;});
  }

  @Get("finance/reports/outstanding")
  async outstanding(@Req() req:AuthedRequest) {
    const rows=(await query(
      `SELECT i.id,i.number,i.currency,i.due_at,i.total_minor,i.paid_minor,p.id AS customer_id,p.name AS customer,
        GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0),0)::text AS pending_minor,
        GREATEST(current_date-i.due_at,0)::integer AS days_overdue
       FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id
       LEFT JOIN (SELECT invoice_id,SUM(total_minor) AS credited_minor FROM finance.credit_notes WHERE organization_id=$1 GROUP BY invoice_id)c ON c.invoice_id=i.id
       WHERE i.organization_id=$1 AND i.status IN ('issued','paid') AND i.total_minor>i.paid_minor+COALESCE(c.credited_minor,0)
       ORDER BY i.due_at,i.number`,[req.principal.organizationId])).rows;
    const bucket=(days:number)=>days<=30?"0_30":days<=60?"31_60":days<=90?"61_90":"90_plus";
    return rows.map(row=>({...row,ageing_bucket:bucket(Number(row.days_overdue))}));
  }

  @Get("finance/dashboard/summary")
  async dashboardSummary(@Req() req:AuthedRequest) {
    const org=req.principal.organizationId;
    const receivable=(await query<{currency:string;amount:string}>(
      `WITH balances AS (
         SELECT i.currency,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0),0)) AS amount
         FROM finance.invoices i LEFT JOIN (SELECT invoice_id,SUM(total_minor) credited_minor FROM finance.credit_notes WHERE organization_id=$1 GROUP BY invoice_id)c ON c.invoice_id=i.id
         WHERE i.organization_id=$1 AND i.status IN ('issued','paid') GROUP BY i.currency
         UNION ALL SELECT 'INR',COALESCE(SUM(opening_balance_minor),0) FROM core.parties WHERE organization_id=$1 AND kind='customer'
       ) SELECT currency,SUM(amount)::text AS amount FROM balances GROUP BY currency`,[org])).rows;
    const payable=(await query<{currency:string;amount:string}>(
      `SELECT x.currency,SUM(x.amount)::text AS amount FROM (
        SELECT 'INR'::text AS currency,COALESCE(SUM(opening_balance_minor),0) AS amount FROM core.parties WHERE organization_id=$1 AND kind='vendor'
        UNION ALL SELECT p.currency,SUM(p.total_minor) FROM finance.purchases p WHERE p.organization_id=$1 AND p.status IN ('posted','confirmed') GROUP BY p.currency
        UNION ALL SELECT 'INR'::text,-COALESCE(SUM(sp.amount_minor),0) FROM finance.supplier_payments sp WHERE sp.organization_id=$1
      ) x GROUP BY x.currency`,[org])).rows;
    const collection=(await query<{currency:string;amount:string}>(
      "SELECT i.currency,SUM(p.amount_minor)::text AS amount FROM finance.payments p JOIN finance.invoices i ON i.organization_id=p.organization_id AND i.id=p.invoice_id WHERE p.organization_id=$1 AND p.received_at::date=current_date GROUP BY i.currency",[org])).rows;
    return {receivable,payable,todays_collection:collection};
  }
}
