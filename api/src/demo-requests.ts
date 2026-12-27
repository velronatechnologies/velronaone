import { BadRequestException, Body, Controller, HttpException, Post, Req } from "@nestjs/common";
import { Request } from "express";
import { query } from "./db";

const attempts = new Map<string, { count: number; resetAt: number }>();
function throttle(ip: string) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return;
  }
  current.count += 1;
  if (current.count > 5) throw new HttpException("Please wait before submitting another demo request.", 429);
}

@Controller("public/demo-requests")
export class DemoRequestsController {
  @Post()
  async create(@Req() req: Request, @Body() body: { name?: string; email?: string; company?: string; phone?: string; message?: string }) {
    throttle(req.ip || "unknown");
    const name = body.name?.trim() || "";
    const email = body.email?.trim().toLowerCase() || "";
    const company = body.company?.trim() || "";
    const phone = body.phone?.trim() || null;
    const message = body.message?.trim() || null;
    if (!name || name.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254 || !company || company.length > 160 || (phone && phone.length > 40) || (message && message.length > 1000)) {
      throw new BadRequestException("Enter your name, work email, company, and an optional phone or short note.");
    }
    await query("INSERT INTO core.demo_requests(name,email,company,phone,message) VALUES($1,$2,$3,$4,$5)", [name,email,company,phone,message]);
    return { received: true, message: "Your demo request is saved. The Velrona One team will follow up." };
  }
}
