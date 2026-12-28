import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  ForbiddenException,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Post,
  Patch,
  Req,
  UnauthorizedException,
  HttpException,
  UseGuards,
} from "@nestjs/common";
import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { Request } from "express";
import jwt from "jsonwebtoken";
import { query, transaction } from "./db";
import { enforcePermission, permissionFor } from "./permissions";
import { sendEmail } from "./mailer";

const scrypt = promisify(scryptCallback);
function requireJwtSecret(): string {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32)
    throw new Error("JWT_SECRET must be at least 32 characters");
  return value;
}
const secret = requireJwtSecret();
const rateWindows = new Map<string, { count: number; resetAt: number }>();
const loginFailureWindows = new Map<string, { count: number; lockedUntil: number; touchedAt: number }>();
let rateLimitTouches = 0;
function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  if (++rateLimitTouches % 256 === 0) {
    for (const [candidate, entry] of rateWindows) if (entry.resetAt <= now) rateWindows.delete(candidate);
    for (const [candidate, entry] of loginFailureWindows) if (entry.lockedUntil <= now && entry.touchedAt < now - 30 * 60_000) loginFailureWindows.delete(candidate);
  }
  const current = rateWindows.get(key);
  if (!current || current.resetAt <= now) {
    rateWindows.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  current.count += 1;
  if (current.count > max) throw new HttpException("Too many attempts. Please wait and try again.",429);
}
function loginLockKey(ip: string, email: string) {
  return `login-failures:${ip}:${createHash("sha256").update(email).digest("hex")}`;
}
function assertLoginNotLocked(key: string) {
  const entry = loginFailureWindows.get(key);
  if (entry && entry.lockedUntil > Date.now()) throw new HttpException("Too many failed sign-in attempts. Please wait before trying again.", 429);
}
function recordLoginFailure(key: string) {
  const now = Date.now();
  const entry = loginFailureWindows.get(key) || { count: 0, lockedUntil: 0, touchedAt: now };
  entry.count += 1;
  entry.touchedAt = now;
  if (entry.count >= 5) entry.lockedUntil = now + Math.min(30 * 60_000, 60_000 * 2 ** Math.min(entry.count - 5, 5));
  loginFailureWindows.set(key, entry);
}
const hashInvite = (token: string) => createHash("sha256").update(token).digest("hex");

export type Principal = {
  userId: string;
  organizationId: string;
  role: string;
  platformAdmin: boolean;
  canViewCost: boolean;
  canDeleteInvoices: boolean;
  branchId: string | null;
  branchAccessIds: string[];
  branchCanOperate: boolean;
  allBranches: boolean;
  emailVerified?: boolean;
};
export type AuthedRequest = Request & { principal: Principal };
const tokenFor = (userId: string, organizationId: string, sessionVersion = 0) =>
  jwt.sign({ organizationId, sessionVersion }, secret, { subject: userId, expiresIn: "12h" });

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = ((await scrypt(password, salt, 64)) as Buffer).toString("hex");
  return `${salt}:${hash}`;
}
async function verifyPassword(password: string, stored: string) {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  const target = Buffer.from(expected, "hex");
  return actual.length === target.length && timingSafeEqual(actual, target);
}

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const bearer = req.headers.authorization;
    if (!bearer?.startsWith("Bearer "))
      throw new UnauthorizedException("Bearer token required");
    let claims: jwt.JwtPayload;
    try {
      const parsed = jwt.verify(bearer.slice(7), secret);
      if (typeof parsed === "string") throw new Error("Invalid token");
      claims = parsed;
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (
      typeof claims.sub !== "string" ||
      typeof claims.organizationId !== "string"
    )
      throw new UnauthorizedException();
    const result = await query<{
      role: string;
      status: string;
      expires_at: Date;
      email: string;
      can_view_cost: boolean;
      can_delete_invoices: boolean;
      is_active: boolean;
      session_version: number;
      email_verified_at: Date | null;
      subscription_plan: string | null;
      subscription_status: string | null;
      subscription_trial_ends_at: Date | null;
      subscription_period_end: Date | null;
      subscription_grace_until: Date | null;
    }> (
      `
      SELECT m.role,m.can_view_cost,m.can_delete_invoices,m.is_active,l.status,l.expires_at,
             u.email,u.session_version,u.email_verified_at,s.plan subscription_plan,s.status subscription_status,
             s.trial_ends_at subscription_trial_ends_at,s.period_end subscription_period_end,s.grace_until subscription_grace_until FROM core.memberships m
      JOIN core.licenses l ON l.organization_id = m.organization_id
      JOIN core.users u ON u.id = m.user_id
      LEFT JOIN core.subscriptions s ON s.organization_id=m.organization_id
      WHERE m.user_id = $1 AND m.organization_id = $2`,
      [claims.sub, claims.organizationId],
    );
    const membership = result.rows[0];
    const platformAdmins = [
      "velronatechnologies@gmail.com",
      ...(process.env.PLATFORM_ADMIN_EMAILS || "").split(","),
    ]
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    const platformAdmin = Boolean(
      membership && platformAdmins.includes(membership.email.toLowerCase()),
    );
    if (
      !membership ||
      !membership.is_active ||
      Number(claims.sessionVersion ?? 0) !== membership.session_version ||
      (!platformAdmin && membership.status === "suspended")
    ) {
      throw new UnauthorizedException("Membership or license is inactive");
    }
    rateLimit(`api-user:${claims.sub}:${claims.organizationId}`, 600, 60_000);
    const now = new Date();
    let subscriptionStatus = membership.subscription_status || (membership.status === "active" ? "active" : "trialing");
    const expiredTrial = subscriptionStatus === "trialing" && Boolean(membership.subscription_trial_ends_at && membership.subscription_trial_ends_at <= now);
    const expiredGrace = subscriptionStatus === "past_due" && Boolean(membership.subscription_grace_until && membership.subscription_grace_until <= now);
    const expiredCancellation = subscriptionStatus === "cancelled" && Boolean(membership.subscription_period_end && membership.subscription_period_end <= now);
    const expiredPaidPeriod = subscriptionStatus === "active" && Boolean(membership.subscription_period_end && membership.subscription_period_end <= now);
    const legacyTrialExpired = !membership.subscription_status && membership.status === "trial" && membership.expires_at <= now;
    if (expiredTrial || expiredGrace || expiredCancellation || expiredPaidPeriod || legacyTrialExpired) {
      subscriptionStatus = "read_only";
      await query("UPDATE core.subscriptions SET status='read_only',updated_at=now() WHERE organization_id=$1 AND status<>'read_only'", [claims.organizationId]);
    }
    const requestedBranch = typeof req.headers["x-branch-id"] === "string" ? req.headers["x-branch-id"] : "";
    const branchResult = await query<{id:string;is_default:boolean;can_operate:boolean}>(
      `SELECT b.id,b.is_default,COALESCE(a.can_operate,false) can_operate
       FROM core.branches b
       LEFT JOIN core.user_branch_access a ON a.organization_id=b.organization_id AND a.branch_id=b.id AND a.user_id=$2
       WHERE b.organization_id=$1 AND b.is_active AND (
         $3::boolean OR a.can_view=true
       ) ORDER BY b.is_default DESC,b.name`,
      [claims.organizationId,claims.sub,["owner","admin","manager"].includes(membership.role)||platformAdmin],
    );
    const branchRows = branchResult.rows;
    if (!branchRows.length) throw new ForbiddenException("No active branch is assigned to this workspace user.");
    const allBranches = requestedBranch.toLowerCase() === "all";
    if (allBranches && !["owner","admin","manager"].includes(membership.role) && !platformAdmin)
      throw new ForbiddenException("You do not have permission to view all branches.");
    if (allBranches && req.method !== "GET" && req.method !== "HEAD")
      throw new ForbiddenException("Choose a single branch before making changes.");
    const branch = allBranches ? null : branchRows.find((row)=>row.id===requestedBranch) || (!requestedBranch ? branchRows.find((row)=>row.is_default) || branchRows[0] : undefined);
    if (!allBranches && !branch) throw new ForbiddenException("You do not have access to the selected branch.");
    const permission = permissionFor(req.method,req.path);
    if (branch && req.method !== "GET" && req.method !== "HEAD" && !branch.can_operate && permission !== "branch.manage" && permission !== "branch.assign_users")
      throw new ForbiddenException("You have view-only access to this branch.");
    req.principal = {
      userId: claims.sub,
      organizationId: claims.organizationId,
      role: membership.role,
      platformAdmin,
      canViewCost: membership.can_view_cost || ["owner","admin"].includes(membership.role),
      canDeleteInvoices: membership.can_delete_invoices || ["owner","admin"].includes(membership.role),
      branchId: branch?.id ?? null,
      branchAccessIds: branchRows.map((row)=>row.id),
      branchCanOperate: Boolean(branch?.can_operate) || ["owner","admin","manager"].includes(membership.role) || platformAdmin,
      allBranches,
      emailVerified: Boolean(membership.email_verified_at),
    };
    const subscriptionWritesAllowed = req.path.startsWith("/billing/");
    if (subscriptionStatus === "read_only" && req.method !== "GET" && req.method !== "HEAD" && !subscriptionWritesAllowed) {
      throw new ForbiddenException("This workspace is read-only because its trial or paid period has ended. Choose a plan or contact support to restore access.");
    }
    const plan = membership.subscription_plan || "starter";
    const path = req.path.replace(/\/$/, "");
    if (path.startsWith("/pos/") && plan === "starter") {
      throw new ForbiddenException("POS is available on Growth and Multi-Branch plans. Upgrade to continue.");
    }
    if ((path === "/branches" && req.method !== "GET") || path === "/workspace/invites" || path === "/workspace/members") {
      const isBranchCreation = path === "/branches" && req.method !== "GET";
      const limit = plan === "starter" ? (isBranchCreation ? 1 : 3) : plan === "growth" ? (isBranchCreation ? 1 : 10) : Number.MAX_SAFE_INTEGER;
      if (limit !== Number.MAX_SAFE_INTEGER) {
        const countSql = isBranchCreation
          ? "SELECT count(*)::int count FROM core.branches WHERE organization_id=$1 AND is_active"
          : "SELECT (SELECT count(*) FROM core.memberships WHERE organization_id=$1 AND is_active) + (SELECT count(*) FROM core.workspace_invites WHERE organization_id=$1 AND accepted_at IS NULL AND expires_at>now()) count";
        const current = await query<{ count: number }>(countSql, [claims.organizationId]);
        if (Number(current.rows[0]?.count || 0) >= limit) throw new ForbiddenException(`Your ${plan === "starter" ? "Starter" : "Growth"} plan limit has been reached (${limit} ${isBranchCreation ? "branch" : "other users"}). Upgrade your plan to add more.`);
      }
    }
    // A selected branch is a server-side scope, not only a UI preference.
    // Guard document IDs centrally so routes cannot bypass branch isolation by
    // replacing an ID in the URL.
    if (!allBranches) {
      const pathname = req.path.replace(/\/$/, "");
      const branchScopedId =
        pathname.match(/^\/finance\/invoices\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/purchases\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/quotations\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/sales-orders\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/pos\/bills\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/expenses\/([0-9a-f-]{36})$/i)?.[1] ||
        pathname.match(/^\/money\/accounts\/([0-9a-f-]{36})(?:\/statement)?$/i)?.[1] ||
        pathname.match(/^\/returns\/(?:sales|purchases)\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1] ||
        pathname.match(/^\/branches\/transfers\/([0-9a-f-]{36})(?:\/.*)?$/i)?.[1];
      if (branchScopedId) {
        const table = pathname.startsWith("/finance/invoices/") ? "finance.invoices" :
          pathname.startsWith("/purchases/") ? "finance.purchases" :
          pathname.startsWith("/quotations/") ? "finance.quotations" :
          pathname.startsWith("/sales-orders/") ? "finance.sales_orders" :
          pathname.startsWith("/pos/bills/") ? "finance.pos_bills" :
          pathname.startsWith("/expenses/") ? "finance.expenses" :
          pathname.startsWith("/money/accounts/") ? "finance.money_accounts" :
          pathname.startsWith("/returns/sales/") ? "finance.credit_notes" :
          pathname.startsWith("/returns/purchases/") ? "finance.debit_notes" : "inventory.stock_transfers";
        const match = await query<{ branch_id: string | null; from_branch_id?: string; to_branch_id?: string }>(
          table === "inventory.stock_transfers"
            ? `SELECT from_branch_id,to_branch_id FROM ${table} WHERE organization_id=$1 AND id=$2`
            : `SELECT branch_id FROM ${table} WHERE organization_id=$1 AND id=$2`,
          [claims.organizationId,branchScopedId],
        );
        const row = match.rows[0];
        const allowed = row && (table === "inventory.stock_transfers"
          ? [row.from_branch_id,row.to_branch_id].every((id)=>req.principal.branchAccessIds.includes(id!)) && (req.principal.allBranches || row.from_branch_id===req.principal.branchId || row.to_branch_id===req.principal.branchId)
          : req.principal.branchAccessIds.includes(row.branch_id!) && row.branch_id===req.principal.branchId);
        if (row && !allowed) throw new ForbiddenException("You do not have access to this branch’s record.");
      }
    }
    if (permission) enforcePermission(req.principal.role, permission, req.principal);
    return true;
  }
}

@Controller("auth")
export class AuthController {
  @Post("register")
  async register(
    @Body()
    body: {
      organizationName?: string;
      tradeName?: string;
      gstin?: string;
      pan?: string;
      billingEmail?: string;
      phoneE164?: string;
      addressLine1?: string;
      addressLine2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      countryCode?: string;
      gstNotRegistered?: boolean;
      email?: string;
      password?: string;
    },
  ) {
    const name = body.organizationName?.trim();
    const email = body.email?.trim().toLowerCase();
    const countryCode = (body.countryCode || "IN").trim().toUpperCase();
    const gstin = body.gstin?.trim().toUpperCase() || null;
    const pan = body.pan?.trim().toUpperCase() || null;
    const billingEmail = body.billingEmail?.trim().toLowerCase() || email;
    const phone = body.phoneE164?.trim() || null;
    const addressLine1 = body.addressLine1?.trim();
    const city = body.city?.trim();
    const state = body.state?.trim();
    const postalCode = body.postalCode?.trim();
    const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
    const panPattern = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
    if (
      !name ||
      name.length > 160 ||
      (body.tradeName && body.tradeName.trim().length > 160) ||
      !email ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
      !body.password ||
      body.password.length < 12 ||
      !/^[A-Z]{2}$/.test(countryCode) ||
      !addressLine1 ||
      addressLine1.length > 200 ||
      (body.addressLine2 && body.addressLine2.trim().length > 200) ||
      !city ||
      city.length > 100 ||
      !state ||
      state.length > 100 ||
      !postalCode ||
      postalCode.length > 20 ||
      (billingEmail &&
        (billingEmail.length > 254 ||
          !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(billingEmail))) ||
      (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) ||
      (gstin &&
        (gstin.length > 30 ||
          (countryCode === "IN" && !gstinPattern.test(gstin)))) ||
      (countryCode === "IN" && !body.gstNotRegistered && !gstin) ||
      (pan && !panPattern.test(pan)) ||
      (gstin && pan && countryCode === "IN" && gstin.slice(2, 12) !== pan)
    ) {
      throw new BadRequestException(
        "Enter valid company, tax, billing address, and account details. Indian GST registered businesses must provide a valid GSTIN.",
      );
    }
    const passwordHash = await hashPassword(body.password);
    try {
      const verificationToken = randomBytes(32).toString("base64url");
      const ids = await transaction(async (client) => {
        const org = await client.query<{ id: string }>(
          `INSERT INTO core.organizations
          (name,trade_name,gstin,pan,billing_email,phone_e164,address_line1,address_line2,city,state,postal_code,country_code)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [
            name,
            body.tradeName?.trim() || null,
            gstin,
            pan,
            billingEmail,
            phone,
            addressLine1,
            body.addressLine2?.trim() || null,
            city,
            state,
            postalCode,
            countryCode,
          ],
        );
        const user = await client.query<{ id: string; session_version: number }>(
          "INSERT INTO core.users(email, password_hash) VALUES($1,$2) RETURNING id,session_version",
          [email, passwordHash],
        );
        await client.query(
          "INSERT INTO core.email_verification_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '24 hours')",
          [user.rows[0].id, hashInvite(verificationToken)],
        );
        await client.query(
          "INSERT INTO core.memberships(organization_id,user_id,role) VALUES($1,$2,'owner')",
          [org.rows[0].id, user.rows[0].id],
        );
        await client.query(
          "INSERT INTO core.licenses(organization_id,status,expires_at) VALUES($1,'trial',now() + interval '14 days')",
          [org.rows[0].id],
        );
        await client.query(
          "INSERT INTO core.subscriptions(organization_id,plan,status,billing_cycle,trial_ends_at) VALUES($1,'starter','trialing','annual',now() + interval '14 days') ON CONFLICT(organization_id) DO NOTHING",
          [org.rows[0].id],
        );
        return { userId: user.rows[0].id, organizationId: org.rows[0].id, sessionVersion: user.rows[0].session_version };
      });
      const origin = (process.env.PUBLIC_APP_URL || process.env.APP_ORIGIN || "https://velronaone.velrona.com").replace(/\/$/, "");
      const emailVerificationEmailSent = await sendEmail({
        to: email!,
        subject: "Verify your Velrona One email",
        text: `Use this secure link within 24 hours to verify your Velrona One email: ${origin}/?verifyEmail=${encodeURIComponent(verificationToken)}`,
        purpose: "verification",
      });
      return { userId: ids.userId, organizationId: ids.organizationId, token: tokenFor(ids.userId, ids.organizationId, ids.sessionVersion), emailVerified: false, emailVerificationEmailSent };
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new ConflictException("Email already registered");
      throw error;
    }
  }

  @Post("login")
  async login(@Req() req: Request, @Body() body: { email?: string; password?: string; organizationId?: string }) {
    rateLimit(`login:${req.ip}`, 12, 15 * 60 * 1000);
    const email = body.email?.trim().toLowerCase() || "";
    const failureKey = loginLockKey(req.ip || "unknown", email);
    assertLoginNotLocked(failureKey);
    const result = await query<{
      id: string;
      password_hash: string;
      organization_id: string;
      session_version: number;
    }>(
      `
      SELECT u.id,u.password_hash,u.session_version,m.organization_id FROM core.users u
      JOIN core.memberships m ON m.user_id = u.id WHERE u.email = $1 AND m.is_active AND ($2::uuid IS NULL OR m.organization_id=$2)
      ORDER BY m.organization_id LIMIT 1`,
      [email, body.organizationId || null],
    );
    const user = result.rows[0];
    if (
      !user ||
      !body.password ||
      !(await verifyPassword(body.password, user.password_hash))
    )
      {
        recordLoginFailure(failureKey);
        throw new UnauthorizedException("Invalid credentials");
      }
    loginFailureWindows.delete(failureKey);
    return {
      userId: user.id,
      organizationId: user.organization_id,
      token: tokenFor(user.id, user.organization_id, user.session_version),
    };
  }

  @Post("password-reset/request")
  async requestPasswordReset(@Req() req: Request, @Body() body: { email?: string }) {
    rateLimit(`password-reset:${req.ip}`, 8, 15 * 60 * 1000);
    const email = body.email?.trim().toLowerCase();
    if (email && email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      const user = await query<{ id: string }>("SELECT id FROM core.users WHERE email=$1", [email]);
      if (user.rowCount) {
        const resetToken = randomBytes(32).toString("base64url");
        await transaction(async (client) => {
          await client.query("UPDATE core.password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [user.rows[0].id]);
          await client.query("INSERT INTO core.password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '30 minutes')", [user.rows[0].id, hashInvite(resetToken)]);
        });
        const origin = (process.env.PUBLIC_APP_URL || process.env.APP_ORIGIN || "https://velronaone.velrona.com").replace(/\/$/, "");
        await sendEmail({
          to: email,
          subject: "Reset your Velrona One password",
          text: `Use this secure link within 30 minutes to set a new Velrona One password: ${origin}/?resetPassword=${encodeURIComponent(resetToken)}`,
          purpose: "password_reset",
        });
      }
    }
    return { message: "If an account matches that email, a password reset link will be sent." };
  }

  @Post("password-reset/complete")
  async completePasswordReset(@Req() req: Request, @Body() body: { token?: string; password?: string }) {
    rateLimit(`password-reset-complete:${req.ip}`, 20, 15 * 60 * 1000);
    if (!body.token || body.token.length < 32 || !body.password || body.password.length < 12 || body.password.length > 256)
      throw new BadRequestException("Use a valid reset link and a password with at least 12 characters.");
    const passwordHash = await hashPassword(body.password);
    await transaction(async (client) => {
      const token = await client.query<{ id: string; user_id: string }>(
        "SELECT id,user_id FROM core.password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE",
        [hashInvite(body.token!)],
      );
      if (!token.rowCount) throw new UnauthorizedException("This password reset link is invalid, expired, or already used.");
      await client.query("UPDATE core.users SET password_hash=$2,session_version=session_version+1 WHERE id=$1", [token.rows[0].user_id, passwordHash]);
      await client.query("UPDATE core.password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [token.rows[0].user_id]);
    });
    return { passwordUpdated: true, message: "Password updated. Sign in with your new password." };
  }

  @Post("email-verification/verify")
  async verifyEmail(@Body() body: { token?: string }) {
    if (!body.token || body.token.length < 32) throw new BadRequestException("Use a valid email verification link.");
    await transaction(async (client) => {
      const token = await client.query<{ id: string; user_id: string }>(
        "SELECT id,user_id FROM core.email_verification_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE",
        [hashInvite(body.token!)],
      );
      if (!token.rowCount) throw new UnauthorizedException("This email verification link is invalid, expired, or already used.");
      await client.query("UPDATE core.users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1", [token.rows[0].user_id]);
      await client.query("UPDATE core.email_verification_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [token.rows[0].user_id]);
    });
    return { verified: true, message: "Email verified." };
  }

  @Post("email-verification/resend")
  @UseGuards(AuthGuard)
  async resendVerification(@Req() req: AuthedRequest) {
    rateLimit(`email-verification:${req.ip}:${req.principal.userId}`, 4, 60 * 60 * 1000);
    const user = await query<{ email: string; email_verified_at: Date | null }>("SELECT email,email_verified_at FROM core.users WHERE id=$1", [req.principal.userId]);
    if (!user.rowCount || user.rows[0].email_verified_at) return { sent: false, message: "This email is already verified." };
    const token = randomBytes(32).toString("base64url");
    await transaction(async (client) => {
      await client.query("UPDATE core.email_verification_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [req.principal.userId]);
      await client.query("INSERT INTO core.email_verification_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '24 hours')", [req.principal.userId, hashInvite(token)]);
    });
    const origin = (process.env.PUBLIC_APP_URL || process.env.APP_ORIGIN || "https://velronaone.velrona.com").replace(/\/$/, "");
    const sent = await sendEmail({ to: user.rows[0].email, subject: "Verify your Velrona One email", text: `Use this secure link within 24 hours to verify your Velrona One email: ${origin}/?verifyEmail=${encodeURIComponent(token)}`, purpose: "verification" });
    return { sent, message: sent ? "Verification email sent." : "Email delivery is not configured. Ask your administrator to configure the email provider." };
  }

  @Get("me")
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthedRequest) {
    return req.principal;
  }

  @Get("workspaces")
  @UseGuards(AuthGuard)
  async workspaces(@Req() req: AuthedRequest) {
    return (await query("SELECT o.id,o.name,o.trade_name,m.role FROM core.memberships m JOIN core.organizations o ON o.id=m.organization_id WHERE m.user_id=$1 AND m.is_active ORDER BY o.name",[req.principal.userId])).rows;
  }

  @Post("switch-workspace")
  @UseGuards(AuthGuard)
  async switchWorkspace(@Req() req: AuthedRequest, @Body() body: { organizationId?: string }) {
    if (!body.organizationId) throw new BadRequestException("Choose a workspace you belong to.");
    const result = await query<{session_version:number}>("SELECT u.session_version FROM core.memberships m JOIN core.users u ON u.id=m.user_id WHERE m.user_id=$1 AND m.organization_id=$2 AND m.is_active",[req.principal.userId,body.organizationId]);
    if (!result.rowCount) throw new UnauthorizedException("This account does not have active access to that workspace.");
    return { token: tokenFor(req.principal.userId,body.organizationId,result.rows[0].session_version), organizationId: body.organizationId };
  }

  @Post("accept-invite")
  async acceptInvite(@Req() req: Request, @Body() body: { token?: string; email?: string; phoneE164?: string; password?: string }) {
    rateLimit(`invite-accept:${req.ip}`, 30, 15 * 60 * 1000);
    if (!body.token || body.token.length < 32 || !body.email?.trim() || !body.password || body.password.length < 12 || (body.phoneE164 && !/^\+[1-9]\d{7,14}$/.test(body.phoneE164))) throw new BadRequestException("Enter the invitation link, a valid email, and a password with at least 12 characters.");
    const email=body.email.trim().toLowerCase();
    const newPasswordHash=await hashPassword(body.password);
    const accepted=await transaction(async client=>{
      const invite=(await client.query<{id:string;organization_id:string;email:string|null;phone_e164:string|null;role:string}>("SELECT id,organization_id,email,phone_e164,role FROM core.workspace_invites WHERE token_hash=$1 AND accepted_at IS NULL AND expires_at>now() FOR UPDATE",[hashInvite(body.token!)])).rows[0];
      if(!invite)throw new UnauthorizedException("This invitation is invalid, expired, or already used.");
      const subscription=(await client.query<{plan:string}>("SELECT plan FROM core.subscriptions WHERE organization_id=$1",[invite.organization_id])).rows[0];
      const memberLimit=subscription?.plan==="starter"?3:subscription?.plan==="growth"?10:Number.MAX_SAFE_INTEGER;
      if(memberLimit!==Number.MAX_SAFE_INTEGER){const count=await client.query<{count:number}>("SELECT (SELECT count(*) FROM core.memberships WHERE organization_id=$1 AND is_active)+(SELECT count(*) FROM core.workspace_invites WHERE organization_id=$1 AND accepted_at IS NULL AND expires_at>now() AND id<>$2) count",[invite.organization_id,invite.id]);if(Number(count.rows[0]?.count||0)>=memberLimit)throw new ForbiddenException(`This workspace has reached its ${subscription?.plan} user limit. An owner must upgrade the plan before accepting this invitation.`);}
      if(invite.email&&invite.email!==email)throw new UnauthorizedException("Sign in with the email address this invitation was sent to.");
      if(invite.phone_e164&&invite.phone_e164!==body.phoneE164)throw new UnauthorizedException("Use the phone number this invitation was sent to.");
      let user=(await client.query<{id:string;password_hash:string;session_version:number}>("SELECT id,password_hash,session_version FROM core.users WHERE email=$1 FOR UPDATE",[email])).rows[0];
      if(user){if(!(await verifyPassword(body.password!,user.password_hash)))throw new UnauthorizedException("The password is incorrect for this existing account.");}
      else user=(await client.query<{id:string;password_hash:string;session_version:number}>("INSERT INTO core.users(email,password_hash,phone_e164) VALUES($1,$2,$3) RETURNING id,password_hash,session_version",[email,newPasswordHash,invite.phone_e164||body.phoneE164||null])).rows[0];
      await client.query("INSERT INTO core.memberships(organization_id,user_id,role,is_active) VALUES($1,$2,$3,true) ON CONFLICT(organization_id,user_id) DO UPDATE SET role=CASE WHEN core.memberships.role='owner' THEN 'owner' ELSE EXCLUDED.role END,is_active=true",[invite.organization_id,user.id,invite.role]);
      await client.query("UPDATE core.workspace_invites SET accepted_at=now(),accepted_by=$2 WHERE id=$1",[invite.id,user.id]);
      await client.query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'user_invite_accepted','membership',$2,$3)",[invite.organization_id,user.id,JSON.stringify({role:invite.role,inviteId:invite.id})]);
      return {userId:user.id,organizationId:invite.organization_id,sessionVersion:user.session_version};
    });
    return {...accepted,token:tokenFor(accepted.userId,accepted.organizationId,accepted.sessionVersion)};
  }

  @Get("organization")
  @UseGuards(AuthGuard)
  async organization(@Req() req: AuthedRequest) {
    const result = await query(
      `SELECT id,name,trade_name,gstin,pan,billing_email,phone_e164,
      address_line1,address_line2,city,state,postal_code,country_code,
      setup_completed_at,selected_module
      FROM core.organizations WHERE id=$1`,
      [req.principal.organizationId],
    );
    return result.rows[0];
  }

  @Patch("organization")
  @UseGuards(AuthGuard)
  async updateOrganization(
    @Req() req: AuthedRequest,
    @Body()
    body: {
      name?: string;
      tradeName?: string;
      gstin?: string;
      pan?: string;
      billingEmail?: string;
      phoneE164?: string;
      addressLine1?: string;
      addressLine2?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      countryCode?: string;
    },
  ) {
    const name = body.name?.trim();
    const billingEmail = body.billingEmail?.trim().toLowerCase();
    const countryCode = (body.countryCode || "IN").trim().toUpperCase();
    const phone = body.phoneE164?.trim() || null;
    const gstin = body.gstin?.trim().toUpperCase() || null;
    const pan = body.pan?.trim().toUpperCase() || null;
    if (
      !name || name.length > 160 ||
      (body.tradeName && body.tradeName.trim().length > 160) ||
      !billingEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(billingEmail) ||
      (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) ||
      !body.addressLine1?.trim() || body.addressLine1.trim().length > 200 ||
      (body.addressLine2 && body.addressLine2.trim().length > 200) ||
      !body.city?.trim() || body.city.trim().length > 100 ||
      !body.state?.trim() || body.state.trim().length > 100 ||
      !body.postalCode?.trim() || body.postalCode.trim().length > 20 ||
      !/^[A-Z]{2}$/.test(countryCode) ||
      (gstin && gstin.length > 30) || (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan))
    ) {
      throw new BadRequestException("Enter valid business and billing details.");
    }
    const result = await query(
      `UPDATE core.organizations SET
        name=$2,trade_name=$3,gstin=$4,pan=$5,billing_email=$6,phone_e164=$7,
        address_line1=$8,address_line2=$9,city=$10,state=$11,postal_code=$12,
        country_code=$13,setup_completed_at=COALESCE(setup_completed_at,now())
       WHERE id=$1
       RETURNING id,name,trade_name,gstin,pan,billing_email,phone_e164,
        address_line1,address_line2,city,state,postal_code,country_code,
        setup_completed_at,selected_module`,
      [req.principal.organizationId, name, body.tradeName?.trim() || null,
        gstin, pan, billingEmail, phone, body.addressLine1.trim(),
        body.addressLine2?.trim() || null, body.city.trim(), body.state.trim(),
        body.postalCode.trim(), countryCode],
    );
    await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'workspace_settings_changed','organization',$3)",[req.principal.organizationId,req.principal.userId,JSON.stringify({fields:Object.keys(body)})]);
    return result.rows[0];
  }

  @Post("module")
  @UseGuards(AuthGuard)
  async selectModule(
    @Req() req: AuthedRequest,
    @Body() body: { module?: string },
  ) {
    if (body.module !== "billing" && body.module !== "inventory")
      throw new BadRequestException("Choose an available Velrona One tool.");
    const result = await query(
      `UPDATE core.organizations SET selected_module=$2
       WHERE id=$1 AND setup_completed_at IS NOT NULL
       RETURNING selected_module`,
      [req.principal.organizationId, body.module],
    );
    if (!result.rowCount)
      throw new BadRequestException("Complete business setup first.");
    await query("INSERT INTO core.audit_log(organization_id,actor_user_id,action,entity_type,details) VALUES($1,$2,'workspace_settings_changed','organization',$3)",[req.principal.organizationId,req.principal.userId,JSON.stringify({selectedModule:body.module})]);
    return result.rows[0];
  }
}
