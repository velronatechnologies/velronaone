import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { PoolClient } from "pg";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";
import { recordStockMovement } from "./stock";

type ImportType="products"|"customers"|"suppliers";
type DuplicateMode="skip"|"update"|"fail";
type RecordRow=Record<string,unknown>;
type Issue={row:number;status:"skipped"|"error";message:string};
type Data={sku:string;barcode:string|null;name:string;category:string|null;unit:string;sellingMinor:number;costMinor:number;hsnCode:string|null;gstBps:number;reorderPoint:number;openingStock:number;phone:string|null;email:string|null;gstin:string|null;address:string|null;city:string|null;postalCode:string|null;state:string|null;openingMinor:number;creditDays:number;creditLimitMinor:number};
type Validation={rowNumber:number;status:"insert"|"update"|"skip"|"error";message:string;duplicateId?:string;duplicateKey?:string;data?:Data};
type SqlExecutor={query:(sql:string,values?:unknown[])=>Promise<{rows:RecordRow[];rowCount:number|null}>};
const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const norm=(value:string)=>value.trim().toLowerCase().replace(/[\s_-]/g,"");
const value=(row:RecordRow,...names:string[])=>{for(const name of names){const key=Object.keys(row).find(item=>norm(item)===norm(name));if(key!==undefined)return row[key];}return undefined;};
const stringValue=(x:unknown)=>x===undefined||x===null?"":String(x).trim();
function amountMinor(row:RecordRow,majorNames:string[],minorNames:string[]):number|null{
  const minor=value(row,...minorNames);if(minor!==undefined&&minor!==""){const number=Number(minor);return Number.isSafeInteger(number)&&number>=0?number:null;}
  const major=value(row,...majorNames);if(major===undefined||major==="")return 0;const number=Number(major);return Number.isFinite(number)&&number>=0&&Math.round(number*100)===number*100?Math.round(number*100):null;
}
function intValue(input:unknown,fallback=0){if(input===undefined||input==="")return fallback;const number=Number(input);return Number.isSafeInteger(number)&&number>=0?number:null;}
function normalizeRow(type:ImportType,row:RecordRow,costPermission:boolean):{data?:Data;error?:string;duplicateKeys:string[]}{
  const name=stringValue(value(row,"name","product name","customer name","supplier name"));
  const sku=stringValue(value(row,"sku")).toUpperCase();
  const barcode=stringValue(value(row,"barcode","ean","upc","barcode number"))||null;
  const email=stringValue(value(row,"email"))||null;
  const phone=stringValue(value(row,"phone","phone e164","phone number"))||null;
  const gstin=stringValue(value(row,"gstin")).toUpperCase()||null;
  const address=stringValue(value(row,"address","address line 1","address_line1"))||null;
  const city=stringValue(value(row,"city"))||null;
  const postalCode=stringValue(value(row,"postal code","postalCode","pincode"))||null;
  const state=stringValue(value(row,"state","state/region"))||null;
  const openingMinor=amountMinor(row,["opening balance","openingBalance"],["opening balance minor","openingBalanceMinor"]);
  const creditDays=intValue(value(row,"credit days","creditDays"));
  const creditLimitMinor=amountMinor(row,["credit limit","creditLimit"],["credit limit minor","creditLimitMinor"]);
  if(!name||name.length>160)return{error:"Name is required and must be 160 characters or fewer.",duplicateKeys:[]};
  if(email&&(email.length>254||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))return{error:"Email address is not valid.",duplicateKeys:[]};
  if(phone&&!/^\+[1-9]\d{7,14}$/.test(phone))return{error:"Phone must include a country code, for example +919876543210.",duplicateKeys:[]};
  if(gstin&&!/^[0-9A-Z]{15}$/.test(gstin))return{error:"GSTIN must contain 15 letters and numbers.",duplicateKeys:[]};
  if(openingMinor===null||openingMinor<0)return{error:"Opening balance must be a non-negative amount with up to two decimal places.",duplicateKeys:[]};
  if(creditDays===null||creditDays>365)return{error:"Credit days must be a whole number from 0 to 365.",duplicateKeys:[]};
  if(creditLimitMinor===null)return{error:"Credit limit must be a non-negative amount with up to two decimal places.",duplicateKeys:[]};
  const duplicateKeys=[...(phone?[`phone:${phone}`]:[]),...(gstin?[`gstin:${gstin}`]:[])];
  const data:Data={sku,barcode,name,category:stringValue(value(row,"category"))||null,unit:stringValue(value(row,"unit"))||"pcs",
    sellingMinor:0,costMinor:0,hsnCode:stringValue(value(row,"hsn code","hsnCode"))||null,gstBps:0,reorderPoint:0,openingStock:0,phone,email,gstin,address,city,postalCode,state,openingMinor,creditDays,creditLimitMinor};
  if(type==="products"){
    if(!/^[A-Z0-9][A-Z0-9._/-]{0,59}$/.test(sku))return{error:"SKU is required and may contain letters, numbers, dot, dash, slash or underscore.",duplicateKeys:[]};
    if(barcode&&!/^[\x21-\x7E]{1,80}$/.test(barcode))return{error:"Barcode must contain 1–80 printable characters.",duplicateKeys:[]};
    data.sku=sku;
    const selling=amountMinor(row,["selling price","sale price","sellingPrice"],["selling price minor","sale price minor","salePriceMinor"]);
    const cost=amountMinor(row,["cost price","purchase price","costPrice"],["cost price minor","costPriceMinor"]);
    const stock=intValue(value(row,"opening stock","openingStock"));const reorder=intValue(value(row,"reorder point","reorder level","reorderPoint"));
    const bps=value(row,"gst rate bps","gstRateBps");const percentage=value(row,"gst %","gst percentage","gst rate percent","gstPercent");
    const gst=bps!==undefined&&bps!==""?intValue(bps):percentage===undefined||percentage===""?0:(Number.isFinite(Number(percentage))&&Number(percentage)>=0&&Number(percentage)<=100&&Math.round(Number(percentage)*100)===Number(percentage)*100?Math.round(Number(percentage)*100):null);
    if(selling===null)return{error:"Selling price must be non-negative and have at most two decimal places.",duplicateKeys:[]};
    if(cost===null)return{error:"Cost price must be non-negative and have at most two decimal places.",duplicateKeys:[]};
    if(!costPermission&&cost>0)return{error:"Cost price import requires purchase-price permission.",duplicateKeys:[]};
    if(stock===null||reorder===null)return{error:"Opening stock and reorder point must be non-negative whole numbers.",duplicateKeys:[]};
    if(gst===null||gst>10000)return{error:"GST percentage must be from 0 to 100.",duplicateKeys:[]};
    if(data.hsnCode&&!/^[A-Z0-9-]{2,20}$/i.test(data.hsnCode))return{error:"HSN code must be 2–20 letters, numbers or dashes.",duplicateKeys:[]};
    data.sellingMinor=selling;data.costMinor=cost;data.openingStock=stock;data.reorderPoint=reorder;data.gstBps=gst;
    return{data,duplicateKeys:[`sku:${sku.toLowerCase()}`,...(barcode?[`barcode:${barcode.toUpperCase()}`]:[])]};
  }
  return{data,duplicateKeys};
}

async function validateRows(executor:SqlExecutor,organizationId:string,type:ImportType,rows:RecordRow[],mode:DuplicateMode,costPermission:boolean):Promise<Validation[]>{
  const existing=new Map<string,string>();
  if(type==="products"){
    const found=await executor.query("SELECT id,lower(sku) AS sku_key,upper(barcode) AS barcode_key FROM inventory.products WHERE organization_id=$1",[organizationId]);
    for(const item of found.rows){existing.set(`sku:${String(item.sku_key)}`,String(item.id));if(item.barcode_key)existing.set(`barcode:${String(item.barcode_key)}`,String(item.id));}
  }else{
    const kind=type==="customers"?"customer":"vendor";
    const found=await executor.query("SELECT id,phone_e164,gstin FROM core.parties WHERE organization_id=$1 AND kind=$2",[organizationId,kind]);
    for(const item of found.rows){if(item.phone_e164)existing.set(`phone:${String(item.phone_e164)}`,String(item.id));if(item.gstin)existing.set(`gstin:${String(item.gstin).toUpperCase()}`,String(item.id));}
  }
  const batchSeen=new Map<string,number>();const output:Validation[]=[];
  for(let index=0;index<rows.length;index++){
    const normalized=normalizeRow(type,rows[index]||{},costPermission);const rowNumber=index+2;
    if(normalized.error){output.push({rowNumber,status:"error",message:normalized.error});continue;}
    const keys=normalized.duplicateKeys;const dbIds=[...new Set(keys.map(key=>existing.get(key)).filter((id):id is string=>Boolean(id)))];
    if(dbIds.length>1){output.push({rowNumber,status:"error",message:"Phone and GSTIN match different existing records; resolve this duplicate manually.",data:normalized.data});continue;}
    const batchRows=[...new Set(keys.map(key=>batchSeen.get(key)).filter((id):id is number=>id!==undefined))];
    if(batchRows.length>1){output.push({rowNumber,status:"error",message:"This row matches multiple earlier rows in the same file.",data:normalized.data});continue;}
    const id=dbIds[0];const earlier=batchRows[0];const duplicate=Boolean(id||earlier!==undefined);
    if(!duplicate){output.push({rowNumber,status:"insert",message:"Ready to import.",data:normalized.data});for(const key of keys){existing.set(key,`row:${rowNumber}`);batchSeen.set(key,rowNumber);}continue;}
    const duplicateId=id||`row:${earlier}`;const duplicateKey=keys.find(key=>existing.has(key)||batchSeen.has(key))||keys[0];
    for(const key of keys){existing.set(key,duplicateId);batchSeen.set(key,earlier??rowNumber);}
    if(mode==="skip")output.push({rowNumber,status:"skip",message:`Duplicate ${type==="products"?"SKU":"phone or GSTIN"}; skipped by import setting.`,duplicateId,duplicateKey,data:normalized.data});
    else if(mode==="fail")output.push({rowNumber,status:"error",message:`Duplicate ${type==="products"?"SKU":"phone or GSTIN"}; duplicate policy is set to fail.`,duplicateId,duplicateKey,data:normalized.data});
    else output.push({rowNumber,status:"update",message:"Existing record will be updated.",duplicateId,duplicateKey,data:normalized.data});
  }
  return output;
}

@Controller("imports")
@UseGuards(AuthGuard)
export class ImportsController {
  @Post(":type/preview")
  async preview(@Req() req:AuthedRequest,@Body() body:{rows?:RecordRow[];duplicateMode?:string},@Param("type") typeValue:string){
    const type=this.requireType(typeValue);const rows=this.requireRows(body.rows);const mode=this.requireMode(body.duplicateMode);
    const database:SqlExecutor={query:(sql,values=[])=>query(sql,values) as Promise<{rows:RecordRow[];rowCount:number|null}>};
    const validation=await validateRows(database,req.principal.organizationId,type,rows,mode,req.principal.canViewCost);
    return{total:rows.length,validCount:validation.filter(x=>x.status==="insert"||x.status==="update").length,skippedCount:validation.filter(x=>x.status==="skip").length,errorCount:validation.filter(x=>x.status==="error").length,rows:validation.map(x=>({row:x.rowNumber,status:x.status,message:x.message}))};
  }

  @Post(":type")
  async importRows(@Req() req:AuthedRequest,@Body() body:{rows?:RecordRow[];fileName?:string;duplicateMode?:string},@Param("type") typeValue:string){
    const type=this.requireType(typeValue);const rows=this.requireRows(body.rows);const mode=this.requireMode(body.duplicateMode);
    const fileName=typeof body.fileName==="string"&&body.fileName.trim()?body.fileName.trim().slice(0,255):`velrona-${type}-import`;
    return transaction(async(client)=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",[req.principal.organizationId,`import:${type}`]);
      const validation=await validateRows(client as unknown as SqlExecutor,req.principal.organizationId,type,rows,mode,req.principal.canViewCost);
      let imported=0,skipped=0;const errors:Issue[]=[];const rowIds=new Map<number,string>();
      for(const item of validation){
        if(item.status==="error"){errors.push({row:item.rowNumber,status:"error",message:item.message});continue;}
        if(item.status==="skip"){skipped++;errors.push({row:item.rowNumber,status:"skipped",message:item.message});continue;}
        const data=item.data!;let targetId=item.duplicateId;
        if(targetId?.startsWith("row:"))targetId=rowIds.get(Number(targetId.slice(4)));
        if(item.status==="update"&&!targetId)throw new Error(`Could not resolve duplicate target on row ${item.rowNumber}.`);
        if(type==="products"){
          if(item.status==="update"){
            await client.query("UPDATE inventory.products SET name=$3,barcode=COALESCE($4,barcode),category=$5,hsn_code=$6,gst_rate_bps=$7,unit=$8,sale_price_minor=$9,cost_price_minor=CASE WHEN $10 THEN $11 ELSE cost_price_minor END,reorder_level=$12,is_active=true WHERE organization_id=$1 AND id=$2",[req.principal.organizationId,targetId,data.name,data.barcode,data.category,data.hsnCode,data.gstBps,data.unit,data.sellingMinor,req.principal.canViewCost,data.costMinor,data.reorderPoint]);
          }else{
            const result=await client.query<{id:string}>("INSERT INTO inventory.products(organization_id,sku,barcode,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,cost_price_minor,reorder_level,opening_stock) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id",[req.principal.organizationId,data.sku,data.barcode,data.name,data.category,data.hsnCode,data.gstBps,data.unit,data.sellingMinor,data.costMinor,data.reorderPoint,data.openingStock]);
            targetId=result.rows[0].id;
            if(data.openingStock)await recordStockMovement(client,{organizationId:req.principal.organizationId,branchId:req.principal.branchId,productId:targetId,quantityDelta:data.openingStock,movementType:"opening",reason:`Opening stock imported from ${fileName}`,userId:req.principal.userId,referenceType:"import",referenceId:targetId});
          }
        }else if(item.status==="update"){
    await client.query("UPDATE core.parties SET name=$3,email=$4,phone_e164=$5,gstin=$6,address_line1=$7,city=$8,state=$9,postal_code=$10,opening_balance_minor=$11,credit_days=CASE WHEN $12='customers' THEN $13 ELSE credit_days END,credit_limit_minor=CASE WHEN $12='customers' THEN $14 ELSE credit_limit_minor END WHERE organization_id=$1 AND id=$2",[req.principal.organizationId,targetId,data.name,data.email,data.phone,data.gstin,data.address,data.city,data.state,data.postalCode,data.openingMinor,type,data.creditDays,data.creditLimitMinor]);
        }else{
          const result=await client.query<{id:string}>("INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,gstin,address_line1,city,state,postal_code,opening_balance_minor,credit_days,credit_limit_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",[req.principal.organizationId,type==="customers"?"customer":"vendor",data.name,data.email,data.phone,data.gstin,data.address,data.city,data.state,data.postalCode,data.openingMinor,type==="customers"?data.creditDays:0,type==="customers"?data.creditLimitMinor:0]);targetId=result.rows[0].id;
        }
        rowIds.set(item.rowNumber,targetId!);imported++;
      }
      const result=await client.query<{id:string}>("INSERT INTO core.import_batches(organization_id,import_type,file_name,duplicate_mode,total_rows,success_count,skipped_count,error_count,errors,imported_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) RETURNING id",[req.principal.organizationId,type,fileName,mode,rows.length,imported,skipped,errors.filter(x=>x.status==="error").length,JSON.stringify(errors),req.principal.userId]);
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'spreadsheet_imported','import_batch',$3,$4)",[req.principal.organizationId,req.principal.userId,result.rows[0].id,JSON.stringify({type,fileName,totalRows:rows.length,imported,skipped,errors:errors.filter(x=>x.status==="error").length})]);
      return{id:result.rows[0].id,imported,skipped,errorCount:errors.filter(x=>x.status==="error").length,total:rows.length,errors};
    });
  }

  @Get("history")
  async history(@Req() req:AuthedRequest,@Query("type") type?:string){
    if(type&&!['products','customers','suppliers'].includes(type))throw new BadRequestException("Invalid import type.");
    return(await query("SELECT b.id,b.import_type,b.file_name,b.duplicate_mode,b.total_rows,b.success_count,b.skipped_count,b.error_count,b.created_at,u.email AS imported_by FROM core.import_batches b LEFT JOIN core.users u ON u.id=b.imported_by WHERE b.organization_id=$1 AND($2::text IS NULL OR b.import_type=$2) ORDER BY b.created_at DESC LIMIT 100",[req.principal.organizationId,type||null])).rows;
  }

  @Get("history/:id/errors")
  async errorReport(@Req() req:AuthedRequest,@Param("id") id:string){if(!uuid(id))throw new BadRequestException("Invalid import ID.");const result=await query("SELECT id,file_name,import_type,errors FROM core.import_batches WHERE organization_id=$1 AND id=$2",[req.principal.organizationId,id]);if(!result.rowCount)throw new NotFoundException("Import history was not found in this workspace.");return result.rows[0];}

  private requireType(value:string):ImportType{if(!["products","customers","suppliers"].includes(value))throw new BadRequestException("Choose products, customers, or suppliers.");return value as ImportType;}
  private requireRows(rows:unknown):RecordRow[]{if(!Array.isArray(rows)||rows.length<1||rows.length>5000||rows.some(row=>!row||typeof row!=="object"||Array.isArray(row)))throw new BadRequestException("Upload a file with 1–5,000 data rows.");return rows;}
  private requireMode(value?:string):DuplicateMode{if(value===undefined)return"skip";if(!["skip","update","fail"].includes(value))throw new BadRequestException("Choose skip, update existing, or fail for duplicate rows.");return value as DuplicateMode;}
}
