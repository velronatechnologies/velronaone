import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard, AuthedRequest } from "./auth";
import { query } from "./db";

type ModuleKey = "billing" | "inventory";
type ModuleStatus = {
  module_key: ModuleKey;
  status: "operational" | "down";
  message: string | null;
  updated_at: Date;
};

@Controller("platform/status")
export class PlatformStatusController {
  @Get()
  async list() {
    return (
      await query<ModuleStatus>(
        `SELECT module_key,status,message,updated_at
         FROM core.platform_module_status ORDER BY module_key`,
      )
    ).rows;
  }

  @Post(":module")
  @UseGuards(AuthGuard)
  async update(
    @Req() req: AuthedRequest,
    @Param("module") module: string,
    @Body() body: { status?: string; message?: string },
  ) {
    if (!req.principal.platformAdmin)
      throw new ForbiddenException("Velrona platform admin access is required.");
    if (module !== "billing" && module !== "inventory")
      throw new BadRequestException("Choose a valid Velrona One platform.");
    if (body.status !== "operational" && body.status !== "down")
      throw new BadRequestException("Status must be operational or down.");
    const message = body.status === "down" ? body.message?.trim() || null : null;
    if (message && message.length > 240)
      throw new BadRequestException("Downtime message must be 240 characters or fewer.");
    const result = await query<ModuleStatus>(
      `INSERT INTO core.platform_module_status(module_key,status,message,updated_at,updated_by)
       VALUES($1,$2,$3,now(),$4)
       ON CONFLICT(module_key) DO UPDATE SET
         status=EXCLUDED.status,message=EXCLUDED.message,
         updated_at=now(),updated_by=EXCLUDED.updated_by
       RETURNING module_key,status,message,updated_at`,
      [module as ModuleKey, body.status, message, req.principal.userId],
    );
    return result.rows[0];
  }
}
