import "dotenv/config";
import "reflect-metadata";
import * as express from "express";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuthController, AuthGuard } from "./auth";
import { FinanceController, PublicInvoiceController } from "./finance";
import { InventoryController } from "./inventory";
import { PlatformStatusController } from "./platform-status";
import { DemoRequestsController } from "./demo-requests";
import { ProcurementController } from "./procurement";
import { ReceivablesController } from "./receivables";
import { ImportsController } from "./imports";
import { CoreReportsController } from "./core-reports";
import { WorkspaceAdminController } from "./workspace-admin";
import { ExportsController } from "./exports";
import { ReportsController } from "./reports";
import { ReturnsController } from "./returns";
import { CommercialDocumentsController, PublicQuotationController } from "./orders";
import { PosController } from "./pos";
import { MoneyController } from "./money";
import { BranchesController } from "./branches";
import { query } from "./db";
import { RazorpayWebhookController, SubscriptionController } from "./subscriptions";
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
    return { status: "ok", service: "velrona-one-api", commit: process.env.RENDER_GIT_COMMIT || null };
  }
}

@Module({
  controllers: [
    HealthController,
    AuthController,
    FinanceController,
    PublicInvoiceController,
    InventoryController,
    ProcurementController,
    ReceivablesController,
    ImportsController,
    CoreReportsController,
    WorkspaceAdminController,
    ExportsController,
    ReportsController,
    ReturnsController,
    CommercialDocumentsController,
    PosController,
    MoneyController,
    BranchesController,
    PublicQuotationController,
    WhatsAppController,
    WhatsAppContactController,
    WhatsAppStatusController,
    PlatformOrganizationController,
    PlatformStatusController,
    DemoRequestsController,
    SubscriptionController,
    RazorpayWebhookController,
  ],
  providers: [AuthGuard],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use("/billing/webhooks/razorpay", express.raw({ type: "application/json", limit: "2mb" }));
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ extended: true, limit: "20mb" }));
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
