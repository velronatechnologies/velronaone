import "dotenv/config";
import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuthController, AuthGuard } from "./auth";
import { FinanceController } from "./finance";
import { InventoryController } from "./inventory";
import { PlatformStatusController } from "./platform-status";
import { query } from "./db";
import {
  PlatformOrganizationController,
  WhatsAppContactController,
  WhatsAppController,
  WhatsAppStatusController,
} from "./whatsapp";

@Controller()
class HealthController {
  @Get("health")
  async health() {
    await query("SELECT 1");
    return { status: "ok", service: "velrona-one-api" };
  }
}

@Module({
  controllers: [
    HealthController,
    AuthController,
    FinanceController,
    InventoryController,
    WhatsAppController,
    WhatsAppContactController,
    WhatsAppStatusController,
    PlatformOrganizationController,
    PlatformStatusController,
  ],
  providers: [AuthGuard],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: process.env.APP_ORIGIN || false });
  await app.listen(
    Number(process.env.PORT || 3010),
    process.env.HOST || "127.0.0.1",
  );
}
bootstrap().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
