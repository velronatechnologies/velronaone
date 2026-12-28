import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { AuthedRequest, AuthGuard } from "./auth";
import { query, transaction } from "./db";

const roles=["owner","admin","manager","cashier","inventory_staff","accountant","viewer"] as const;
type WorkspaceRole=typeof roles[number];
const inviteRoles=roles.filter((role)=>role!=="owner");
const validEmail=(email:string)=>email.length<=254&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
const hashInvite=(token:string)=>createHash("sha256").update(token).digest("hex");
const inviteWindows=new Map<string,{count:number;resetAt:number}>();
let inviteRateLimitTouches=0;
function limitInvite(ip:string){const now=Date.now();if(++inviteRateLimitTouches%256===0){for(const[candidate,entry]of inviteWindows)if(entry.resetAt<=now)inviteWindows.delete(candidate);}const key=`workspace-invite:${ip}`,current=inviteWindows.get(key);if(!current||current.resetAt<=now){inviteWindows.set(key,{count:1,resetAt:now+60*60*1000});return;}if(++current.count>30)throw new HttpException("Too many invitations. Please try again later.",429);}
const canAdmin=(req:AuthedRequest)=>{if(!["owner","admin"].includes(req.principal.role))throw new ForbiddenException("Only workspace owners and admins can manage users.");};
const audit=async(client:{query:(sql:string,values?:unknown[])=>Promise<unknown>},org:string,actor:string,action:string,id:string,details:Record<string,unknown>)=>client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,'membership',$4,$5)",[org,actor,action,id,JSON.stringify(details)]);

@Controller()
@UseGuards(AuthGuard)
export class WorkspaceAdminController {
  @Get("workspace/members")
  async members(@Req() req:AuthedRequest){canAdmin(req);return(await query("SELECT m.user_id,u.email,u.phone_e164,m.role,m.can_view_cost,m.can_delete_invoices,m.is_active FROM core.memberships m JOIN core.users u ON u.id=m.user_id WHERE m.organization_id=$1 ORDER BY u.email",[req.principal.organizationId])).rows;}

  @Post("workspace/members")
  async add(@Req() req:AuthedRequest,@Body() body:{email?:string;role?:string}){
    canAdmin(req);const email=body.email?.trim().toLowerCase();if(!email||!validEmail(email)||!roles.includes(body.role as WorkspaceRole))throw new BadRequestException("Provide a valid registered email and one of the workspace roles.");if(body.role==="owner"&&req.principal.role!=="owner")throw new ForbiddenException("Only an owner can assign the Owner role.");
    return transaction(async c=>{await c.query("SELECT id FROM core.organizations WHERE id=$1 FOR UPDATE",[req.principal.organizationId]);const user=await c.query("SELECT id FROM core.users WHERE email=$1",[email]);if(!user.rowCount)throw new BadRequestException("This email has not registered. Create an invitation instead.");const id=String(user.rows[0].id);const current=await c.query<{role:string;is_active:boolean}>("SELECT role,is_active FROM core.memberships WHERE organization_id=$1 AND user_id=$2 FOR UPDATE",[req.principal.organizationId,id]);if(current.rows[0]?.role==="owner"&&body.role!=="owner"){const count=await c.query("SELECT count(*)::int AS count FROM core.memberships WHERE organization_id=$1 AND role='owner' AND is_active AND user_id<>$2",[req.principal.organizationId,id]);if(Number(count.rows[0].count)<1)throw new ConflictException("A workspace must always have at least one active owner.");}const result=await c.query("INSERT INTO core.memberships(organization_id,user_id,role,is_active,can_view_cost,can_delete_invoices) VALUES($1,$2,$3,true,$4,$5) ON CONFLICT(organization_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=true RETURNING user_id,role,can_view_cost,can_delete_invoices,is_active",[req.principal.organizationId,id,body.role,body.role==="owner"||body.role==="admin",body.role==="owner"||body.role==="admin"]);await audit(c,req.principal.organizationId,req.principal.userId,"role_changed",id,{role:body.role,source:"direct_membership"});return result.rows[0];});
  }

  @Get("workspace/invites")
  async invites(@Req() req:AuthedRequest){canAdmin(req);return(await query("SELECT id,email,phone_e164,role,expires_at,accepted_at,created_at FROM core.workspace_invites WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100",[req.principal.organizationId])).rows;}

  @Post("workspace/invites")
  async invite(@Req() req:AuthedRequest,@Body() body:{email?:string;phoneE164?:string;role?:string}){
    canAdmin(req);limitInvite(req.ip||"unknown");const email=body.email?.trim().toLowerCase()||null;const phone=body.phoneE164?.trim()||null;if((!email&&!phone)||(email&&!validEmail(email))||(phone&&!/^\+[1-9]\d{7,14}$/.test(phone))||!inviteRoles.includes(body.role as Exclude<WorkspaceRole,"owner">))throw new BadRequestException("Provide a valid email or phone number and choose Admin, Manager, Cashier, Inventory Staff, Accountant, or Viewer.");
    if(body.role==="admin"&&req.principal.role!=="owner")throw new ForbiddenException("Only an owner can invite an admin.");
    const token=randomBytes(32).toString("base64url");
    const created=await transaction(async c=>{await c.query("SELECT id FROM core.organizations WHERE id=$1 FOR UPDATE",[req.principal.organizationId]);if(email){const existing=await c.query("SELECT m.user_id FROM core.users u JOIN core.memberships m ON m.user_id=u.id WHERE m.organization_id=$1 AND u.email=$2 AND m.is_active",[req.principal.organizationId,email]);if(existing.rowCount)throw new ConflictException("This person already has active access to this workspace.");}const r=await c.query("INSERT INTO core.workspace_invites(organization_id,email,phone_e164,role,token_hash,invited_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '7 days') RETURNING id,expires_at",[req.principal.organizationId,email,phone,body.role,hashInvite(token),req.principal.userId]);await audit(c,req.principal.organizationId,req.principal.userId,"user_invited",r.rows[0].id,{email,phoneE164:phone,role:body.role,expiresAt:r.rows[0].expires_at});return r.rows[0];});
    const origin=(process.env.APP_ORIGIN||"https://velronaone.velrona.com").replace(/\/$/,"");return{...created,email,phone_e164:phone,role:body.role,inviteLink:`${origin}/?invite=${encodeURIComponent(token)}`};
  }

  @Patch("workspace/members/:id")
  async update(@Req() req:AuthedRequest,@Param("id") id:string,@Body() body:{role?:string;canViewCost?:boolean;canDeleteInvoices?:boolean;isActive?:boolean}){
    canAdmin(req);if(body.role!==undefined&&!roles.includes(body.role as WorkspaceRole))throw new BadRequestException("Choose Owner, Admin, Manager, Cashier, Inventory Staff, Accountant, or Viewer.");if(body.role==="owner"&&req.principal.role!=="owner")throw new ForbiddenException("Only an owner can assign the Owner role.");if(body.isActive!==undefined&&typeof body.isActive!=="boolean")throw new BadRequestException("Active status must be true or false.");if(body.canViewCost!==undefined&&typeof body.canViewCost!=="boolean"||body.canDeleteInvoices!==undefined&&typeof body.canDeleteInvoices!=="boolean")throw new BadRequestException("Permissions must be true or false.");
    return transaction(async c=>{await c.query("SELECT id FROM core.organizations WHERE id=$1 FOR UPDATE",[req.principal.organizationId]);const current=await c.query<{role:string;is_active:boolean}>("SELECT role,is_active FROM core.memberships WHERE organization_id=$1 AND user_id=$2 FOR UPDATE",[req.principal.organizationId,id]);if(!current.rowCount)throw new BadRequestException("Workspace member not found.");const old=current.rows[0],nextRole=body.role||old.role,nextActive=body.isActive??old.is_active;if(old.role==="owner"&&(nextRole!=="owner"||!nextActive)){const count=await c.query("SELECT count(*)::int AS count FROM core.memberships WHERE organization_id=$1 AND role='owner' AND is_active AND user_id<>$2",[req.principal.organizationId,id]);if(Number(count.rows[0].count)<1)throw new ConflictException("A workspace must always have at least one active owner.");}const result=await c.query("UPDATE core.memberships SET role=$3,is_active=$4,can_view_cost=COALESCE($5,can_view_cost),can_delete_invoices=COALESCE($6,can_delete_invoices) WHERE organization_id=$1 AND user_id=$2 RETURNING user_id,role,can_view_cost,can_delete_invoices,is_active",[req.principal.organizationId,id,nextRole,nextActive,body.canViewCost??null,body.canDeleteInvoices??null]);const action=body.isActive===false?"user_deactivated":body.isActive===true&&!old.is_active?"user_reactivated":body.role!==undefined?"role_changed":"permissions_changed";await audit(c,req.principal.organizationId,req.principal.userId,action,id,{...body,oldRole:old.role,oldActive:old.is_active});return result.rows[0];});
  }

  @Get("workspace/audit")
  async auditLog(@Req() req:AuthedRequest,@Query("userId") userId?:string,@Query("action") action?:string,@Query("from") from?:string,@Query("to") to?:string){canAdmin(req);if((from&&!/^\d{4}-\d{2}-\d{2}$/.test(from))||(to&&!/^\d{4}-\d{2}-\d{2}$/.test(to)))throw new BadRequestException("Audit date filters must use YYYY-MM-DD.");return(await query("SELECT a.id,a.action,a.entity_type,a.entity_id,a.details,a.created_at,u.email AS actor_email FROM core.audit_log a LEFT JOIN core.users u ON u.id=a.actor_user_id WHERE a.organization_id=$1 AND($2::uuid IS NULL OR a.actor_user_id=$2) AND($3::text IS NULL OR a.action=$3) AND($4::date IS NULL OR a.created_at::date >= $4) AND($5::date IS NULL OR a.created_at::date <= $5) ORDER BY a.created_at DESC LIMIT 500",[req.principal.organizationId,userId||null,action||null,from||null,to||null])).rows;}
}
