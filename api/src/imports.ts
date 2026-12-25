import { BadRequestException, Body, Controller, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { transaction } from "./db";
import { recordStockMovement } from "./stock";

@Controller("imports") @UseGuards(AuthGuard)
export class ImportsController {
 @Post(":type") async importRows(@Req() req:AuthedRequest,@Body() body:{rows?:Record<string,unknown>[]},@Param("type") type:string){
  const rows=body.rows;
  if(!Array.isArray(rows)||rows.length>2000)throw new BadRequestException("Upload a file with 1–2,000 data rows.");
  if(!["products","customers","suppliers"].includes(type))throw new BadRequestException("Choose products, customers, or suppliers.");
  const errors:{row:number;message:string}[]=[];let imported=0;
  for(let i=0;i<rows.length;i++){
   const row=rows[i]; if(!row||typeof row!=="object"){errors.push({row:i+2,message:"Row must contain column values."});continue;}
   const val=(...keys:string[])=>{for(const k of keys){const norm=(x:string)=>x.trim().toLowerCase().replace(/[\s_-]/g,"");const hit=Object.keys(row).find(x=>norm(x)===norm(k));if(hit!==undefined)return row[hit];}return undefined;};
   try { await transaction(async c=>{
    const org=req.principal.organizationId;
    if(type==="products"){
     const sku=String(val("sku")??"").trim().toUpperCase(),name=String(val("product name","name")??"").trim(),unit=String(val("unit")??"pcs").trim();
     const asInt=(x:unknown,d=0)=>x===undefined||x===""?d:(Number.isSafeInteger(Number(x))&&Number(x)>=0?Number(x):NaN);
     const sale=asInt(val("selling price minor","sale price minor","salePriceMinor")),cost=asInt(val("cost price minor","costPriceMinor")),stock=asInt(val("opening stock","opening_stock","openingStock")),gstPercent=val("gst percentage","gst rate percent","gst %"),gstBps=val("gst rate bps","gstRateBps"),gst=asInt(gstBps!==undefined?gstBps:gstPercent===undefined?0:Number(gstPercent)*100);
     if(!/^[A-Z0-9][A-Z0-9._/-]{0,59}$/.test(sku)||!name||name.length>160||!unit||!Number.isFinite(sale)||!Number.isFinite(cost)||!Number.isFinite(stock)||!Number.isFinite(gst)||gst>10000||(!req.principal.canViewCost&&cost>0))throw new Error("Enter SKU, product name, unit, non-negative prices/stock, and GST percentage from 0 to 100. Prices use minor units (paise). Purchase cost import requires purchase-price permission.");
     const ins=await c.query("INSERT INTO inventory.products(organization_id,sku,name,category,hsn_code,gst_rate_bps,unit,sale_price_minor,cost_price_minor,reorder_level,opening_stock) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id",[org,sku,name,val("category")||null,val("hsn code","hsn_code")||null,gst,unit,sale,cost,asInt(val("reorder point","reorder level")),stock]);
     if(stock)await recordStockMovement(c,{organizationId:org,productId:ins.rows[0].id,quantityDelta:stock,movementType:"opening",reason:"Opening stock imported",userId:req.principal.userId,referenceType:"import",referenceId:ins.rows[0].id});
    }else{
     const name=String(val("name","customer name","supplier name")??"").trim(),email=String(val("email")??"").trim()||null,phone=String(val("phone","phone e164")??"").trim()||null,gstin=String(val("gstin")??"").trim().toUpperCase()||null,opening=Number(val("opening balance minor")??0);
     if(!name||name.length>160||!Number.isSafeInteger(opening)||opening<0||(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))||(phone&&!/^\+[1-9]\d{7,14}$/.test(phone))||(gstin&&!/^[0-9A-Z]{15}$/.test(gstin)))throw new Error("Enter a valid name, email, E.164 phone, GSTIN, and non-negative opening balance in paise.");
     await c.query("INSERT INTO core.parties(organization_id,kind,name,email,phone_e164,gstin,address_line1,city,state,postal_code,opening_balance_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",[org,type==="customers"?"customer":"vendor",name,email,phone,gstin,val("address")||null,val("city")||null,val("state")||null,val("postal code")||null,opening]);
    }
   }); imported++;
   }catch(e){errors.push({row:i+2,message:(e as any)?.code==="23505"?"Duplicate SKU or record already exists in this workspace.":(e as Error).message||"Could not import this row."});}
  }
  return {imported,errors,total:rows.length};
 }
}
