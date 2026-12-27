import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { branchScope, selectedBranch } from "./branch-scope";

const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const text=(value:unknown,max=100):value is string=>typeof value==="string"&&value.trim().length>0&&value.length<=max;
const date=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const modes=["cash","upi","bank_transfer","cheque","card","other"];

@Controller()
@UseGuards(AuthGuard)
export class ReceivablesController {
  @Patch("parties/:id")
  async updateCustomerCredit(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{creditDays?:number;creditLimitMinor?:number}){
    if(!uuid(id)||!Number.isInteger(body.creditDays)||body.creditDays!<0||body.creditDays!>365||!Number.isSafeInteger(body.creditLimitMinor)||body.creditLimitMinor!<0)throw new BadRequestException("Enter credit days from 0 to 365 and a non-negative credit limit in minor units.");
    const result=await query("UPDATE core.parties SET credit_days=$3,credit_limit_minor=$4 WHERE organization_id=$1 AND id=$2 AND kind='customer' RETURNING id,credit_days,credit_limit_minor",[req.principal.organizationId,id,body.creditDays,body.creditLimitMinor]);if(!result.rowCount)throw new NotFoundException("Customer not found in this workspace.");return result.rows[0];
  }

  @Get("customers/:id/ledger")
  async customerLedger(@Req() req:AuthedRequest,@Param("id") id:string){
    if(!uuid(id))throw new BadRequestException("Invalid customer ID.");const org=req.principal.organizationId;
    const customer=(await query("SELECT id,name,email,phone_e164,gstin,state,opening_balance_minor,credit_days,credit_limit_minor FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[org,id])).rows[0];
    if(!customer)throw new NotFoundException("Customer not found.");
    const invoices=(await query(`SELECT i.id,i.number,i.status,i.currency,i.issued_at,i.due_at,i.total_minor,i.paid_minor,COALESCE(c.credited_minor,0)::text AS credited_minor,GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0),0)::text AS pending_minor
      FROM finance.invoices i LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited_minor FROM finance.credit_notes cn WHERE organization_id=$1 AND status='issued' AND ${branchScope(req,"cn",3)} GROUP BY invoice_id)c ON c.invoice_id=i.id
      WHERE i.organization_id=$1 AND i.customer_id=$2 AND i.status IN('issued','paid') AND ${branchScope(req,"i",3)} ORDER BY i.issued_at DESC NULLS LAST,i.created_at DESC`,[org,id,selectedBranch(req)])).rows;
    const receipts=(await query(`SELECT r.id,r.receipt_number,r.amount_minor,r.payment_mode,r.reference,r.received_at,r.notes,
      COALESCE(SUM(a.amount_minor),0)::text AS allocated_minor,(r.amount_minor-COALESCE(SUM(a.amount_minor),0))::text AS advance_minor,
      COALESCE(json_agg(json_build_object('invoice_id',a.invoice_id,'invoice_number',i.number,'amount_minor',a.amount_minor)) FILTER(WHERE a.id IS NOT NULL),'[]'::json) AS allocations
      FROM finance.customer_receipts r LEFT JOIN finance.customer_payment_allocations a ON a.organization_id=r.organization_id AND a.receipt_id=r.id
      LEFT JOIN finance.invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id WHERE r.organization_id=$1 AND r.customer_id=$2 AND ${branchScope(req,"r",3)}
      GROUP BY r.id ORDER BY r.received_at DESC,r.created_at DESC`,[org,id,selectedBranch(req)])).rows;
    const legacy=(await query(`SELECT p.id,p.amount_minor,p.reference,p.payment_mode,p.received_at,i.number AS invoice_number,i.id AS invoice_id FROM finance.payments p JOIN finance.invoices i ON i.organization_id=p.organization_id AND i.id=p.invoice_id WHERE p.organization_id=$1 AND i.customer_id=$2 AND p.receipt_id IS NULL AND ${branchScope(req,"i",3)} ORDER BY p.received_at,p.id`,[org,id,selectedBranch(req)])).rows;
    const returns=(await query(`SELECT c.id,c.number,c.total_minor,c.issued_at,c.invoice_id,c.status FROM finance.credit_notes c WHERE c.organization_id=$1 AND c.customer_id=$2 AND c.note_type='sales_return' AND c.status='issued' AND ${branchScope(req,"c",3)} ORDER BY c.issued_at,c.id`,[org,id,selectedBranch(req)])).rows;
    const refunds=(await query(`SELECT r.id,r.amount_minor,r.paid_at,r.reference,n.number note_number FROM finance.return_refunds r JOIN finance.credit_notes n ON n.organization_id=r.organization_id AND n.id=r.document_id WHERE r.organization_id=$1 AND r.document_type='credit_note' AND r.direction='out' AND n.customer_id=$2 AND ${branchScope(req,"r",3)} ORDER BY r.paid_at,r.id`,[org,id,selectedBranch(req)])).rows;
    const unlinkedCredits=(await query(`SELECT COALESCE(SUM(total_minor),0)::text amount FROM finance.credit_notes c WHERE organization_id=$1 AND customer_id=$2 AND invoice_id IS NULL AND status='issued' AND ${branchScope(req,"c",3)}`,[org,id,selectedBranch(req)])).rows[0];
    const invoiced=invoices.reduce((sum,row)=>sum+Number(row.total_minor)-Number(row.credited_minor),0)-Number(unlinkedCredits?.amount||0);
    const receiptPaid=receipts.reduce((sum,row)=>sum+Number(row.amount_minor),0),legacyPaid=legacy.reduce((sum,row)=>sum+Number(row.amount_minor),0),refundPaid=refunds.reduce((sum,row)=>sum+Number(row.amount_minor),0);
    const entries=[...invoices.map(row=>({id:row.id,date:row.issued_at,type:"invoice",description:`Invoice ${row.number}`,debit_minor:row.total_minor,credit_minor:"0"})),
      ...returns.map(row=>({id:row.id,date:row.issued_at,type:"credit_note",description:`Credit note ${row.number}`,debit_minor:"0",credit_minor:row.total_minor})),
      ...receipts.map(row=>({id:row.id,date:row.received_at,type:"payment",description:`Receipt ${row.receipt_number}`,debit_minor:"0",credit_minor:row.amount_minor})),
      ...legacy.map(row=>({id:row.id,date:row.received_at,type:"payment",description:`Payment ${row.reference}`,debit_minor:"0",credit_minor:row.amount_minor})),
      ...refunds.map(row=>({id:row.id,date:row.paid_at,type:"refund",description:`Refund for credit note ${row.note_number}`,debit_minor:row.amount_minor,credit_minor:"0"}))].sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.id.localeCompare(b.id));
    let running=Number(customer.opening_balance_minor);const ledger=entries.map(row=>{running+=Number(row.debit_minor)-Number(row.credit_minor);return{...row,running_balance_minor:running};});
    const pending=Number(customer.opening_balance_minor)+invoiced-receiptPaid-legacyPaid+refundPaid;
    const unallocatedAdvance=receipts.reduce((sum,row)=>sum+Number(row.advance_minor),0);
    return {customer,invoices,receipts,legacy_payments:legacy,returns,refunds,entries:ledger,opening_balance_minor:customer.opening_balance_minor,invoiced_minor:invoiced,paid_minor:receiptPaid+legacyPaid-refundPaid,pending_minor:pending,advance_minor:Math.max(unallocatedAdvance,-pending,0)};
  }

  @Get("finance/customer-receipts")
  async receipts(@Req() req:AuthedRequest,@Query("customerId") customerId?:string){
    if(customerId&&!uuid(customerId))throw new BadRequestException("Invalid customer ID.");
    return(await query(`SELECT r.id,r.receipt_number,r.customer_id,p.name AS customer_name,r.amount_minor,r.payment_mode,r.reference,r.received_at,r.notes,
      COALESCE(SUM(a.amount_minor),0)::text AS allocated_minor,(r.amount_minor-COALESCE(SUM(a.amount_minor),0))::text AS advance_minor,
      COALESCE(json_agg(json_build_object('invoice_id',a.invoice_id,'invoice_number',i.number,'amount_minor',a.amount_minor)) FILTER(WHERE a.id IS NOT NULL),'[]'::json) AS allocations
      FROM finance.customer_receipts r JOIN core.parties p ON p.organization_id=r.organization_id AND p.id=r.customer_id
      LEFT JOIN finance.customer_payment_allocations a ON a.organization_id=r.organization_id AND a.receipt_id=r.id LEFT JOIN finance.invoices i ON i.organization_id=a.organization_id AND i.id=a.invoice_id
      WHERE r.organization_id=$1 AND($2::uuid IS NULL OR r.customer_id=$2) AND ${branchScope(req,"r",3)} GROUP BY r.id,p.name ORDER BY r.received_at DESC,r.created_at DESC`,[req.principal.organizationId,customerId||null,selectedBranch(req)])).rows;
  }

  @Post("finance/customer-receipts")
  async collectPayment(@Req() req:AuthedRequest,@Body() body:{customerId?:string;receiptNumber?:string;amountMinor?:number;paymentMode?:string;reference?:string;receivedAt?:string;notes?:string;allocations?:{invoiceId?:string;amountMinor?:number}[]}){
    this.validateReceipt(body);
    const org=req.principal.organizationId;return transaction(async client=>{
      const customer=await client.query("SELECT 1 FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[org,body.customerId]);if(!customer.rowCount)throw new NotFoundException("Customer not found in this workspace.");
      const ids=this.invoiceIds(body.allocations!);const invoices=await this.lockAndValidateInvoices(client,org,body.customerId!,body.allocations!,ids,req.principal.branchId);
      const receipt=await client.query<{id:string}>("INSERT INTO finance.customer_receipts(organization_id,branch_id,customer_id,receipt_number,amount_minor,payment_mode,reference,received_at,created_by,notes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",[org,req.principal.branchId,body.customerId,body.receiptNumber!.trim(),body.amountMinor,body.paymentMode,body.reference!.trim(),body.receivedAt,req.principal.userId,body.notes?.trim()||null]);
      await this.insertAllocations(client,org,receipt.rows[0].id,body,invoices,req.principal.userId);
      return{id:receipt.rows[0].id,receiptNumber:body.receiptNumber,amountMinor:body.amountMinor,allocationCount:body.allocations!.length,advanceMinor:body.amountMinor!-body.allocations!.reduce((sum,item)=>sum+item.amountMinor!,0)};
    }).catch((error:unknown)=>{if((error as{code?:string}).code==="23505")throw new ConflictException("Receipt number already exists in this workspace.");throw error;});
  }

  @Patch("finance/customer-receipts/:id")
  async editReceipt(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{amountMinor?:number;paymentMode?:string;reference?:string;receivedAt?:string;notes?:string;allocations?:{invoiceId?:string;amountMinor?:number}[]}){
    if(!uuid(id))throw new BadRequestException("Invalid receipt ID.");
    const org=req.principal.organizationId;return transaction(async client=>{
      const found=await client.query<{id:string;customer_id:string;receipt_number:string;amount_minor:string}>(`SELECT r.id,r.customer_id,r.receipt_number,r.amount_minor FROM finance.customer_receipts r WHERE r.organization_id=$1 AND r.id=$2 AND ${branchScope(req,"r",3)} FOR UPDATE`,[org,id,selectedBranch(req)]);const old=found.rows[0];if(!old)throw new NotFoundException("Receipt not found.");
      const next={...body,customerId:old.customer_id,receiptNumber:old.receipt_number};this.validateReceipt(next);
      const oldLinks=await client.query<{invoice_id:string}>("SELECT invoice_id FROM finance.customer_payment_allocations WHERE organization_id=$1 AND receipt_id=$2 ORDER BY invoice_id",[org,id]);const ids=[...new Set([...oldLinks.rows.map(row=>row.invoice_id),...this.invoiceIds(body.allocations!)])].sort();
      const locked=await client.query<{id:string;customer_id:string;number:string;status:string;total_minor:string;paid_minor:string}>(`SELECT i.id,i.customer_id,i.number,i.status,i.total_minor,i.paid_minor FROM finance.invoices i WHERE i.organization_id=$1 AND i.id=ANY($2::uuid[]) AND ${branchScope(req,"i",3)} ORDER BY i.id FOR UPDATE`,[org,ids,selectedBranch(req)]);
      if(locked.rowCount!==ids.length)throw new NotFoundException("An invoice linked to this receipt was not found.");
      await client.query("DELETE FROM finance.payments WHERE organization_id=$1 AND receipt_id=$2",[org,id]);await client.query("DELETE FROM finance.customer_payment_allocations WHERE organization_id=$1 AND receipt_id=$2",[org,id]);
      const touched=new Set(ids);for(const invoiceId of touched)await this.recalculateInvoice(client,org,invoiceId);
      const invoices=await this.lockAndValidateInvoices(client,org,old.customer_id,body.allocations!,this.invoiceIds(body.allocations!),req.principal.branchId);
      await client.query(`UPDATE finance.customer_receipts AS r SET amount_minor=$3,payment_mode=$4,reference=$5,received_at=$6,notes=$7,updated_at=now() WHERE organization_id=$1 AND id=$2 AND ${branchScope(req,"r",8)}`,[org,id,body.amountMinor,body.paymentMode,body.reference!.trim(),body.receivedAt,body.notes?.trim()||null,selectedBranch(req)]);
      await this.insertAllocations(client,org,id,{...next,allocations:body.allocations},invoices,req.principal.userId);
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'customer_payment_edited','customer_receipt',$3,$4)",[org,req.principal.userId,id,JSON.stringify({amountMinor:body.amountMinor,allocationCount:body.allocations!.length})]);
      return{id,receiptNumber:old.receipt_number,amountMinor:body.amountMinor,allocationCount:body.allocations!.length};
    }).catch((error:unknown)=>{if((error as{code?:string}).code==="23505")throw new ConflictException("Receipt reference already exists for this invoice.");throw error;});
  }

  @Delete("finance/customer-receipts/:id")
  async deleteReceipt(@Req() req:AuthedRequest,@Param("id") id:string){
    if(!uuid(id))throw new BadRequestException("Invalid receipt ID.");const org=req.principal.organizationId;return transaction(async client=>{
      const found=await client.query<{id:string}>(`SELECT r.id FROM finance.customer_receipts r WHERE r.organization_id=$1 AND r.id=$2 AND ${branchScope(req,"r",3)} FOR UPDATE`,[org,id,selectedBranch(req)]);if(!found.rowCount)throw new NotFoundException("Receipt not found.");
      const links=await client.query<{invoice_id:string}>("SELECT invoice_id FROM finance.customer_payment_allocations WHERE organization_id=$1 AND receipt_id=$2 ORDER BY invoice_id",[org,id]);
      await client.query("DELETE FROM finance.payments WHERE organization_id=$1 AND receipt_id=$2",[org,id]);await client.query("DELETE FROM finance.customer_payment_allocations WHERE organization_id=$1 AND receipt_id=$2",[org,id]);await client.query("DELETE FROM finance.customer_receipts WHERE organization_id=$1 AND id=$2",[org,id]);
      for(const row of links.rows)await this.recalculateInvoice(client,org,row.invoice_id);await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'customer_payment_deleted','customer_receipt',$3,$4)",[org,req.principal.userId,id,JSON.stringify({affectedInvoices:links.rows.length})]);return{deleted:true,id};
    });
  }

  @Get("finance/reports/outstanding")
  async outstanding(@Req() req:AuthedRequest,@Query("from") from?:string,@Query("to") to?:string,@Query("customerId") customerId?:string,@Query("overdueOnly") overdueOnly?:string,@Query("minMinor") minMinor?:string,@Query("maxMinor") maxMinor?:string,@Query("sort") sort?:string){
    if((from&&!date(from))||(to&&!date(to))||(customerId&&!uuid(customerId))||(minMinor!==undefined&&!/^\d+$/.test(minMinor))||(maxMinor!==undefined&&!/^\d+$/.test(maxMinor)))throw new BadRequestException("Invalid outstanding report filter.");
    const rows=(await query(`WITH open_rows AS(SELECT i.id,i.number,i.currency,i.issued_at::date AS invoice_date,i.due_at,p.id AS customer_id,p.name AS customer,i.total_minor,
      i.paid_minor::text AS received_minor,GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited_minor,0),0)::text AS pending_minor,
      GREATEST(current_date-i.due_at,0)::integer AS days_overdue
      FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited_minor FROM finance.credit_notes cn WHERE organization_id=$1 AND status='issued' AND ${branchScope(req,"cn",9)} GROUP BY invoice_id)c ON c.invoice_id=i.id
      WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND i.total_minor>i.paid_minor+COALESCE(c.credited_minor,0) AND ${branchScope(req,"i",9)})
      SELECT *,CASE WHEN days_overdue=0 THEN 'not_due' WHEN days_overdue<=30 THEN '0_30' WHEN days_overdue<=60 THEN '31_60' WHEN days_overdue<=90 THEN '61_90' ELSE '90_plus' END AS ageing_bucket
      FROM open_rows WHERE($2::date IS NULL OR invoice_date >= $2) AND($3::date IS NULL OR invoice_date <= $3) AND($4::uuid IS NULL OR customer_id=$4)
      AND($5::boolean=false OR days_overdue>0) AND($6::bigint IS NULL OR pending_minor::bigint >= $6) AND($7::bigint IS NULL OR pending_minor::bigint <= $7)
      ORDER BY CASE WHEN $8='balance' THEN pending_minor::bigint END DESC,days_overdue DESC,due_at,number`,[req.principal.organizationId,from||null,to||null,customerId||null,overdueOnly==="true",minMinor??null,maxMinor??null,sort||"due",selectedBranch(req)])).rows;
    return rows;
  }

  @Get("finance/reports/customer-outstanding")
  async customerOutstanding(@Req() req:AuthedRequest){return(await query(`WITH inv AS(SELECT i.customer_id,i.currency,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)) pending_minor,SUM(i.total_minor) billed_minor,SUM(i.paid_minor) received_minor,MAX(GREATEST(current_date-i.due_at,0))::int max_days_overdue
    FROM finance.invoices i LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited FROM finance.credit_notes cn WHERE organization_id=$1 AND status='issued' AND ${branchScope(req,"cn",2)} GROUP BY invoice_id)c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND ${branchScope(req,"i",2)} GROUP BY i.customer_id,i.currency)
    ,adv AS(SELECT customer_id,SUM(amount_minor-allocated_minor)::bigint amount FROM(SELECT r.customer_id,r.amount_minor,COALESCE(SUM(a.amount_minor),0)::bigint allocated_minor FROM finance.customer_receipts r LEFT JOIN finance.customer_payment_allocations a ON a.organization_id=r.organization_id AND a.receipt_id=r.id WHERE r.organization_id=$1 AND ${branchScope(req,"r",2)} GROUP BY r.id)q GROUP BY customer_id)
    SELECT p.id,p.name,COALESCE(inv.currency,'INR') currency,(CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN COALESCE(p.opening_balance_minor,0) ELSE 0 END)::text opening_balance_minor,COALESCE(inv.billed_minor,0)::text billed_minor,(COALESCE(inv.received_minor,0)+COALESCE(adv.amount,0))::text received_minor,(COALESCE(inv.pending_minor,0)+CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN COALESCE(p.opening_balance_minor,0) ELSE 0 END-COALESCE(adv.amount,0))::text pending_minor,COALESCE(inv.max_days_overdue,0) max_days_overdue
    FROM core.parties p LEFT JOIN inv ON inv.customer_id=p.id LEFT JOIN adv ON adv.customer_id=p.id WHERE p.organization_id=$1 AND p.kind='customer' ORDER BY (COALESCE(inv.pending_minor,0)+CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN COALESCE(p.opening_balance_minor,0) ELSE 0 END-COALESCE(adv.amount,0)) DESC,p.name`,[req.principal.organizationId,selectedBranch(req)])).rows;}

  @Get("finance/reports/collections")
  async collections(@Req() req:AuthedRequest,@Query("from") from?:string,@Query("to") to?:string,@Query("paymentMode") mode?:string){
    if((from&&!date(from))||(to&&!date(to))||(mode&&!modes.includes(mode)))throw new BadRequestException("Invalid collection report filter.");
    const rows=(await query(`SELECT r.id,r.receipt_number,r.customer_id,p.name customer_name,r.amount_minor,r.payment_mode,r.reference,r.received_at,r.notes,COALESCE(SUM(a.amount_minor),0)::text allocated_minor,(r.amount_minor-COALESCE(SUM(a.amount_minor),0))::text advance_minor
      FROM finance.customer_receipts r JOIN core.parties p ON p.organization_id=r.organization_id AND p.id=r.customer_id LEFT JOIN finance.customer_payment_allocations a ON a.organization_id=r.organization_id AND a.receipt_id=r.id
      WHERE r.organization_id=$1 AND($2::date IS NULL OR r.received_at >= $2) AND($3::date IS NULL OR r.received_at <= $3) AND($4::text IS NULL OR r.payment_mode=$4) AND ${branchScope(req,"r",5)} GROUP BY r.id,p.name ORDER BY r.received_at DESC,r.created_at DESC`,[req.principal.organizationId,from||null,to||null,mode||null,selectedBranch(req)])).rows;
    return{rows,by_mode:rows.reduce((result,row)=>{const key=row.payment_mode;result[key]=(result[key]||0)+Number(row.amount_minor);return result;},{} as Record<string,number>),total_minor:rows.reduce((sum,row)=>sum+Number(row.amount_minor),0)};
  }

  @Get("finance/payment-reminders")
  async reminderHistory(@Req() req:AuthedRequest,@Query("customerId") customerId?:string,@Query("invoiceId") invoiceId?:string){
    if((customerId&&!uuid(customerId))||(invoiceId&&!uuid(invoiceId)))throw new BadRequestException("Invalid reminder filter.");return(await query(`SELECT l.id,l.customer_id,p.name customer_name,l.invoice_id,i.number invoice_number,l.share_url,l.message,l.created_at FROM finance.payment_reminder_log l JOIN core.parties p ON p.organization_id=l.organization_id AND p.id=l.customer_id JOIN finance.invoices i ON i.organization_id=l.organization_id AND i.id=l.invoice_id WHERE l.organization_id=$1 AND($2::uuid IS NULL OR l.customer_id=$2) AND($3::uuid IS NULL OR l.invoice_id=$3) AND ${branchScope(req,"i",4)} ORDER BY l.created_at DESC`,[req.principal.organizationId,customerId||null,invoiceId||null,selectedBranch(req)])).rows;
  }

  @Post("customers/:customerId/invoices/:invoiceId/reminder-link")
  async reminderLink(@Req() req:AuthedRequest,@Param("customerId") customerId:string,@Param("invoiceId") invoiceId:string){
    if(!uuid(customerId)||!uuid(invoiceId))throw new BadRequestException("Invalid customer or invoice ID.");const org=req.principal.organizationId;
    const row=(await query<{id:string;number:string;due_at:string;currency:string;pending_minor:string;name:string;phone_e164:string|null;organization_name:string}>(`SELECT i.id,i.number,i.due_at,i.currency,GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)::text pending_minor,p.name,p.phone_e164,o.name organization_name FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id JOIN core.organizations o ON o.id=i.organization_id LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited FROM finance.credit_notes WHERE organization_id=$1 AND status='issued' GROUP BY invoice_id)c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.id=$2 AND i.customer_id=$3 AND i.status IN('issued','paid') AND ${branchScope(req,"i",4)}`,[org,invoiceId,customerId,selectedBranch(req)])).rows[0];
    if(!row)throw new NotFoundException("Open invoice not found for this customer.");if(!row.phone_e164)throw new BadRequestException("Add a customer phone number before creating a WhatsApp reminder.");if(Number(row.pending_minor)<=0)throw new ConflictException("This invoice has no outstanding balance.");
    const amount=new Intl.NumberFormat("en-IN",{style:"currency",currency:row.currency.trim()}).format(Number(row.pending_minor)/100);const due=new Date(`${String(row.due_at).slice(0,10)}T00:00:00Z`).toLocaleDateString("en-IN",{timeZone:"UTC"});const message=`Hello ${row.name}, a polite reminder from ${row.organization_name}: invoice ${row.number} has ${amount} pending, due on ${due}. Please let us know if you need any details. Thank you.`;const phone=row.phone_e164.replace(/\D/g,"");const url=`https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    await query("INSERT INTO finance.payment_reminder_log(organization_id,customer_id,invoice_id,share_url,message,created_by) VALUES($1,$2,$3,$4,$5,$6)",[org,customerId,invoiceId,url,message,req.principal.userId]);return{url,message};
  }

  @Get("finance/credit-control")
  async creditControl(@Req() req:AuthedRequest){return(await query("SELECT block_credit_over_limit FROM core.organizations WHERE id=$1",[req.principal.organizationId])).rows[0]||{block_credit_over_limit:false};}
  @Patch("finance/credit-control")
  async updateCreditControl(@Req() req:AuthedRequest,@Body() body:{blockCreditOverLimit?:boolean}){if(typeof body.blockCreditOverLimit!=="boolean")throw new BadRequestException("Choose whether to block invoices over the credit limit.");return(await query("UPDATE core.organizations SET block_credit_over_limit=$2 WHERE id=$1 RETURNING block_credit_over_limit",[req.principal.organizationId,body.blockCreditOverLimit])).rows[0];}

  @Get("finance/dashboard/summary")
  async dashboardSummary(@Req() req:AuthedRequest){
    const org=req.principal.organizationId,branch=req.principal.branchId;const receivable=(await query<{currency:string;amount:string}>(`WITH b AS(SELECT i.currency,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0))amount FROM finance.invoices i LEFT JOIN(SELECT cn.invoice_id,SUM(cn.total_minor)credited FROM finance.credit_notes cn WHERE cn.organization_id=$1 AND cn.status='issued' AND ${branchScope(req,"cn",2)} GROUP BY cn.invoice_id)c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND ${branchScope(req,"i",2)} GROUP BY i.currency UNION ALL SELECT 'INR',COALESCE(SUM(CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN opening_balance_minor ELSE 0 END),0) FROM core.parties WHERE organization_id=$1 AND kind='customer' UNION ALL SELECT 'INR'::char(3),-COALESCE(SUM(r.amount_minor-COALESCE(a.allocated,0)),0) FROM finance.customer_receipts r LEFT JOIN(SELECT receipt_id,SUM(amount_minor)allocated FROM finance.customer_payment_allocations WHERE organization_id=$1 GROUP BY receipt_id)a ON a.receipt_id=r.id WHERE r.organization_id=$1 AND ${branchScope(req,"r",2)})SELECT currency,SUM(amount)::text amount FROM b GROUP BY currency`,[org,branch])).rows;
    const payable=(await query(`SELECT x.currency,SUM(x.amount)::text amount FROM(SELECT 'INR'::text currency,COALESCE(SUM(CASE WHEN $2::uuid IS NULL OR $2::uuid=(SELECT id FROM core.branches WHERE organization_id=$1 AND is_default) THEN opening_balance_minor ELSE 0 END),0)amount FROM core.parties WHERE organization_id=$1 AND kind='vendor' UNION ALL SELECT p.currency,SUM(p.total_minor) FROM finance.purchases p WHERE p.organization_id=$1 AND p.status IN('posted','confirmed') AND ${branchScope(req,"p",2)} GROUP BY p.currency UNION ALL SELECT 'INR'::text,-COALESCE(SUM(sp.amount_minor),0) FROM finance.supplier_payments sp WHERE sp.organization_id=$1 AND ${branchScope(req,"sp",2)})x GROUP BY x.currency`,[org,branch])).rows;
    const collection=(await query(`SELECT 'INR' currency,COALESCE(SUM(r.amount_minor),0)::text amount FROM finance.customer_receipts r WHERE r.organization_id=$1 AND r.received_at=current_date AND ${branchScope(req,"r",2)} UNION ALL SELECT i.currency,COALESCE(SUM(p.amount_minor),0)::text FROM finance.payments p JOIN finance.invoices i ON i.organization_id=p.organization_id AND i.id=p.invoice_id WHERE p.organization_id=$1 AND p.receipt_id IS NULL AND p.received_at::date=current_date AND ${branchScope(req,"p",2)} GROUP BY i.currency`,[org,branch])).rows;
    const month=(await query(`SELECT COALESCE(SUM(amount_minor),0)::text amount FROM finance.customer_receipts r WHERE organization_id=$1 AND date_trunc('month',received_at)=date_trunc('month',current_date) AND ${branchScope(req,"r",2)}`,[org,branch])).rows[0];
    const outstanding=(await query<{overdue:string;due_today:string}>(`SELECT COALESCE(SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)) FILTER(WHERE i.due_at<current_date),0)::text overdue,COALESCE(SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)) FILTER(WHERE i.due_at=current_date),0)::text due_today FROM finance.invoices i LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited FROM finance.credit_notes cn WHERE cn.organization_id=$1 AND cn.status='issued' AND ${branchScope(req,"cn",2)} GROUP BY invoice_id)c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND ${branchScope(req,"i",2)}`,[org,branch])).rows[0];
    const top=(await query(`SELECT p.id,p.name,i.currency,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0))::text pending_minor FROM finance.invoices i JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id LEFT JOIN(SELECT invoice_id,SUM(total_minor)credited FROM finance.credit_notes cn WHERE cn.organization_id=$1 AND cn.status='issued' AND ${branchScope(req,"cn",2)} GROUP BY invoice_id)c ON c.invoice_id=i.id WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND ${branchScope(req,"i",2)} GROUP BY p.id,p.name,i.currency ORDER BY SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.credited,0),0)) DESC LIMIT 5`,[org,branch])).rows;
    const recent=(await query(`SELECT r.id,r.receipt_number,r.amount_minor,r.payment_mode,r.received_at,p.id customer_id,p.name customer_name FROM finance.customer_receipts r JOIN core.parties p ON p.organization_id=r.organization_id AND p.id=r.customer_id WHERE r.organization_id=$1 AND ${branchScope(req,"r",2)} ORDER BY r.received_at DESC,r.created_at DESC LIMIT 10`,[org,branch])).rows;
    return{receivable,payable,todays_collection:collection,overdue_amount:outstanding?.overdue||"0",due_today:outstanding?.due_today||"0",collected_month:month?.amount||"0",top_customers:top,recent_payments:recent};
  }

  private validateReceipt(body:{customerId?:string;receiptNumber?:string;amountMinor?:number;paymentMode?:string;reference?:string;receivedAt?:string;notes?:string;allocations?:{invoiceId?:string;amountMinor?:number}[]}){
    if(!uuid(body.customerId)||!text(body.receiptNumber,40)||!Number.isSafeInteger(body.amountMinor)||(body.amountMinor||0)<1||!modes.includes(body.paymentMode||"")||!text(body.reference,100)||!date(body.receivedAt)||(body.notes!==undefined&&typeof body.notes!=="string")||!Array.isArray(body.allocations)||body.allocations.length>100||body.allocations.some(a=>!uuid(a.invoiceId)||!Number.isSafeInteger(a.amountMinor)||(a.amountMinor||0)<1))throw new BadRequestException("Enter a customer, receipt number, positive amount, payment method, reference and date; invoice allocations are optional.");
    const allocated=body.allocations!.reduce((sum,item)=>sum+item.amountMinor!,0);if(allocated>body.amountMinor!)throw new BadRequestException("Invoice allocations cannot exceed the payment amount. Record any remainder as an advance.");
  }
  private invoiceIds(allocations:{invoiceId?:string;amountMinor?:number}[]){const ids=allocations.map(item=>item.invoiceId!);if(new Set(ids).size!==ids.length)throw new BadRequestException("Each invoice can appear only once in a receipt.");return ids.sort();}
  private async lockAndValidateInvoices(client:import("pg").PoolClient,org:string,customerId:string,allocations:{invoiceId?:string;amountMinor?:number}[],ids:string[],branchId:string|null){
    const found=await client.query<{id:string;customer_id:string;number:string;currency:string;status:string;total_minor:string;paid_minor:string}>("SELECT id,customer_id,number,currency,status,total_minor,paid_minor FROM finance.invoices WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND ($3::uuid IS NULL OR branch_id=$3) ORDER BY id FOR UPDATE",[org,ids,branchId]);if(found.rowCount!==ids.length)throw new NotFoundException("One or more invoices were not found in this workspace branch.");const map=new Map(found.rows.map(row=>[row.id,row]));
    for(const allocation of allocations){const inv=map.get(allocation.invoiceId!)!;if(inv.customer_id!==customerId)throw new ConflictException(`Invoice ${inv.number} belongs to another customer.`);if(!["issued","paid"].includes(inv.status))throw new ConflictException(`Invoice ${inv.number} is not open for payment.`);const credits=await client.query<{amount:string}>("SELECT COALESCE(SUM(total_minor),0)::text amount FROM finance.credit_notes WHERE organization_id=$1 AND invoice_id=$2 AND status='issued'",[org,inv.id]);const pending=Number(inv.total_minor)-Number(inv.paid_minor)-Number(credits.rows[0].amount);if(allocation.amountMinor!>pending)throw new ConflictException(`Payment allocation for ${inv.number} exceeds its pending balance of ${pending} minor units.`);}
    if(new Set(found.rows.map(row=>row.currency.trim())).size>1)throw new ConflictException("A payment cannot allocate across different invoice currencies.");return map;
  }
  private async insertAllocations(client:import("pg").PoolClient,org:string,id:string,body:{receiptNumber?:string;amountMinor?:number;paymentMode?:string;reference?:string;receivedAt?:string;allocations?:{invoiceId?:string;amountMinor?:number}[]},invoices:Map<string,{id:string;number:string;paid_minor:string;total_minor:string}>,userId:string){
    for(const allocation of body.allocations||[]){const invoice=invoices.get(allocation.invoiceId!)!;await client.query("INSERT INTO finance.customer_payment_allocations(organization_id,receipt_id,invoice_id,amount_minor) VALUES($1,$2,$3,$4)",[org,id,invoice.id,allocation.amountMinor]);await client.query("INSERT INTO finance.payments(organization_id,invoice_id,amount_minor,reference,payment_mode,received_at,receipt_id) VALUES($1,$2,$3,$4,$5,$6,$7)",[org,invoice.id,allocation.amountMinor,`${body.receiptNumber}-${id}-${invoice.id}`,body.paymentMode,body.receivedAt,id]);const paid=Number(invoice.paid_minor)+allocation.amountMinor!;await client.query("UPDATE finance.invoices SET paid_minor=$3,status=CASE WHEN $3>=total_minor THEN 'paid' ELSE 'issued' END WHERE organization_id=$1 AND id=$2",[org,invoice.id,paid]);}
    await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'customer_payment_received','customer_receipt',$3,$4)",[org,userId,id,JSON.stringify({amountMinor:body.amountMinor,allocations:body.allocations?.length||0})]);
  }
  private async recalculateInvoice(client:import("pg").PoolClient,org:string,id:string){const row=await client.query<{total_minor:string;status:string;paid:string;credited:string}>("SELECT i.total_minor,i.status,COALESCE(SUM(p.amount_minor),0)::text paid,COALESCE((SELECT SUM(cn.total_minor) FROM finance.credit_notes cn WHERE cn.organization_id=i.organization_id AND cn.invoice_id=i.id AND cn.status='issued'),0)::text credited FROM finance.invoices i LEFT JOIN finance.payments p ON p.organization_id=i.organization_id AND p.invoice_id=i.id WHERE i.organization_id=$1 AND i.id=$2 GROUP BY i.id",[org,id]);if(!row.rowCount)return;const r=row.rows[0];const paid=Number(r.paid);const status=r.status==="void"?"void":paid>=Number(r.total_minor)-Number(r.credited)?"paid":"issued";await client.query("UPDATE finance.invoices SET paid_minor=$3,status=$4 WHERE organization_id=$1 AND id=$2",[org,id,paid,status]);}
}
