import { BadRequestException, Controller, Get, Query, Req, UseGuards, ForbiddenException } from "@nestjs/common";
import { AuthedRequest, AuthGuard } from "./auth";
import { query } from "./db";

const allowedReports=new Set(["sales","stock","outstanding","collections","customer-ledger","core-reports","gst","purchase-reports","profit"]);
@Controller("exports")
@UseGuards(AuthGuard)
export class ExportsController {
  @Get("authorize")
  async authorize(@Req() req:AuthedRequest,@Query("kind") kind?:string){
    if(!kind||!(/^[a-z-]{2,40}$/.test(kind)))throw new BadRequestException("Choose a valid export type.");
    const ownerAdmin=["owner","admin"].includes(req.principal.role)||req.principal.platformAdmin;
    if(kind==="backup"&&!ownerAdmin)throw new ForbiddenException("Only workspace owners and admins can download a full workspace backup.");
    if(kind==="profit"&&!req.principal.canViewCost)throw new ForbiddenException("You don't have permission to export profit or cost data.");
    if(!ownerAdmin&&!allowedReports.has(kind))throw new ForbiddenException("This role can export reports, but cannot export full workspace data.");
    await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'data_exported','export',$3)",[req.principal.organizationId,req.principal.userId,JSON.stringify({kind})]);
    return{authorized:true,kind};
  }
}
