import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AuthGuard, AuthedRequest } from "./auth";
import { query, transaction } from "./db";
import { currentStock, recordStockMovement } from "./stock";

const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const text=(x:unknown,max=160):x is string=>typeof x==="string"&&!!x.trim()&&x.trim().length<=max;
const date=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(`${x}T00:00:00Z`));
const org=(req:AuthedRequest)=>req.principal.organizationId;
const audit=(client:PoolClient,req:AuthedRequest,action:string,type:string,id:string,details:unknown)=>client.query(
  "INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)",
  [org(req),req.principal.userId,action,type,id,JSON.stringify(details)],
);
const canUse=(req:AuthedRequest,id:string,write=false)=>{
  if(!req.principal.branchAccessIds.includes(id))throw new ForbiddenException("You do not have access to one of these branches.");
  if(write&&!req.principal.branchCanOperate)throw new ForbiddenException("You have view-only access to this branch.");
};
async function nextTransferNumber(client:PoolClient,organizationId:string){
  const year=new Date().getUTCFullYear();
  const row=await client.query<{next_number:number}>(`INSERT INTO inventory.stock_transfer_sequences(organization_id,sequence_year,next_number) VALUES($1,$2,2) ON CONFLICT(organization_id,sequence_year) DO UPDATE SET next_number=inventory.stock_transfer_sequences.next_number+1 RETURNING next_number-1 AS next_number`,[organizationId,year]);
  return `ST-${year}-${String(row.rows[0].next_number).padStart(4,"0")}`;
}

@Controller()
@UseGuards(AuthGuard)
export class BranchesController {
  @Get("branches")
  async list(@Req() req:AuthedRequest){
    return (await query(`SELECT b.id,b.name,b.code,b.branch_type,b.address,b.state,b.gstin,b.phone,b.manager_user_id,b.is_default,b.is_active,
      COALESCE(a.can_view,true) can_view,COALESCE(a.can_operate,true) can_operate,
      (SELECT COUNT(*)::int FROM core.user_branch_access ua WHERE ua.organization_id=b.organization_id AND ua.branch_id=b.id AND ua.can_view) assigned_users
      FROM core.branches b LEFT JOIN core.user_branch_access a ON a.organization_id=b.organization_id AND a.branch_id=b.id AND a.user_id=$2
      WHERE b.organization_id=$1 AND b.is_active AND ($3::boolean OR a.can_view=true)
      ORDER BY b.is_default DESC,b.name`,[org(req),req.principal.userId,req.principal.allBranches||["owner","admin","manager"].includes(req.principal.role)] )).rows;
  }

  @Post("branches")
  async create(@Req() req:AuthedRequest,@Body() body:{name?:string;code?:string;type?:string;address?:string;state?:string;gstin?:string;phone?:string;managerUserId?:string}){
    if(!text(body.name,100)||!text(body.code,20)||!new Set(["shop","warehouse","head_office"]).has(body.type||"")||(body.gstin&&!/^[0-9A-Z]{15}$/.test(body.gstin.trim().toUpperCase()))||(body.managerUserId&&!uuid(body.managerUserId)))throw new BadRequestException("Enter a branch name, short unique code, type, and valid GSTIN or manager if supplied.");
    return transaction(async client=>{
      const id=randomUUID();
      try{await client.query(`INSERT INTO core.branches(organization_id,id,name,code,branch_type,address,state,gstin,phone,manager_user_id,created_by) VALUES($1,$2,$3,upper($4),$5,$6,$7,$8,$9,$10,$11)`,[org(req),id,body.name!.trim(),body.code!.trim(),body.type,body.address?.trim()||null,body.state?.trim()||null,body.gstin?.trim().toUpperCase()||null,body.phone?.trim()||null,body.managerUserId||null,req.principal.userId]);}
      catch(e){if((e as {code?:string}).code==="23505")throw new ConflictException("A branch with that name or code already exists in this workspace.");throw e;}
      await audit(client,req,"branch_created","branch",id,{name:body.name,code:body.code,type:body.type});
      return (await client.query("SELECT id,name,code,branch_type,address,state,gstin,phone,manager_user_id,is_default,is_active FROM core.branches WHERE organization_id=$1 AND id=$2",[org(req),id])).rows[0];
    });
  }

  @Patch("branches/:id")
  async update(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{name?:string;code?:string;type?:string;address?:string;state?:string;gstin?:string;phone?:string;managerUserId?:string|null;isActive?:boolean}){
    if(!uuid(id)||(body.name!==undefined&&!text(body.name,100))||(body.code!==undefined&&!text(body.code,20))||(body.type!==undefined&&!new Set(["shop","warehouse","head_office"]).has(body.type))||(body.gstin&&!/^[0-9A-Z]{15}$/.test(body.gstin.trim().toUpperCase()))||(body.isActive!==undefined&&typeof body.isActive!=="boolean"))throw new BadRequestException("Enter valid branch details.");
    return transaction(async client=>{
      const current=(await client.query("SELECT id,is_default FROM core.branches WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),id])).rows[0] as {id:string;is_default:boolean}|undefined;
      if(!current)throw new NotFoundException("Branch not found in this workspace.");
      if(current.is_default&&body.isActive===false)throw new ConflictException("The Main Branch must remain active.");
      if(body.managerUserId){const m=await client.query("SELECT 1 FROM core.memberships WHERE organization_id=$1 AND user_id=$2 AND is_active",[org(req),body.managerUserId]);if(!m.rowCount)throw new BadRequestException("Branch manager must be an active member of this workspace.");}
      const row=await client.query(`UPDATE core.branches SET name=COALESCE($3,name),code=COALESCE(upper($4),code),branch_type=COALESCE($5,branch_type),address=COALESCE($6,address),state=COALESCE($7,state),gstin=COALESCE($8,gstin),phone=COALESCE($9,phone),manager_user_id=CASE WHEN $10 THEN $11::uuid ELSE manager_user_id END,is_active=COALESCE($12,is_active),updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id,name,code,branch_type,address,state,gstin,phone,manager_user_id,is_default,is_active`,[org(req),id,body.name?.trim()??null,body.code?.trim()??null,body.type??null,body.address?.trim()??null,body.state?.trim()??null,body.gstin?.trim().toUpperCase()??null,body.phone?.trim()??null,Object.hasOwn(body,"managerUserId"),body.managerUserId??null,body.isActive??null]);
      await audit(client,req,"branch_changed","branch",id,body);return row.rows[0];
    });
  }

  @Get("branches/access")
  async access(@Req() req:AuthedRequest,@Query("userId") userId?:string){
    if(!uuid(userId))throw new BadRequestException("Choose a valid workspace user.");
    const member=await query("SELECT 1 FROM core.memberships WHERE organization_id=$1 AND user_id=$2 AND is_active",[org(req),userId]);if(!member.rowCount)throw new NotFoundException("Active workspace user not found.");
    return (await query(`SELECT b.id,b.name,b.code,COALESCE(a.can_view,false) can_view,COALESCE(a.can_operate,false) can_operate FROM core.branches b LEFT JOIN core.user_branch_access a ON a.organization_id=b.organization_id AND a.branch_id=b.id AND a.user_id=$2 WHERE b.organization_id=$1 AND b.is_active ORDER BY b.is_default DESC,b.name`,[org(req),userId])).rows;
  }

  @Put("branches/access")
  async assign(@Req() req:AuthedRequest,@Body() body:{userId?:string;branches?:{branchId:string;canView:boolean;canOperate:boolean}[]}){
    if(!uuid(body.userId)||!Array.isArray(body.branches)||body.branches.length>100||body.branches.some(x=>!uuid(x.branchId)||typeof x.canView!=="boolean"||typeof x.canOperate!=="boolean"||x.canOperate&&!x.canView))throw new BadRequestException("Choose a user and valid branch access settings.");
    const targetUser=body.userId!, accessRows=body.branches!;
    return transaction(async client=>{
      const user=await client.query<{role:string}>("SELECT role FROM core.memberships WHERE organization_id=$1 AND user_id=$2 AND is_active FOR UPDATE",[org(req),targetUser]);if(!user.rowCount)throw new NotFoundException("Active workspace user not found.");
      if(user.rows[0].role==="owner"&&accessRows.filter(x=>x.canView).length===0)throw new ConflictException("An Owner must retain access to at least one branch.");
      const valid=await client.query<{id:string}>("SELECT id FROM core.branches WHERE organization_id=$1 AND is_active AND id=ANY($2::uuid[])",[org(req),accessRows.map(x=>x.branchId)]);if(valid.rowCount!==new Set(accessRows.map(x=>x.branchId)).size)throw new BadRequestException("One or more selected branches are inactive or belong to another workspace.");
      await client.query("DELETE FROM core.user_branch_access WHERE organization_id=$1 AND user_id=$2",[org(req),targetUser]);
      for(const item of accessRows)if(item.canView)await client.query("INSERT INTO core.user_branch_access(organization_id,user_id,branch_id,can_view,can_operate,assigned_by) VALUES($1,$2,$3,$4,$5,$6)",[org(req),targetUser,item.branchId,item.canView,item.canOperate,req.principal.userId]);
      const id=targetUser;await audit(client,req,"branch_access_changed","membership",id,{branches:accessRows});
      return {userId:id,branches:accessRows};
    });
  }

  @Get("branches/reports")
  async report(@Req() req:AuthedRequest,@Query("from") from?:string,@Query("to") to?:string,@Query("branchId") branchId?:string){
    const today=new Date().toISOString().slice(0,10),start=from||`${today.slice(0,7)}-01`,end=to||today;
    if(!date(start)||!date(end)||start>end)throw new BadRequestException("Choose a valid report date range.");
    if(branchId==="all"&&!req.principal.allBranches)throw new ForbiddenException("All-branch reporting is not enabled for this user.");
    if(branchId&&branchId!=="all"&&!uuid(branchId))throw new BadRequestException("Choose a valid branch filter.");
    if(!req.principal.allBranches&&branchId&&branchId!==req.principal.branchId)throw new ForbiddenException("Choose the branch currently selected in your workspace.");
    const target=req.principal.allBranches?(branchId||"all"):req.principal.branchId;
    if(target!=="all"&&target){canUse(req,target);}
    if(target==="all"&&!req.principal.branchAccessIds.length)throw new ForbiddenException("No branches are assigned.");
    const ids=target==="all"?req.principal.branchAccessIds:[target];
    const costAllowed=req.principal.canViewCost;
    return (await query(`WITH selected AS (SELECT id,name,code,gstin FROM core.branches WHERE organization_id=$1 AND id=ANY($2::uuid[])),
      sales AS (SELECT i.branch_id,SUM(i.total_minor-COALESCE(c.amount,0))::bigint amount FROM finance.invoices i LEFT JOIN LATERAL(SELECT SUM(total_minor)::bigint amount FROM finance.credit_notes WHERE organization_id=i.organization_id AND invoice_id=i.id AND status='issued')c ON true WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND i.issued_at::date BETWEEN $3::date AND $4::date GROUP BY i.branch_id),
      purchases AS (SELECT p.branch_id,SUM(p.total_minor-COALESCE(d.amount,0))::bigint amount FROM finance.purchases p LEFT JOIN LATERAL(SELECT SUM(total_minor)::bigint amount FROM finance.debit_notes WHERE organization_id=p.organization_id AND purchase_id=p.id AND status='issued')d ON true WHERE p.organization_id=$1 AND p.status IN('confirmed','posted') AND p.purchase_date BETWEEN $3::date AND $4::date GROUP BY p.branch_id),
      expenses AS (SELECT branch_id,SUM(amount_minor)::bigint amount FROM finance.expenses WHERE organization_id=$1 AND deleted_at IS NULL AND expense_date BETWEEN $3::date AND $4::date GROUP BY branch_id),
      receivables AS (SELECT i.branch_id,SUM(GREATEST(i.total_minor-i.paid_minor-COALESCE(c.amount,0),0))::bigint amount FROM finance.invoices i LEFT JOIN LATERAL(SELECT SUM(total_minor)::bigint amount FROM finance.credit_notes WHERE organization_id=i.organization_id AND invoice_id=i.id AND status='issued')c ON true WHERE i.organization_id=$1 AND i.status IN('issued','paid') GROUP BY i.branch_id),
      payables AS (SELECT p.branch_id,SUM(GREATEST(p.total_minor-COALESCE(s.amount,0)-COALESCE(d.amount,0),0))::bigint amount FROM finance.purchases p LEFT JOIN LATERAL(SELECT SUM(a.amount_minor)::bigint amount FROM finance.supplier_payment_allocations a WHERE a.organization_id=p.organization_id AND a.purchase_id=p.id)s ON true LEFT JOIN LATERAL(SELECT SUM(total_minor)::bigint amount FROM finance.debit_notes WHERE organization_id=p.organization_id AND purchase_id=p.id AND status='issued')d ON true WHERE p.organization_id=$1 AND p.status IN('confirmed','posted') GROUP BY p.branch_id),
      stock AS (SELECT m.branch_id,SUM(m.quantity_delta)::int units,SUM(m.quantity_delta*p.cost_price_minor)::bigint cost_value FROM inventory.stock_movements m JOIN inventory.products p ON p.organization_id=m.organization_id AND p.id=m.product_id WHERE m.organization_id=$1 GROUP BY m.branch_id),
      money AS (SELECT branch_id,SUM(CASE WHEN direction='in' THEN amount_minor ELSE -amount_minor END)::bigint balance FROM finance.money_movements WHERE organization_id=$1 GROUP BY branch_id),
      profit AS (SELECT i.branch_id,SUM(l.taxable_minor)::bigint sales_ex_tax,SUM(l.quantity*COALESCE((SELECT h.new_cost_minor FROM inventory.product_cost_history h WHERE h.organization_id=l.organization_id AND h.product_id=l.product_id AND h.created_at<=i.issued_at ORDER BY h.created_at DESC LIMIT 1),p.cost_price_minor,0))::bigint cogs FROM finance.invoices i JOIN finance.invoice_lines l ON l.organization_id=i.organization_id AND l.invoice_id=i.id JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id WHERE i.organization_id=$1 AND i.status IN('issued','paid') AND i.issued_at::date BETWEEN $3::date AND $4::date GROUP BY i.branch_id),
      returned AS (SELECT n.branch_id,SUM(n.taxable_minor)::bigint sales_ex_tax,SUM(CASE WHEN l.item_condition='resaleable' THEN l.quantity*COALESCE((SELECT h.new_cost_minor FROM inventory.product_cost_history h WHERE h.organization_id=l.organization_id AND h.product_id=l.product_id AND h.created_at<=n.issued_at ORDER BY h.created_at DESC LIMIT 1),p.cost_price_minor,0) ELSE 0 END)::bigint cogs FROM finance.credit_notes n JOIN finance.credit_note_lines l ON l.organization_id=n.organization_id AND l.credit_note_id=n.id JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id WHERE n.organization_id=$1 AND n.status='issued' AND n.issued_at::date BETWEEN $3::date AND $4::date GROUP BY n.branch_id)
      SELECT s.id branch_id,s.name,s.code,s.gstin,COALESCE(sa.amount,0)::text sales_minor,COALESCE(pu.amount,0)::text purchases_minor,COALESCE(ex.amount,0)::text expenses_minor,COALESCE(r.amount,0)::text receivable_minor,COALESCE(pa.amount,0)::text payable_minor,COALESCE(st.units,0)::int stock_units,COALESCE(st.cost_value,0)::text stock_value_cost_minor,COALESCE(mm.balance,0)::text cash_bank_minor,${costAllowed?"(COALESCE(pr.sales_ex_tax,0)-COALESCE(rt.sales_ex_tax,0)-COALESCE(pr.cogs,0)+COALESCE(rt.cogs,0))::text profit_minor":"NULL::text profit_minor"} FROM selected s LEFT JOIN sales sa ON sa.branch_id=s.id LEFT JOIN purchases pu ON pu.branch_id=s.id LEFT JOIN expenses ex ON ex.branch_id=s.id LEFT JOIN receivables r ON r.branch_id=s.id LEFT JOIN payables pa ON pa.branch_id=s.id LEFT JOIN stock st ON st.branch_id=s.id LEFT JOIN money mm ON mm.branch_id=s.id LEFT JOIN profit pr ON pr.branch_id=s.id LEFT JOIN returned rt ON rt.branch_id=s.id ORDER BY s.name`,[org(req),ids,start,end])).rows;
  }

  @Get("branches/transfers")
  async transfers(@Req() req:AuthedRequest,@Query("status") status?:string){
    const selected=req.principal.allBranches?null:req.principal.branchId;
    return (await query(`SELECT t.id,t.number,t.status,t.transfer_date,t.notes,t.transport_reference,t.from_branch_id,t.to_branch_id,fb.name from_branch,tb.name to_branch,t.created_at,
      (SELECT COALESCE(SUM(l.quantity_dispatched-l.quantity_received-l.quantity_shortage),0)::int FROM inventory.stock_transfer_lines l WHERE l.organization_id=t.organization_id AND l.transfer_id=t.id) in_transit_quantity
      FROM inventory.stock_transfers t JOIN core.branches fb ON fb.organization_id=t.organization_id AND fb.id=t.from_branch_id JOIN core.branches tb ON tb.organization_id=t.organization_id AND tb.id=t.to_branch_id
      WHERE t.organization_id=$1 AND t.from_branch_id=ANY($2::uuid[]) AND t.to_branch_id=ANY($2::uuid[])
        AND ($3::text IS NULL OR t.status=$3) AND ($4::uuid IS NULL OR t.from_branch_id=$4 OR t.to_branch_id=$4)
      ORDER BY t.created_at DESC LIMIT 500`,[org(req),req.principal.branchAccessIds,status||null,selected])).rows;
  }

  @Get("branches/transfers/:id")
  async transfer(@Req() req:AuthedRequest,@Param("id") id:string){
    if(!uuid(id))throw new BadRequestException("Invalid transfer ID.");
    const row=(await query(`SELECT t.*,fb.name from_branch,tb.name to_branch FROM inventory.stock_transfers t JOIN core.branches fb ON fb.organization_id=t.organization_id AND fb.id=t.from_branch_id JOIN core.branches tb ON tb.organization_id=t.organization_id AND tb.id=t.to_branch_id WHERE t.organization_id=$1 AND t.id=$2`,[org(req),id])).rows[0] as any;
    if(!row)throw new NotFoundException("Stock transfer not found.");canUse(req,row.from_branch_id);canUse(req,row.to_branch_id);
    row.lines=(await query(`SELECT l.*,p.sku,p.name product_name,p.unit FROM inventory.stock_transfer_lines l JOIN inventory.products p ON p.organization_id=l.organization_id AND p.id=l.product_id WHERE l.organization_id=$1 AND l.transfer_id=$2 ORDER BY p.name`,[org(req),id])).rows;return row;
  }

  @Post("branches/transfers")
  async createTransfer(@Req() req:AuthedRequest,@Body() body:{fromBranchId?:string;toBranchId?:string;date?:string;notes?:string;transportReference?:string;lines?:{productId:string;quantity:number}[]}){
    if(!uuid(body.fromBranchId)||!uuid(body.toBranchId)||body.fromBranchId===body.toBranchId||!date(body.date)||!Array.isArray(body.lines)||!body.lines.length||body.lines.length>100||body.lines.some(l=>!uuid(l.productId)||!Number.isSafeInteger(l.quantity)||l.quantity<=0)||new Set(body.lines.map(l=>l.productId)).size!==body.lines.length)throw new BadRequestException("Choose different source and destination branches, a valid date, and unique products with positive quantities.");
    canUse(req,body.fromBranchId,true);canUse(req,body.toBranchId,true);
    return transaction(async client=>{
      const branches=await client.query("SELECT id FROM core.branches WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active FOR UPDATE",[org(req),[body.fromBranchId,body.toBranchId]]);if(branches.rowCount!==2)throw new BadRequestException("Both transfer branches must be active in this workspace.");
      const products=await client.query<{id:string}>("SELECT id FROM inventory.products WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active FOR UPDATE",[org(req),body.lines!.map(l=>l.productId)]);if(products.rowCount!==body.lines!.length)throw new BadRequestException("One or more products are inactive or belong to another workspace.");
      const id=randomUUID(),number=await nextTransferNumber(client,org(req));
      await client.query("INSERT INTO inventory.stock_transfers(organization_id,id,number,from_branch_id,to_branch_id,status,transfer_date,notes,transport_reference,created_by) VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9)",[org(req),id,number,body.fromBranchId,body.toBranchId,body.date,body.notes?.trim()||null,body.transportReference?.trim()||null,req.principal.userId]);
      for(const line of body.lines!)await client.query("INSERT INTO inventory.stock_transfer_lines(organization_id,transfer_id,product_id,quantity_dispatched) VALUES($1,$2,$3,$4)",[org(req),id,line.productId,line.quantity]);
      await audit(client,req,"stock_transfer_created","stock_transfer",id,{number,fromBranchId:body.fromBranchId,toBranchId:body.toBranchId,lines:body.lines});return{id,number,status:"draft"};
    });
  }

  @Patch("branches/transfers/:id")
  async editTransfer(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{date?:string;notes?:string;transportReference?:string;lines?:{productId:string;quantity:number}[]}){
    if(!uuid(id)||(body.date!==undefined&&!date(body.date))||(body.lines!==undefined&&(!Array.isArray(body.lines)||!body.lines.length||body.lines.some(l=>!uuid(l.productId)||!Number.isSafeInteger(l.quantity)||l.quantity<=0))))throw new BadRequestException("Enter valid draft transfer details.");
    return transaction(async client=>{
      const t=(await client.query("SELECT * FROM inventory.stock_transfers WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),id])).rows[0] as any;if(!t)throw new NotFoundException("Transfer not found.");canUse(req,t.from_branch_id,true);canUse(req,t.to_branch_id,true);if(t.status!=="draft")throw new ConflictException("Only draft transfers can be edited.");
      await client.query("UPDATE inventory.stock_transfers SET transfer_date=COALESCE($3,transfer_date),notes=COALESCE($4,notes),transport_reference=COALESCE($5,transport_reference),updated_at=now() WHERE organization_id=$1 AND id=$2",[org(req),id,body.date??null,body.notes?.trim()??null,body.transportReference?.trim()??null]);
      if(body.lines){await client.query("DELETE FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND transfer_id=$2",[org(req),id]);for(const line of body.lines)await client.query("INSERT INTO inventory.stock_transfer_lines(organization_id,transfer_id,product_id,quantity_dispatched) SELECT $1,$2,p.id,$4 FROM inventory.products p WHERE p.organization_id=$1 AND p.id=$3 AND p.is_active",[org(req),id,line.productId,line.quantity]);}
      await audit(client,req,"stock_transfer_changed","stock_transfer",id,body);return{id,status:"draft"};
    });
  }

  @Post("branches/transfers/:id/dispatch")
  async dispatch(@Req() req:AuthedRequest,@Param("id") id:string){
    if(!uuid(id))throw new BadRequestException("Invalid transfer ID.");
    return transaction(async client=>{
      const t=(await client.query("SELECT * FROM inventory.stock_transfers WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),id])).rows[0] as any;if(!t)throw new NotFoundException("Transfer not found.");canUse(req,t.from_branch_id,true);canUse(req,t.to_branch_id,true);if(t.status==="dispatched")return{...t,alreadyDispatched:true};if(t.status!=="draft")throw new ConflictException("Only draft transfers can be dispatched.");
      const lines=(await client.query("SELECT id,product_id,quantity_dispatched FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND transfer_id=$2 ORDER BY product_id FOR UPDATE",[org(req),id])).rows as any[];if(!lines.length)throw new ConflictException("Add at least one product before dispatching.");
      for(const line of lines){await client.query("SELECT id FROM inventory.products WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),line.product_id]);const stock=await currentStock(client,org(req),line.product_id,t.from_branch_id);if(stock<Number(line.quantity_dispatched))throw new ConflictException(`Insufficient stock at source branch. ${line.product_id} has ${stock} units, transfer needs ${line.quantity_dispatched}.`);await recordStockMovement(client,{organizationId:org(req),branchId:t.from_branch_id,productId:line.product_id,quantityDelta:-Number(line.quantity_dispatched),movementType:"transfer_dispatch",reason:`Transfer ${t.number} dispatched`,userId:req.principal.userId,referenceType:"stock_transfer",referenceId:id});}
      await client.query("UPDATE inventory.stock_transfers SET status='dispatched',dispatched_at=now(),dispatched_by=$3,updated_at=now() WHERE organization_id=$1 AND id=$2",[org(req),id,req.principal.userId]);await audit(client,req,"stock_transfer_dispatched","stock_transfer",id,{number:t.number});return{id,number:t.number,status:"dispatched"};
    });
  }

  @Post("branches/transfers/:id/receive")
  async receive(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{lines?:{lineId:string;quantity:number;shortageReason?:string}[]}){
    if(!uuid(id)||!Array.isArray(body.lines)||!body.lines.length||body.lines.some(x=>!uuid(x.lineId)||!Number.isSafeInteger(x.quantity)||x.quantity<0))throw new BadRequestException("Enter received quantities for transfer lines.");
    return transaction(async client=>{
      const t=(await client.query("SELECT * FROM inventory.stock_transfers WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),id])).rows[0] as any;if(!t)throw new NotFoundException("Transfer not found.");canUse(req,t.to_branch_id,true);if(!["dispatched","partially_received"].includes(t.status))throw new ConflictException("Only a dispatched transfer can be received.");
      for(const receipt of body.lines!){
        const l=(await client.query("SELECT * FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND id=$2 AND transfer_id=$3 FOR UPDATE",[org(req),receipt.lineId,id])).rows[0] as any;if(!l)throw new BadRequestException("A transfer line does not belong to this transfer.");
        const pending=Number(l.quantity_dispatched)-Number(l.quantity_received)-Number(l.quantity_shortage);if(receipt.quantity>pending)throw new ConflictException("Received quantity cannot exceed the quantity still in transit.");
        const short=pending-receipt.quantity&&text(receipt.shortageReason,240)?pending-receipt.quantity:0;
        if(receipt.quantity>0)await recordStockMovement(client,{organizationId:org(req),branchId:t.to_branch_id,productId:l.product_id,quantityDelta:receipt.quantity,movementType:"transfer_receive",reason:`Transfer ${t.number} received`,userId:req.principal.userId,referenceType:"stock_transfer",referenceId:id});
        await client.query("UPDATE inventory.stock_transfer_lines SET quantity_received=quantity_received+$3,quantity_shortage=quantity_shortage+$4,shortage_reason=CASE WHEN $4>0 THEN $5 ELSE shortage_reason END WHERE organization_id=$1 AND id=$2",[org(req),l.id,receipt.quantity,short,short?receipt.shortageReason!.trim():null]);
        if(short)await audit(client,req,"stock_transfer_shortage","stock_transfer",id,{lineId:l.id,productId:l.product_id,quantity:short,reason:receipt.shortageReason});
      }
      const pending=(await client.query<{pending:number}>("SELECT COALESCE(SUM(quantity_dispatched-quantity_received-quantity_shortage),0)::int pending FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND transfer_id=$2",[org(req),id])).rows[0].pending;
      const any=(await client.query<{received:number;shortage:number}>("SELECT COALESCE(SUM(quantity_received),0)::int received,COALESCE(SUM(quantity_shortage),0)::int shortage FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND transfer_id=$2",[org(req),id])).rows[0];const status=pending===0?"received":"partially_received";
      await client.query("UPDATE inventory.stock_transfers SET status=$3,received_at=CASE WHEN $3='received' THEN now() ELSE received_at END,updated_at=now() WHERE organization_id=$1 AND id=$2",[org(req),id,status]);await audit(client,req,"stock_transfer_received","stock_transfer",id,{status,received: any.received,shortage:any.shortage});return{id,status,inTransitQuantity:pending};
    });
  }

  @Post("branches/transfers/:id/cancel")
  async cancel(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{reason?:string}){
    if(!uuid(id)||!text(body.reason,240))throw new BadRequestException("Give a reason for cancelling the transfer.");
    return transaction(async client=>{
      const t=(await client.query("SELECT * FROM inventory.stock_transfers WHERE organization_id=$1 AND id=$2 FOR UPDATE",[org(req),id])).rows[0] as any;if(!t)throw new NotFoundException("Transfer not found.");canUse(req,t.from_branch_id,true);canUse(req,t.to_branch_id,true);if(t.status==="cancelled")return{...t,alreadyCancelled:true};if(!["draft","dispatched","partially_received"].includes(t.status))throw new ConflictException("A completed transfer cannot be cancelled.");
      if(t.status!=="draft"){
        const lines=(await client.query("SELECT product_id,quantity_dispatched,quantity_received,quantity_shortage FROM inventory.stock_transfer_lines WHERE organization_id=$1 AND transfer_id=$2 ORDER BY product_id FOR UPDATE",[org(req),id])).rows as any[];
        for(const l of lines){const received=Number(l.quantity_received),restore=Number(l.quantity_dispatched)-Number(l.quantity_shortage);if(received>0){const destinationStock=await currentStock(client,org(req),l.product_id,t.to_branch_id);if(destinationStock<received)throw new ConflictException(`Cannot cancel: ${received} received units are no longer available at the destination branch.`);await recordStockMovement(client,{organizationId:org(req),branchId:t.to_branch_id,productId:l.product_id,quantityDelta:-received,movementType:"transfer_cancel",reason:`Transfer ${t.number} cancelled: return received units`,userId:req.principal.userId,referenceType:"stock_transfer_cancel",referenceId:id});}if(restore>0)await recordStockMovement(client,{organizationId:org(req),branchId:t.from_branch_id,productId:l.product_id,quantityDelta:restore,movementType:"transfer_cancel",reason:`Transfer ${t.number} cancelled: ${body.reason!.trim()}`,userId:req.principal.userId,referenceType:"stock_transfer_cancel",referenceId:id});}
      }
      await client.query("UPDATE inventory.stock_transfers SET status='cancelled',cancelled_at=now(),cancelled_by=$3,updated_at=now() WHERE organization_id=$1 AND id=$2",[org(req),id,req.principal.userId]);await audit(client,req,"stock_transfer_cancelled","stock_transfer",id,{reason:body.reason,restored:true});return{id,status:"cancelled",alreadyCancelled:false};
    });
  }
}
