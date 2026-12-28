import "dotenv/config";
import "reflect-metadata";
import * as express from "express";
import { ArgumentsHost, Catch, Controller, ExceptionFilter, Get, HttpException, Logger, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import * as Sentry from "@sentry/node";
import { Request, Response } from "express";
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

const sentryDsn = process.env.SENTRY_DSN?.trim();
if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    environment: process.env.NODE_ENV || "production",
    beforeSend(event) {
      // Keep stack frames for debugging while excluding request/customer data.
      event.user = undefined;
      event.request = undefined;
      event.breadcrumbs = [];
      event.extra = undefined;
      event.contexts = {};
      event.transaction = "API exception";
      for (const exception of event.exception?.values || []) exception.value = "Unhandled API error";
      return event;
    },
  });
}

@Catch()
class SafeExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("ApiException");

  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const isHttpException = exception instanceof HttpException;
    const status = isHttpException
      ? exception.getStatus()
      : (() => {
          const candidate = (exception as { status?: unknown; statusCode?: unknown })?.statusCode ?? (exception as { status?: unknown })?.status;
          return typeof candidate === "number" && candidate >= 400 && candidate < 600 ? candidate : 500;
        })();

    if (status >= 500) {
      const errorName = exception instanceof Error ? exception.name : "UnknownError";
      this.logger.error(JSON.stringify({ event: "api_unhandled_error", errorName }));
      if (sentryDsn) Sentry.captureException(exception);
      if (isHttpException) {
        response.status(status).json(exception.getResponse());
        return;
      }
      response.status(500).json({ statusCode: 500, message: "Internal server error" });
      return;
    }
    if (isHttpException) {
      response.status(status).json(exception.getResponse());
      return;
    }
    response.status(status).json({ statusCode: status, message: "Invalid request." });
  }
}

const billingRateWindows = new Map<string, { count: number; resetAt: number }>();
let billingRateTouches = 0;
function applyBillingRateLimit(req: Request, res: Response, next: express.NextFunction) {
  const path = req.path.replace(/\/$/, "");
  if (req.method !== "POST" || !["/billing/checkout", "/billing/verify"].includes(path)) return next();
  const now = Date.now();
  const key = `${req.ip || "unknown"}:${path}`;
  const current = billingRateWindows.get(key);
  if (!current || current.resetAt <= now) billingRateWindows.set(key, { count: 1, resetAt: now + 60_000 });
  else if (++current.count > 30) {
    res.status(429).json({ statusCode: 429, message: "Too many attempts. Please wait and try again." });
    return;
  }
  if (++billingRateTouches % 256 === 0) {
    for (const [candidate, entry] of billingRateWindows) if (entry.resetAt <= now) billingRateWindows.delete(candidate);
  }
  next();
}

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
  app.use((_req: Request, res: Response, next: express.NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  app.use(applyBillingRateLimit);
  app.use("/billing/webhooks/razorpay", express.raw({ type: "application/json", limit: "2mb" }));
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "64kb", parameterLimit: 1000 }));
  app.enableCors({ origin: process.env.APP_ORIGIN || false });
  app.useGlobalFilters(new SafeExceptionFilter());
  await app.listen(
    Number(process.env.PORT || 3010),
    process.env.HOST || "127.0.0.1",
  );
}
bootstrap().catch((error) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(JSON.stringify({ event: "api_startup_failed", errorName }));
  process.exitCode = 1;
});
