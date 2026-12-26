import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { PoolClient } from "pg";
import { AuthGuard, AuthedRequest, Principal } from "./auth";
import { enforcePermission } from "./permissions";
import { calculateInvoiceForWorkspace, insertInvoiceLines } from "./finance";
import { query, transaction } from "./db";
import { recordStockMovement } from "./stock";
import { randomUUID } from "node:crypto";

type PosLineInput={productId?:string;quantity?:number;lineDiscountMinor?:number};
type TenderInput={mode?:string;amountMinor?:number;reference?:string};
const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validText=(value:unknown,max=120):value is string=>typeof value==="string"&&value.trim().length>0&&value.length<=max;
const minor=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const isoDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value);
const orgOf=(req:AuthedRequest)=>req.principal.organizationId;

function validateLines(lines:PosLineInput[]|undefined){
  if(!Array.isArray(lines)||lines.length<1||lines.length>100||lines.some(line=>!uuid(line.productId)||!Number.isSafeInteger(line.quantity)||Number(line.quantity)<1||Number(line.quantity)>100000||!minor(line.lineDiscountMinor??0)))throw new BadRequestException("Choose products and enter positive whole quantities and valid discounts.");
}
function validateCart(body:{customerId?:string|null;walkInName?:string;counterId?:string;lines?:PosLineInput[];discountMinor?:number}){
  if(body.customerId!==undefined&&body.customerId!==null&&!uuid(body.customerId))throw new BadRequestException("Choose a valid customer.");
  if(body.walkInName!==undefined&&(!validText(body.walkInName,160)))throw new BadRequestException("Walk-in customer name must be 1–160 characters.");
  if(body.counterId!==undefined&&!validText(body.counterId,80))throw new BadRequestException("Counter name must be 1–80 characters.");
  if(body.discountMinor!==undefined&&!minor(body.discountMinor))throw new BadRequestException("Enter a non-negative discount amount.");
  validateLines(body.lines);
}
async function nextInvoiceNumber(client:PoolClient,org:string){
  const year=new Date().getUTCFullYear();
  const row=await client.query<{next_number:string}>("INSERT INTO finance.pos_invoice_number_sequences(organization_id,sequence_year,next_number) VALUES($1,$2,2) ON CONFLICT(organization_id,sequence_year) DO UPDATE SET next_number=finance.pos_invoice_number_sequences.next_number+1 RETURNING next_number-1 AS next_number",[org,year]);
  return `INV-POS-${year}-${String(row.rows[0].next_number).padStart(6,"0")}`;
}
async function getOrCreateWalkin(client:PoolClient,org:string,walkInName:string){
  const found=await client.query<{id:string}>("SELECT id FROM core.parties WHERE organization_id=$1 AND is_pos_walkin=true FOR UPDATE",[org]);
  if(found.rowCount)return found.rows[0].id;
  const created=await client.query<{id:string}>("INSERT INTO core.parties(organization_id,kind,name,is_pos_walkin,country_code) VALUES($1,'customer',$2,true,'IN') RETURNING id",[org,walkInName||"Walk-in customer"]);
  return created.rows[0].id;
}
async function ownedBill(client:PoolClient,org:string,id:string,principal:Principal,lock=false){
  const row=await client.query<any>(`SELECT * FROM finance.pos_bills WHERE organization_id=$1 AND id=$2${lock?" FOR UPDATE":""}`,[org,id]);
  if(!row.rowCount)throw new NotFoundException("POS bill not found in this workspace.");
  if(row.rows[0].cashier_user_id!==principal.userId&&!principal.platformAdmin)enforcePermission(principal.role,"pos.dayclose.all",principal);
  return row.rows[0];
}

@Controller()
@UseGuards(AuthGuard)
export class PosController{
  @Get("pos/products")
  async products(@Req() req:AuthedRequest,@Query("q") q?:string){
    enforcePermission(req.principal.role,"pos.use",req.principal);
    const term=q?.trim()||null;
    return(await query(`SELECT p.id,p.sku,p.barcode,p.name,p.category,p.unit,p.hsn_code,p.gst_rate_bps,p.sale_price_minor,p.is_active,
      COALESCE(SUM(m.quantity_delta),0)::int stock_on_hand,
      COALESCE((SELECT SUM(r.quantity_reserved) FROM inventory.stock_reservations r JOIN finance.sales_orders o ON o.organization_id=r.organization_id AND o.id=r.sales_order_id WHERE r.organization_id=p.organization_id AND r.product_id=p.id AND ($3::uuid IS NULL OR r.branch_id=$3) AND o.status IN('confirmed','partially_invoiced','on_hold')),0)::int reserved_quantity,
      (COALESCE(SUM(m.quantity_delta),0)-COALESCE((SELECT SUM(r.quantity_reserved) FROM inventory.stock_reservations r JOIN finance.sales_orders o ON o.organization_id=r.organization_id AND o.id=r.sales_order_id WHERE r.organization_id=p.organization_id AND r.product_id=p.id AND ($3::uuid IS NULL OR r.branch_id=$3) AND o.status IN('confirmed','partially_invoiced','on_hold')),0))::int available_stock
      FROM inventory.products p LEFT JOIN inventory.stock_movements m ON m.organization_id=p.organization_id AND m.product_id=p.id AND ($3::uuid IS NULL OR m.branch_id=$3)
      WHERE p.organization_id=$1 AND p.is_active AND ($2::text IS NULL OR p.barcode ILIKE '%'||$2||'%' OR p.sku ILIKE '%'||$2||'%' OR p.name ILIKE '%'||$2||'%' OR p.category ILIKE '%'||$2||'%')
      GROUP BY p.id ORDER BY lower(p.name),p.sku LIMIT 500`,[orgOf(req),term,req.principal.branchId])).rows;
  }

  @Get("pos/settings")
  async settings(@Req() req:AuthedRequest){
    enforcePermission(req.principal.role,"pos.use",req.principal);
    return(await query("SELECT pos_discount_limit_bps FROM core.organizations WHERE id=$1",[orgOf(req)])).rows[0];
  }

  @Patch("pos/settings")
  async updateSettings(@Req() req:AuthedRequest,@Body() body:{discountLimitBps?:number}){
    enforcePermission(req.principal.role,"settings.workspace",req.principal);
    if(!Number.isSafeInteger(body.discountLimitBps)||Number(body.discountLimitBps)<0||Number(body.discountLimitBps)>10000)throw new BadRequestException("Discount limit must be between 0 and 100 percent.");
    const updated=await query("UPDATE core.organizations SET pos_discount_limit_bps=$2 WHERE id=$1 RETURNING pos_discount_limit_bps",[orgOf(req),body.discountLimitBps]);
    await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'pos_discount_limit_changed','organization',$3)",[orgOf(req),req.principal.userId,JSON.stringify({discountLimitBps:body.discountLimitBps})]);
    return updated.rows[0];
  }

  @Get("pos/bills/held")
  async held(@Req() req:AuthedRequest){
    enforcePermission(req.principal.role,"pos.hold",req.principal);
    const all=!!req.principal.platformAdmin||["owner","admin","manager"].includes(req.principal.role);
    return(await query("SELECT b.id,b.counter_id,b.walk_in_name,b.cart,b.created_at,b.updated_at,u.email cashier FROM finance.pos_bills b JOIN core.users u ON u.id=b.cashier_user_id WHERE b.organization_id=$1 AND b.status='held' AND ($4::uuid IS NULL OR b.branch_id=$4) AND ($2::boolean OR b.cashier_user_id=$3) ORDER BY b.updated_at DESC LIMIT 100",[orgOf(req),all,req.principal.userId,req.principal.branchId])).rows;
  }

  @Post("pos/bills/hold")
  async hold(@Req() req:AuthedRequest,@Body() body:{billId?:string;idempotencyKey?:string;customerId?:string|null;walkInName?:string;counterId?:string;discountMinor?:number;lines?:PosLineInput[]}){
    enforcePermission(req.principal.role,"pos.hold",req.principal);validateCart(body);
    const key=body.idempotencyKey||randomUUID();if(!validText(key,100))throw new BadRequestException("Invalid POS bill key.");
    return transaction(async client=>{
      if(body.customerId){const customer=await client.query("SELECT 1 FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[orgOf(req),body.customerId]);if(!customer.rowCount)throw new BadRequestException("Choose a customer in this workspace.");}
      let row:any;
      if(body.billId){if(!uuid(body.billId))throw new BadRequestException("Invalid POS bill ID.");row=await ownedBill(client,orgOf(req),body.billId,req.principal,true);if(row.status==="completed")throw new ConflictException("A completed POS bill cannot be held again.");if(row.status==="cancelled")throw new ConflictException("A cancelled POS bill cannot be held.");
        const saved=await client.query("UPDATE finance.pos_bills SET idempotency_key=$3,customer_id=$4,walk_in_name=$5,counter_id=$6,cart=$7::jsonb,status='held',updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id,idempotency_key,status",[orgOf(req),body.billId,key,body.customerId||null,body.walkInName?.trim()||null,body.counterId?.trim()||"main",JSON.stringify({lines:body.lines,discountMinor:body.discountMinor||0})]);
        await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'pos_bill_held','pos_bill',$3,$4)",[orgOf(req),req.principal.userId,body.billId,JSON.stringify({counterId:body.counterId||"main"})]);return saved.rows[0];
      }
      const saved=await client.query("INSERT INTO finance.pos_bills(organization_id,branch_id,idempotency_key,cashier_user_id,counter_id,customer_id,walk_in_name,cart,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'held') RETURNING id,idempotency_key,status",[orgOf(req),req.principal.branchId,key,req.principal.userId,body.counterId?.trim()||"main",body.customerId||null,body.walkInName?.trim()||null,JSON.stringify({lines:body.lines,discountMinor:body.discountMinor||0})]);row=saved.rows[0];
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'pos_bill_held','pos_bill',$3,$4)",[orgOf(req),req.principal.userId,row.id,JSON.stringify({counterId:body.counterId||"main"})]);return row;
    });
  }

  @Post("pos/bills/:id/resume")
  async resume(@Req() req:AuthedRequest,@Param("id") id:string){
    enforcePermission(req.principal.role,"pos.hold",req.principal);if(!uuid(id))throw new BadRequestException("Invalid POS bill ID.");
    return transaction(async client=>{const bill=await ownedBill(client,orgOf(req),id,req.principal,true);if(bill.status!=="held")throw new ConflictException("This bill is not on hold.");const updated=await client.query("UPDATE finance.pos_bills SET status='active',updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id,idempotency_key,counter_id,customer_id,walk_in_name,cart,status",[orgOf(req),id]);await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'pos_bill_resumed','pos_bill',$3)",[orgOf(req),req.principal.userId,id]);return updated.rows[0];});
  }

  @Post("pos/complete")
  async complete(@Req() req:AuthedRequest,@Body() body:{billId?:string;idempotencyKey?:string;customerId?:string|null;walkInName?:string;counterId?:string;lines?:PosLineInput[];discountMinor?:number;tenders?:TenderInput[];creditMinor?:number;cashTenderedMinor?:number}){
    enforcePermission(req.principal.role,"pos.use",req.principal);validateCart(body);
    if(body.billId&&!uuid(body.billId))throw new BadRequestException("Invalid POS bill ID.");
    if(!validText(body.idempotencyKey,100)||!Array.isArray(body.tenders)||body.tenders.length>5||body.tenders.some(item=>!['cash','upi','card'].includes(item.mode||'')||!Number.isSafeInteger(item.amountMinor)||Number(item.amountMinor)<=0||(item.reference!==undefined&&!validText(item.reference,100)))||!minor(body.creditMinor??0)||!minor(body.cashTenderedMinor??0))throw new BadRequestException("Enter valid payment amounts and payment methods.");
    const org=orgOf(req);const lines=body.lines!;
    return transaction(async client=>{
      let bill:any;
      if(body.billId){bill=await ownedBill(client,org,body.billId,req.principal,true);if(bill.status==='completed')return{alreadyCompleted:true,billId:bill.id,invoiceId:bill.invoice_id};if(!['active','held'].includes(bill.status))throw new ConflictException("This POS bill cannot be completed.");}
      else{
        await client.query("INSERT INTO finance.pos_bills(organization_id,branch_id,idempotency_key,cashier_user_id,counter_id,customer_id,walk_in_name,cart,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'active') ON CONFLICT(organization_id,idempotency_key) DO NOTHING",[org,req.principal.branchId,body.idempotencyKey,req.principal.userId,body.counterId?.trim()||"main",body.customerId||null,body.walkInName?.trim()||null,JSON.stringify({lines,discountMinor:body.discountMinor||0})]);
        bill=(await client.query("SELECT * FROM finance.pos_bills WHERE organization_id=$1 AND idempotency_key=$2 AND ($3::uuid IS NULL OR branch_id=$3) FOR UPDATE",[org,body.idempotencyKey,req.principal.branchId])).rows[0];
        if(bill.cashier_user_id!==req.principal.userId&&!req.principal.platformAdmin)throw new ForbiddenException("This POS bill belongs to another cashier.");
        if(bill.status==='completed')return{alreadyCompleted:true,billId:bill.id,invoiceId:bill.invoice_id};
        if(bill.status==='cancelled')throw new ConflictException("This POS bill was cancelled.");
        await client.query("UPDATE finance.pos_bills SET customer_id=$3,walk_in_name=$4,counter_id=$5,cart=$6::jsonb,updated_at=now() WHERE organization_id=$1 AND id=$2",[org,bill.id,body.customerId||null,body.walkInName?.trim()||null,body.counterId?.trim()||bill.counter_id,JSON.stringify({lines,discountMinor:body.discountMinor||0})]);
      }
      const customerId=body.customerId||bill.customer_id||null;
      if((body.creditMinor||0)>0){if(!customerId)throw new BadRequestException("Select a customer before using credit at the counter.");enforcePermission(req.principal.role,"pos.credit_sale",req.principal);}
      const ids=[...new Set(lines.map(line=>line.productId!))].sort();
      const products=await client.query<any>("SELECT id,sku,barcode,name,unit,hsn_code,gst_rate_bps,sale_price_minor,is_active FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE",[org,ids]);
      if(products.rowCount!==ids.length||products.rows.some(p=>!p.is_active))throw new BadRequestException("A selected product is missing, inactive, or belongs to another workspace.");
      const byId=new Map(products.rows.map(p=>[p.id,p]));
      const invoiceLines=lines.map(line=>{const product=byId.get(line.productId);return{productId:product.id,description:product.name,quantity:Number(line.quantity),unitPriceMinor:Number(product.sale_price_minor),lineDiscountMinor:Number(line.lineDiscountMinor||0),hsnCode:product.hsn_code,gstRateBps:Number(product.gst_rate_bps)};});
      const discountMinor=Number(body.discountMinor||0);
      const base=invoiceLines.reduce((sum,line)=>sum+line.quantity*line.unitPriceMinor,0);
      const itemDiscount=invoiceLines.reduce((sum,line)=>sum+line.lineDiscountMinor,0);
      if(!Number.isSafeInteger(base)||!Number.isSafeInteger(itemDiscount)||itemDiscount+discountMinor>base)throw new BadRequestException("Discount cannot exceed the cart value.");
      const orgSettings=(await client.query<{allow_negative_stock:boolean;pos_discount_limit_bps:number}>("SELECT allow_negative_stock,pos_discount_limit_bps FROM core.organizations WHERE id=$1",[org])).rows[0];
      const discountBps=base?Math.ceil((itemDiscount+discountMinor)*10000/base):0;
      if(discountBps>Number(orgSettings.pos_discount_limit_bps)){enforcePermission(req.principal.role,"pos.discount.override",req.principal);await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'pos_discount_override','pos_bill',$3,$4)",[org,req.principal.userId,bill.id,JSON.stringify({discountMinor:itemDiscount+discountMinor,discountBps})]);}
      const stockTotals=new Map<string,number>();for(const line of invoiceLines)stockTotals.set(line.productId!, (stockTotals.get(line.productId!)||0)+line.quantity);
      for(const [productId,quantity] of stockTotals){const stock=await client.query<{quantity:number}>("SELECT COALESCE(SUM(quantity_delta),0)::int quantity FROM inventory.stock_movements WHERE organization_id=$1 AND product_id=$2 AND ($3::uuid IS NULL OR branch_id=$3)",[org,productId,req.principal.branchId]);const reserved=await client.query<{quantity:number}>("SELECT COALESCE(SUM(r.quantity_reserved),0)::int quantity FROM inventory.stock_reservations r JOIN finance.sales_orders o ON o.organization_id=r.organization_id AND o.id=r.sales_order_id WHERE r.organization_id=$1 AND r.product_id=$2 AND ($3::uuid IS NULL OR r.branch_id=$3) AND o.status IN('confirmed','partially_invoiced','on_hold')",[org,productId,req.principal.branchId]);const available=stock.rows[0].quantity-reserved.rows[0].quantity;if(!orgSettings.allow_negative_stock&&quantity>available)throw new ConflictException(`${byId.get(productId).name} has ${available} available, but the cart needs ${quantity}.`);}
      const actualCustomer=customerId||await getOrCreateWalkin(client,org,body.walkInName?.trim()||bill.walk_in_name||"Walk-in customer");
      const totals=await calculateInvoiceForWorkspace(client,org,actualCustomer,invoiceLines,discountMinor,"INR");
      const tenders=body.tenders||[];const paidMinor=tenders.reduce((sum,tender)=>sum+Number(tender.amountMinor),0);const creditMinor=Number(body.creditMinor||0);
      if(paidMinor+creditMinor!==totals.totalMinor)throw new BadRequestException(`Payments and credit must add up to the invoice total of ${totals.totalMinor} paise.`);
      const cashApplied=tenders.filter(t=>t.mode==='cash').reduce((sum,t)=>sum+Number(t.amountMinor),0);const cashTendered=Number(body.cashTenderedMinor||cashApplied);
      if(cashTendered<cashApplied)throw new BadRequestException("Cash tendered cannot be less than the cash amount applied.");
      const customer=(await client.query<{credit_days:number}>("SELECT credit_days FROM core.parties WHERE organization_id=$1 AND id=$2 AND kind='customer'",[org,actualCustomer])).rows[0];
      if(!customer)throw new BadRequestException("Customer not found in this workspace.");
      const number=await nextInvoiceNumber(client,org);
      const created=await client.query<{id:string}>("INSERT INTO finance.invoices(organization_id,branch_id,customer_id,number,status,currency,due_at,discount_minor,taxable_minor,cgst_rate_bps,cgst_minor,sgst_rate_bps,sgst_minor,igst_rate_bps,igst_minor,total_minor,paid_minor,place_of_supply_state,supply_type,round_off_minor,total_words,issued_at) VALUES($1,$2,$3,$4,$5,'INR',current_date+$6::int,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,now()) RETURNING id",[org,req.principal.branchId,actualCustomer,number,paidMinor===totals.totalMinor?'paid':'issued',customer.credit_days||0,discountMinor,totals.taxableMinor,totals.cgstRateBps,totals.cgstMinor,totals.sgstRateBps,totals.sgstMinor,totals.igstRateBps,totals.igstMinor,totals.totalMinor,paidMinor,totals.placeOfSupplyState,totals.supplyType,totals.roundOffMinor,totals.totalWords]);
      const invoiceId=created.rows[0].id;await insertInvoiceLines(client,org,invoiceId,totals.lines);
      for(const [index,tender] of tenders.entries())await client.query("INSERT INTO finance.payments(organization_id,invoice_id,amount_minor,reference,payment_mode) VALUES($1,$2,$3,$4,$5)",[org,invoiceId,tender.amountMinor, tender.reference?.trim()||`POS-${bill.id}-${index+1}`,tender.mode==='card'?'card':tender.mode]);
      for(const [productId,quantity] of stockTotals)await recordStockMovement(client,{organizationId:org,branchId:req.principal.branchId,productId,quantityDelta:-quantity,movementType:"sale",reason:`POS invoice ${number}`,userId:req.principal.userId,referenceType:"invoice",referenceId:invoiceId});
      const updated=await client.query("UPDATE finance.pos_bills SET customer_id=$3,walk_in_name=$4,status='completed',invoice_id=$5,cash_tendered_minor=$6,change_minor=$7,updated_at=now(),completed_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id",[org,bill.id,actualCustomer,body.walkInName?.trim()||bill.walk_in_name||null,invoiceId,cashTendered, cashTendered-cashApplied]);
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'pos_sale_completed','pos_bill',$3,$4)",[org,req.principal.userId,updated.rows[0].id,JSON.stringify({invoiceId,invoiceNumber:number,totalMinor:totals.totalMinor,paidMinor,creditMinor,changeMinor:cashTendered-cashApplied,counterId:bill.counter_id})]);
      return{billId:bill.id,invoiceId,number,status:paidMinor===totals.totalMinor?'paid':'issued',totalMinor:totals.totalMinor,paidMinor,creditMinor,changeMinor:cashTendered-cashApplied};
    });
  }

  @Get("pos/bills/recent")
  async recent(@Req() req:AuthedRequest){
    enforcePermission(req.principal.role,"pos.use",req.principal);const all=!!req.principal.platformAdmin||["owner","admin","manager"].includes(req.principal.role);
    return(await query("SELECT b.id,b.counter_id,b.completed_at,i.id invoice_id,i.number,i.status,i.total_minor,i.paid_minor,p.name customer FROM finance.pos_bills b JOIN finance.invoices i ON i.organization_id=b.organization_id AND i.id=b.invoice_id JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id WHERE b.organization_id=$1 AND b.status='completed' AND ($4::uuid IS NULL OR b.branch_id=$4) AND ($2::boolean OR b.cashier_user_id=$3) ORDER BY b.completed_at DESC LIMIT 30",[orgOf(req),all,req.principal.userId,req.principal.branchId])).rows;
  }

  @Get("pos/bills/:id")
  async detail(@Req() req:AuthedRequest,@Param("id") id:string){
    if(!uuid(id))throw new BadRequestException("Invalid POS bill ID.");const bill=await query<any>("SELECT b.*,i.number,i.status invoice_status,i.currency,i.total_minor,i.paid_minor,i.issued_at,i.taxable_minor,i.cgst_minor,i.sgst_minor,i.igst_minor,i.round_off_minor,i.total_words,i.place_of_supply_state,i.supply_type,CASE WHEN p.is_pos_walkin THEN COALESCE(b.walk_in_name,p.name) ELSE p.name END customer,p.gstin customer_gstin,p.address_line1 customer_address_line1,p.city customer_city,p.state customer_state,o.name company_name,o.trade_name company_trade_name,o.gstin company_gstin,o.address_line1 company_address_line1,o.address_line2 company_address_line2,o.city company_city,o.state company_state,o.billing_email,o.phone_e164 company_phone FROM finance.pos_bills b JOIN finance.invoices i ON i.organization_id=b.organization_id AND i.id=b.invoice_id JOIN core.parties p ON p.organization_id=i.organization_id AND p.id=i.customer_id JOIN core.organizations o ON o.id=b.organization_id WHERE b.organization_id=$1 AND b.id=$2",[orgOf(req),id]);if(!bill.rowCount)throw new NotFoundException("Completed POS bill not found.");if(bill.rows[0].cashier_user_id!==req.principal.userId&&!req.principal.platformAdmin)enforcePermission(req.principal.role,"pos.dayclose.all",req.principal);
    const [lines,payments]=await Promise.all([query("SELECT description,quantity,unit_price_minor,line_discount_minor,product_id,hsn_code,gst_rate_bps,taxable_minor,cgst_minor,sgst_minor,igst_minor,line_total_minor FROM finance.invoice_lines WHERE organization_id=$1 AND invoice_id=$2 ORDER BY id",[orgOf(req),bill.rows[0].invoice_id]),query("SELECT payment_mode,amount_minor,reference,received_at FROM finance.payments WHERE organization_id=$1 AND invoice_id=$2 ORDER BY received_at,id",[orgOf(req),bill.rows[0].invoice_id])]);return{...bill.rows[0],lines:lines.rows,payments:payments.rows};
  }

  @Post("pos/bills/:id/reprint")
  async reprint(@Req() req:AuthedRequest,@Param("id") id:string){
    enforcePermission(req.principal.role,"pos.reprint",req.principal);if(!uuid(id))throw new BadRequestException("Invalid POS bill ID.");return transaction(async client=>{const bill=await ownedBill(client,orgOf(req),id,req.principal,true);if(bill.status!=='completed')throw new ConflictException("Only a completed POS bill can be reprinted.");await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'pos_receipt_reprinted','pos_bill',$3)",[orgOf(req),req.principal.userId,id]);return{id,invoiceId:bill.invoice_id};});
  }

  @Get("pos/day-close")
  async dayClose(@Req() req:AuthedRequest,@Query("date") date?:string,@Query("counterId") counterId?:string,@Query("userId") userId?:string){
    enforcePermission(req.principal.role,"pos.use",req.principal);const day=date||new Date().toISOString().slice(0,10);if(!isoDate(day)||counterId!==undefined&&!validText(counterId,80))throw new BadRequestException("Enter a valid day and counter.");
    const all=!!req.principal.platformAdmin||["owner","admin","manager"].includes(req.principal.role);if(!all&&userId&&userId!==req.principal.userId)throw new ForbiddenException("You can only view your own counter close.");const cashier=all?(userId||null):req.principal.userId;
    const [sales,modes,returns]=await Promise.all([query("SELECT COUNT(*)::int bills,COALESCE(SUM(i.total_minor),0)::text sales_minor,COALESCE(SUM(i.total_minor-i.paid_minor),0)::text credit_minor FROM finance.pos_bills b JOIN finance.invoices i ON i.organization_id=b.organization_id AND i.id=b.invoice_id WHERE b.organization_id=$1 AND b.status='completed' AND b.completed_at::date=$2::date AND ($3::text IS NULL OR b.counter_id=$3) AND ($4::uuid IS NULL OR b.cashier_user_id=$4)",[orgOf(req),day,counterId||null,cashier]),query("SELECT p.payment_mode,COALESCE(SUM(p.amount_minor),0)::text amount_minor FROM finance.pos_bills b JOIN finance.payments p ON p.organization_id=b.organization_id AND p.invoice_id=b.invoice_id WHERE b.organization_id=$1 AND b.status='completed' AND b.completed_at::date=$2::date AND ($3::text IS NULL OR b.counter_id=$3) AND ($4::uuid IS NULL OR b.cashier_user_id=$4) GROUP BY p.payment_mode ORDER BY p.payment_mode",[orgOf(req),day,counterId||null,cashier]),query("SELECT COALESCE(SUM(c.total_minor),0)::text returned_minor FROM finance.credit_notes c WHERE c.organization_id=$1 AND c.note_type='sales_return' AND c.status='issued' AND c.issued_at::date=$2::date AND ($3::uuid IS NULL OR c.created_by=$3)",[orgOf(req),day,cashier])]);const byMode=Object.fromEntries(modes.rows.map(row=>[row.payment_mode,row.amount_minor]));const cash=Number(byMode.cash||0);const cashTender=await query("SELECT COALESCE(SUM(b.cash_tendered_minor),0)::text tendered,COALESCE(SUM(b.change_minor),0)::text change FROM finance.pos_bills b WHERE b.organization_id=$1 AND b.status='completed' AND b.completed_at::date=$2::date AND ($3::text IS NULL OR b.counter_id=$3) AND ($4::uuid IS NULL OR b.cashier_user_id=$4)",[orgOf(req),day,counterId||null,cashier]);return{date:day,counterId:counterId||null,cashierUserId:cashier,bills:sales.rows[0].bills,salesMinor:sales.rows[0].sales_minor,cashCollectedMinor:String(cash),upiCollectedMinor:String(byMode.upi||0),cardCollectedMinor:String(byMode.card||0),creditSalesMinor:sales.rows[0].credit_minor,returnsMinor:returns.rows[0].returned_minor,expectedCashMinor:String(Number(cashTender.rows[0].tendered)-Number(cashTender.rows[0].change))};
  }
}
