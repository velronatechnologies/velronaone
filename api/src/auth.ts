import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, Get, Injectable, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Request } from 'express';
import jwt from 'jsonwebtoken';
import { query, transaction } from './db';

const scrypt = promisify(scryptCallback);
function requireJwtSecret(): string {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  return value;
}
const secret = requireJwtSecret();

export type Principal = { userId: string; organizationId: string; role: string };
export type AuthedRequest = Request & { principal: Principal };
const tokenFor = (userId: string, organizationId: string) => jwt.sign({ organizationId }, secret, { subject: userId, expiresIn: '12h' });

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scrypt(password, salt, 64) as Buffer).toString('hex');
  return `${salt}:${hash}`;
}
async function verifyPassword(password: string, stored: string) {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = await scrypt(password, salt, 64) as Buffer;
  const target = Buffer.from(expected, 'hex');
  return actual.length === target.length && timingSafeEqual(actual, target);
}

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const bearer = req.headers.authorization;
    if (!bearer?.startsWith('Bearer ')) throw new UnauthorizedException('Bearer token required');
    let claims: jwt.JwtPayload;
    try {
      const parsed = jwt.verify(bearer.slice(7), secret);
      if (typeof parsed === 'string') throw new Error('Invalid token');
      claims = parsed;
    } catch { throw new UnauthorizedException('Invalid or expired token'); }
    if (typeof claims.sub !== 'string' || typeof claims.organizationId !== 'string') throw new UnauthorizedException();
    const result = await query<{ role: string; status: string; expires_at: Date }>(`
      SELECT m.role, l.status, l.expires_at FROM core.memberships m
      JOIN core.licenses l ON l.organization_id = m.organization_id
      WHERE m.user_id = $1 AND m.organization_id = $2`, [claims.sub, claims.organizationId]);
    const membership = result.rows[0];
    if (!membership || membership.status === 'suspended' || membership.expires_at <= new Date()) {
      throw new UnauthorizedException('Membership or license is inactive');
    }
    req.principal = { userId: claims.sub, organizationId: claims.organizationId, role: membership.role };
    return true;
  }
}

@Controller('auth')
export class AuthController {
  @Post('register')
  async register(@Body() body: { organizationName?: string; email?: string; password?: string }) {
    const name = body.organizationName?.trim();
    const email = body.email?.trim().toLowerCase();
    if (!name || name.length > 160 || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !body.password || body.password.length < 12) {
      throw new BadRequestException('Organization name, valid email and password of at least 12 characters are required');
    }
    const passwordHash = await hashPassword(body.password);
    try {
      const ids = await transaction(async client => {
        const org = await client.query<{ id: string }>('INSERT INTO core.organizations(name) VALUES($1) RETURNING id', [name]);
        const user = await client.query<{ id: string }>('INSERT INTO core.users(email, password_hash) VALUES($1,$2) RETURNING id', [email, passwordHash]);
        await client.query("INSERT INTO core.memberships(organization_id,user_id,role) VALUES($1,$2,'owner')", [org.rows[0].id, user.rows[0].id]);
        await client.query("INSERT INTO core.licenses(organization_id,status,expires_at) VALUES($1,'trial',now() + interval '30 days')", [org.rows[0].id]);
        return { userId: user.rows[0].id, organizationId: org.rows[0].id };
      });
      return { ...ids, token: tokenFor(ids.userId, ids.organizationId) };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new ConflictException('Email already registered');
      throw error;
    }
  }

  @Post('login')
  async login(@Body() body: { email?: string; password?: string }) {
    const result = await query<{ id: string; password_hash: string; organization_id: string }>(`
      SELECT u.id, u.password_hash, m.organization_id FROM core.users u
      JOIN core.memberships m ON m.user_id = u.id WHERE u.email = $1
      ORDER BY m.organization_id LIMIT 1`, [body.email?.trim().toLowerCase()]);
    const user = result.rows[0];
    if (!user || !body.password || !(await verifyPassword(body.password, user.password_hash))) throw new UnauthorizedException('Invalid credentials');
    return { userId: user.id, organizationId: user.organization_id, token: tokenFor(user.id, user.organization_id) };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthedRequest) { return req.principal; }
}
