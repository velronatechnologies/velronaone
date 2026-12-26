import { ForbiddenException } from "@nestjs/common";
import type { Principal } from "./auth";

export type Permission =
  | "billing.view" | "billing.create" | "billing.edit" | "billing.cancel" | "billing.payment" | "billing.outstanding"
  | "inventory.view" | "inventory.product.manage" | "inventory.adjust" | "inventory.cost"
  | "purchase.view" | "purchase.create" | "purchase.edit" | "purchase.cancel" | "purchase.payment" | "purchase.payable"
  | "returns.sales.create" | "returns.purchase.create" | "returns.approve" | "returns.refund.customer" | "returns.refund.supplier"
  | "quotation.create" | "quotation.edit" | "quotation.convert" | "sales_order.view" | "sales_order.create" | "sales_order.edit" | "sales_order.cancel" | "sales_order.invoice" | "sales_order.override_stock" | "sales_order.override_qty" | "sales_order.change_rate"
  | "pos.use" | "pos.hold" | "pos.discount.override" | "pos.credit_sale" | "pos.reprint" | "pos.dayclose.all"
  | "reports.sales" | "reports.profit" | "reports.gst" | "reports.export"
  | "settings.users" | "settings.workspace" | "settings.import" | "settings.backup" | "records.delete"
  | "money.accounts.view" | "money.accounts.manage" | "money.transfer" | "money.verify"
  | "expenses.view" | "expenses.create" | "expenses.edit" | "expenses.delete"
  | "branch.view" | "branch.view_all" | "branch.manage" | "branch.assign_users"
  | "stock_transfer.create" | "stock_transfer.dispatch" | "stock_transfer.receive" | "stock_transfer.cancel_dispatched";

const all: Permission[] = ["billing.view","billing.create","billing.edit","billing.cancel","billing.payment","billing.outstanding","inventory.view","inventory.product.manage","inventory.adjust","inventory.cost","purchase.view","purchase.create","purchase.edit","purchase.cancel","purchase.payment","purchase.payable","returns.sales.create","returns.purchase.create","returns.approve","returns.refund.customer","returns.refund.supplier","quotation.create","quotation.edit","quotation.convert","sales_order.view","sales_order.create","sales_order.edit","sales_order.cancel","sales_order.invoice","sales_order.override_stock","sales_order.override_qty","sales_order.change_rate","pos.use","pos.hold","pos.discount.override","pos.credit_sale","pos.reprint","pos.dayclose.all","reports.sales","reports.profit","reports.gst","reports.export","settings.users","settings.workspace","settings.import","settings.backup","records.delete","money.accounts.view","money.accounts.manage","money.transfer","money.verify","expenses.view","expenses.create","expenses.edit","expenses.delete","branch.view","branch.view_all","branch.manage","branch.assign_users","stock_transfer.create","stock_transfer.dispatch","stock_transfer.receive","stock_transfer.cancel_dispatched"];
const base: Record<string, Permission[]> = {
  owner: all,
  admin: all,
  manager: ["billing.view","billing.create","billing.edit","billing.payment","billing.outstanding","inventory.view","inventory.product.manage","inventory.adjust","purchase.view","purchase.create","purchase.edit","purchase.payment","purchase.payable","returns.sales.create","returns.purchase.create","returns.approve","returns.refund.customer","returns.refund.supplier","quotation.create","quotation.edit","quotation.convert","sales_order.view","sales_order.create","sales_order.edit","sales_order.cancel","sales_order.invoice","sales_order.override_stock","sales_order.override_qty","sales_order.change_rate","pos.use","pos.hold","pos.discount.override","pos.credit_sale","pos.reprint","pos.dayclose.all","reports.sales","reports.gst","reports.export","money.accounts.view","money.transfer","money.verify","expenses.view","expenses.create","expenses.edit","branch.view","branch.view_all","stock_transfer.create","stock_transfer.dispatch","stock_transfer.receive","stock_transfer.cancel_dispatched"],
  cashier: ["billing.view","billing.create","billing.payment","billing.outstanding","inventory.view","returns.sales.create","returns.purchase.create","quotation.create","sales_order.view","sales_order.invoice","pos.use","pos.hold","pos.reprint","branch.view"],
  inventory_staff: ["inventory.view","inventory.product.manage","inventory.adjust","branch.view","stock_transfer.create","stock_transfer.dispatch","stock_transfer.receive"],
  accountant: ["billing.view","billing.outstanding","inventory.view","inventory.cost","purchase.view","purchase.payable","sales_order.view","reports.sales","reports.profit","reports.gst","reports.export","money.accounts.view","expenses.view","branch.view"],
  viewer: ["billing.view","billing.outstanding","inventory.view","purchase.view","purchase.payable","sales_order.view","reports.sales","branch.view"],
};

export function roleHas(role: string, permission: Permission, principal?: Principal): boolean {
  if (principal?.platformAdmin || role === "owner" || role === "admin") return true;
  if (permission === "inventory.cost" || permission === "reports.profit") return Boolean(principal?.canViewCost);
  if (permission === "billing.cancel" || permission === "purchase.cancel" || permission === "records.delete") return Boolean(principal?.canDeleteInvoices) && (permission !== "records.delete");
  return (base[role] || []).includes(permission);
}

export function permissionFor(method: string, rawPath: string): Permission | null {
  const path = rawPath.split("?")[0].replace(/\/$/, "") || "/";
  if (path === "/auth/me" || path === "/auth/workspaces" || path === "/auth/switch-workspace") return null;
  if (path === "/auth/organization") return method === "GET" ? null : "settings.workspace";
  if (path === "/auth/module") return "settings.workspace";
  if (path.startsWith("/workspace/members") || path.startsWith("/workspace/invites")) return "settings.users";
  if (path === "/workspace/audit") return "settings.users";
  if (path.startsWith("/imports/")) return "settings.import";
  if (path.startsWith("/exports/")) return "reports.export";
  if (path === "/quotations") return method === "GET" ? "billing.view" : "quotation.create";
  if (/^\/quotations\/[^/]+\/convert$/.test(path)) return "quotation.convert";
  if (/^\/quotations\/[^/]+\/revise$/.test(path)) return "quotation.edit";
  if (/^\/quotations\/[^/]+\/share-link$/.test(path)) return "quotation.create";
  if (/^\/quotations\/[^/]+\/(send|accept|reject)$/.test(path)) return "quotation.edit";
  if (/^\/quotations\/[^/]+$/.test(path)) return method === "GET" ? "billing.view" : "quotation.edit";
  if (path === "/sales-orders") return method === "GET" ? "sales_order.view" : "sales_order.create";
  if (/^\/sales-orders\/[^/]+\/invoices$/.test(path)) return "sales_order.invoice";
  if (/^\/sales-orders\/[^/]+\/advance$/.test(path)) return "billing.payment";
  if (/^\/sales-orders\/[^/]+\/cancel$/.test(path)) return "sales_order.cancel";
  if (/^\/sales-orders\/[^/]+\/(hold|confirm)$/.test(path)) return "sales_order.edit";
  if (/^\/sales-orders\/[^/]+$/.test(path)) return method === "GET" ? "sales_order.view" : "sales_order.edit";
  if (path === "/commercial/summary" || path === "/commercial/pending-orders") return "sales_order.view";
  if (path === "/pos/products" || path === "/pos/settings") return method === "PATCH" ? "settings.workspace" : "pos.use";
  if (path === "/pos/bills/hold" || /^\/pos\/bills\/[^/]+\/resume$/.test(path)) return "pos.hold";
  if (path === "/pos/bills/held") return "pos.hold";
  if (path === "/pos/complete") return "pos.use";
  if (/^\/pos\/bills\/[^/]+\/reprint$/.test(path)) return "pos.reprint";
  if (/^\/pos\/bills\/[^/]+$/.test(path)) return method === "GET" ? "pos.reprint" : "pos.hold";
  if (path === "/pos/bills/recent") return "pos.use";
  if (path === "/pos/day-close") return "pos.use";
  if (path === "/branches") return method === "GET" ? "branch.view" : "branch.manage";
  if (path === "/branches/access") return "branch.assign_users";
  if (path === "/branches/reports") return "branch.view_all";
  if (path === "/branches/transfers") return method === "GET" ? "branch.view" : "stock_transfer.create";
  if (/^\/branches\/transfers\/[^/]+\/dispatch$/.test(path)) return "stock_transfer.dispatch";
  if (/^\/branches\/transfers\/[^/]+\/receive$/.test(path)) return "stock_transfer.receive";
  if (/^\/branches\/transfers\/[^/]+\/cancel$/.test(path)) return "stock_transfer.cancel_dispatched";
  if (/^\/branches\/transfers\/[^/]+$/.test(path)) return method === "GET" ? "branch.view" : "stock_transfer.create";
  if (/^\/branches\/[^/]+$/.test(path)) return method === "GET" ? "branch.view" : "branch.manage";
  if (path === "/money/accounts") return method === "GET" ? "money.accounts.view" : "money.accounts.manage";
  if (/^\/money\/accounts\/[^/]+\/statement$/.test(path) || path === "/money/day-book" || path === "/money/summary") return "money.accounts.view";
  if (path === "/money/categories") return method === "GET" ? "expenses.view" : "money.accounts.manage";
  if (path === "/money/transfers") return "money.transfer";
  if (path === "/money/capital") return "money.accounts.manage";
  if (path === "/money/cash-verifications") return "money.verify";
  if (path === "/money/pnl") return "reports.profit";
  if (path === "/money/expense-report") return "reports.sales";
  if (path === "/money/gst-expenses") return "reports.gst";
  if (path === "/money/recurring") return method === "GET" ? "expenses.view" : "expenses.create";
  if (/^\/money\/recurring\/[^/]+\/generate$/.test(path)) return "expenses.create";
  if (/^\/money\/recurring\/[^/]+$/.test(path)) return "money.accounts.manage";
  if (path === "/expenses") return method === "GET" ? "expenses.view" : "expenses.create";
  if (/^\/expenses\/[^/]+$/.test(path)) return method === "DELETE" ? "expenses.delete" : "expenses.edit";
  if (path === "/returns/sales") return method === "GET" ? "billing.view" : "returns.sales.create";
  if (path === "/returns/purchases") return method === "GET" ? "purchase.view" : "returns.purchase.create";
  if (path === "/returns/report") return "reports.sales";
  if (path === "/returns/settings") return method === "PATCH" ? "settings.workspace" : "billing.view";
  if (/^\/returns\/sales\/[^/]+\/refund$/.test(path)) return "returns.refund.customer";
  if (/^\/returns\/purchases\/[^/]+\/refund$/.test(path)) return "returns.refund.supplier";
  if (/^\/returns\/(sales|purchases)\/[^/]+\/(approve|cancel)$/.test(path)) return "returns.approve";
  if (/^\/returns\/(sales|purchases)\/[^/]+$/.test(path)) return method === "GET" ? (path.includes("/sales/") ? "billing.view" : "purchase.view") : "returns.approve";
  if (path === "/reports/owner-dashboard" || path === "/reports/sales-register") return "reports.sales";
  if (path === "/reports/purchase-register") return "purchase.view";
  if (path === "/reports/stock") return "inventory.view";
  if (path === "/reports/profit") return "reports.profit";
  if (path === "/reports/gst-summary") return "reports.gst";
  if (path === "/reports/money") return "billing.outstanding";
  if (path === "/finance/reports/core") return "reports.sales";
  if (path === "/finance/reports/gst" || path === "/purchase-reports") return "reports.gst";
  if (path === "/finance/reports/outstanding" || path === "/finance/reports/customer-outstanding" || path === "/finance/payment-reminders" || path === "/customers" || /^\/customers\/[^/]+\/ledger$/.test(path) || /^\/customers\/[^/]+\/invoices\/[^/]+\/reminder-link$/.test(path)) return "billing.outstanding";
  if (path === "/finance/reports/collections") return "reports.sales";
  if (path === "/finance/dashboard/summary") return "billing.outstanding";
  if (path === "/finance/customer-receipts") return method === "POST" ? "billing.payment" : "billing.outstanding";
  if (/^\/finance\/customer-receipts\/[^/]+$/.test(path)) return method === "DELETE" ? "records.delete" : "billing.edit";
  if (path === "/finance/credit-control") return method === "PATCH" ? "settings.workspace" : "billing.outstanding";
  if (path.startsWith("/finance/invoices")) {
    if (/\/cancel$/.test(path)) return "billing.cancel";
    if (/\/payments$/.test(path)) return "billing.payment";
    if (/\/issue$/.test(path)) return "billing.create";
    if (/\/credit-notes$/.test(path)) return "billing.edit";
    if (/\/share-link$/.test(path)) return "billing.view";
    return method === "GET" ? "billing.view" : method === "POST" ? "billing.create" : "billing.edit";
  }
  if (path === "/finance/credit-notes") return "billing.view";
  if (path.startsWith("/finance/recurring")) return method === "GET" ? "billing.view" : method === "POST" && /run-due$/.test(path) ? "billing.create" : method === "POST" ? "billing.create" : "billing.edit";
  if (path === "/finance/accounts") return method === "GET" ? "reports.sales" : "settings.workspace";
  if (path === "/parties") return method === "GET" ? "billing.view" : method === "POST" ? "billing.create" : "billing.edit";
  if (/^\/parties\/[^/]+\/whatsapp-consent$/.test(path)) return "billing.edit";
  if (path.startsWith("/inventory/")) {
    if (/\/movements$/.test(path)) return method === "GET" ? "inventory.view" : "inventory.adjust";
    if (path === "/inventory/settings") return method === "GET" ? "inventory.view" : "settings.workspace";
    if (path.startsWith("/inventory/sample-data")) return "inventory.product.manage";
    if (path === "/inventory/products") return method === "GET" ? "inventory.view" : "inventory.product.manage";
    if (/^\/inventory\/products\/[^/]+$/.test(path)) return method === "GET" ? "inventory.view" : "inventory.product.manage";
    return "inventory.view";
  }
  if (path === "/supplier-payables" || path === "/purchase-summary" || /^\/suppliers\/[^/]+\/ledger$/.test(path)) return "purchase.payable";
  if (path === "/supplier-payments") return method === "POST" ? "purchase.payment" : "purchase.payable";
  if (path === "/suppliers") return method === "GET" ? "purchase.view" : "purchase.create";
  if (/^\/suppliers\/[^/]+$/.test(path)) return method === "GET" ? "purchase.view" : "purchase.edit";
  if (path === "/purchases") return method === "GET" ? "purchase.view" : "purchase.create";
  if (path.startsWith("/purchases/")) {
    if (/\/cancel$/.test(path)) return "purchase.cancel";
    if (/\/(confirm)$/.test(path)) return "purchase.create";
    return method === "GET" ? "purchase.view" : "purchase.edit";
  }
  if (path.startsWith("/finance/whatsapp") || path.startsWith("/whatsapp/")) return "settings.workspace";
  return null;
}

export function enforcePermission(role: string, permission: Permission, principal: Principal) {
  if (!roleHas(role, permission, principal)) throw new ForbiddenException("You don't have permission to perform this action.");
}
