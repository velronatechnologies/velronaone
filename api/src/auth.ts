import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Post,
  Patch,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { Request } from "express";
import jwt from "jsonwebtoken";
import { query, transaction } from "./db";

const scrypt = promisify(scryptCallback);
function requireJwtSecret(): string {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32)
    throw new Error("JWT_SECRET must be at least 32 characters");
  return value;
}
const secret = requireJwtSecret();

export type Principal = {
  userId: string;
  organizationId: string;
  role: string;
  platformAdmin: boolean;
  canViewCost: boolean;
  canDeleteInvoices: boolean;
};
export type AuthedRequest = Request & { principal: Principal };
const tokenFor = (userId: string, organizationId: string) =>
  jwt.sign({ organizationId }, secret, { subject: userId, expiresIn: "12h" });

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
    }> (
      `
      SELECT m.role, m.can_view_cost, m.can_delete_invoices, l.status, l.expires_at, u.email FROM core.memberships m
      JOIN core.licenses l ON l.organization_id = m.organization_id
      JOIN core.users u ON u.id = m.user_id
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
      (!platformAdmin &&
        (membership.status === "suspended" ||
          membership.expires_at <= new Date()))
    ) {
      throw new UnauthorizedException("Membership or license is inactive");
    }
    req.principal = {
      userId: claims.sub,
      organizationId: claims.organizationId,
      role: membership.role,
      platformAdmin,
      canViewCost: membership.can_view_cost || ["owner","admin"].includes(membership.role),
      canDeleteInvoices: membership.can_delete_invoices || ["owner","admin"].includes(membership.role),
    };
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
        const user = await client.query<{ id: string }>(
          "INSERT INTO core.users(email, password_hash) VALUES($1,$2) RETURNING id",
          [email, passwordHash],
        );
        await client.query(
          "INSERT INTO core.memberships(organization_id,user_id,role) VALUES($1,$2,'owner')",
          [org.rows[0].id, user.rows[0].id],
        );
        await client.query(
          "INSERT INTO core.licenses(organization_id,status,expires_at) VALUES($1,'trial',now() + interval '30 days')",
          [org.rows[0].id],
        );
        return { userId: user.rows[0].id, organizationId: org.rows[0].id };
      });
      return { ...ids, token: tokenFor(ids.userId, ids.organizationId) };
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new ConflictException("Email already registered");
      throw error;
    }
  }

  @Post("login")
  async login(@Body() body: { email?: string; password?: string }) {
    const result = await query<{
      id: string;
      password_hash: string;
      organization_id: string;
    }>(
      `
      SELECT u.id, u.password_hash, m.organization_id FROM core.users u
      JOIN core.memberships m ON m.user_id = u.id WHERE u.email = $1
      ORDER BY m.organization_id LIMIT 1`,
      [body.email?.trim().toLowerCase()],
    );
    const user = result.rows[0];
    if (
      !user ||
      !body.password ||
      !(await verifyPassword(body.password, user.password_hash))
    )
      throw new UnauthorizedException("Invalid credentials");
    return {
      userId: user.id,
      organizationId: user.organization_id,
      token: tokenFor(user.id, user.organization_id),
    };
  }

  @Get("me")
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthedRequest) {
    return req.principal;
  }

  @Get("organization")
  @UseGuards(AuthGuard)
  async organization(@Req() req: AuthedRequest) {
    const result = await query(
      `SELECT name,trade_name,gstin,pan,billing_email,phone_e164,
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
       RETURNING name,trade_name,gstin,pan,billing_email,phone_e164,
        address_line1,address_line2,city,state,postal_code,country_code,
        setup_completed_at,selected_module`,
      [req.principal.organizationId, name, body.tradeName?.trim() || null,
        gstin, pan, billingEmail, phone, body.addressLine1.trim(),
        body.addressLine2?.trim() || null, body.city.trim(), body.state.trim(),
        body.postalCode.trim(), countryCode],
    );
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
    return result.rows[0];
  }
}
