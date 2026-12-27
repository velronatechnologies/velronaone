"use client";

import { FormEvent, MouseEvent, useCallback, useEffect, useState } from "react";
import PosView from "./pos";
import MoneyView from "./money";
import BranchesView from "./branches";
import PwaInstallHint from "./pwa-install-hint";
import { Button, Select, SidebarItem } from "./ui";

declare global {
  interface Window {
    FB?: {
      init: (options: {
        appId: string;
        cookie: boolean;
        xfbml: boolean;
        version: string;
      }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        options: Record<string, unknown>,
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

type Party = {
  id: string;
  name: string;
  kind: "customer" | "vendor";
  email: string | null;
  phone_e164?: string | null;
  whatsapp_opt_in_at?: string | null;
  gstin?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country_code?: string;
  opening_balance_minor?: string;
  contact_person?: string | null;
  notes?: string | null;
};
type Account = { id: string; code: string; name: string; type: string };
type InventoryProduct = {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string | null;
  hsn_code: string | null;
  gst_rate_bps: number;
  unit: string;
  sale_price_minor: string;
  cost_price_minor: string;
  reorder_level: number;
  opening_stock: number;
  is_active: boolean;
  is_sample: boolean;
  stock_on_hand: number;
  reserved_quantity?: number;
  available_stock?: number;
};
type InventoryMovement = {
  id: string;
  product_id: string;
  product_name: string;
  sku: string;
  movement_type: string;
  quantity_delta: number;
  stock_before: number;
  stock_after: number;
  reason: string;
  reference_type: string | null;
  reference_id: string | null;
  created_by: string | null;
  created_by_email: string | null;
  invoice_id: string | null;
  created_at: string;
};
type InventorySettings = {
  allow_negative_stock: boolean;
  sample_data_loaded_at: string | null;
};
type OrganizationProfile = {
  id?: string;
  name: string;
  trade_name: string | null;
  gstin: string | null;
  pan: string | null;
  billing_email: string | null;
  phone_e164: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country_code: string;
  setup_completed_at?: string | null;
  selected_module?: "billing" | "inventory" | null;
};
type OnboardingStep = "checking" | "business" | "tools" | "app";
type Invoice = {
  id: string;
  customer_id?: string;
  number: string;
  customer: string;
  status: "draft" | "issued" | "paid" | "credited" | "void";
  currency: string;
  total_minor: string;
  paid_minor: string;
  due_at: string;
  created_at: string;
  issued_at: string | null;
  billing_period?: string | null;
  sac_code?: string | null;
  reverse_charge?: boolean;
  discount_minor?: string;
  taxable_minor?: string;
  cgst_rate_bps?: number;
  cgst_minor?: string;
  sgst_rate_bps?: number;
  sgst_minor?: string;
  igst_rate_bps?: number;
  igst_minor?: string;
  supply_type?: "intra_state" | "inter_state";
  place_of_supply_state?: string | null;
  round_off_minor?: number;
  total_words?: string | null;
  credited_minor?: string;
};
type Detail = Invoice & {
  customer_name: string;
  customer_email: string | null;
  customer_phone_e164: string | null;
  customer_whatsapp_opt_in_at: string | null;
  customer_gstin: string | null;
  customer_address_line1: string | null;
  customer_address_line2: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_postal_code: string | null;
  customer_country_code: string | null;
  lines: {
    description: string;
    quantity: number;
    unit_price_minor: string;
    product_id: string | null;
    hsn_code?: string | null;
    gst_rate_bps?: number;
    taxable_minor?: string;
    cgst_minor?: string;
    sgst_minor?: string;
    igst_minor?: string;
    line_total_minor?: string;
  }[];
  payments: {
    id: string;
    amount_minor: string;
    reference: string;
    payment_mode: string;
  }[];
  credits: CreditNote[];
  whatsappMessages: WhatsAppHistory[];
};
type CreditNote = {
  id: string;
  number: string;
  reason: string;
  total_minor: string;
  issued_at: string;
  invoice_number?: string;
  customer?: string;
  currency?: string;
};
type SalesReturnNote={id:string;number:string;reason:string;return_reason?:string;status:string;total_minor:string;refunded_minor:string;issued_at:string;invoice_number?:string|null;customer:string;currency?:string;invoice_id?:string|null};
type PurchaseReturnNote={id:string;number:string;reason:string;status:string;total_minor:string;refunded_minor:string;created_at:string;purchase_number?:string;supplier:string;supplier_invoice_number?:string|null};
type ReturnSettings={requireApproval:boolean};
type RecurringInvoice = {
  id: string;
  name: string;
  customer: string;
  frequency: "monthly" | "yearly";
  next_invoice_date: string;
  due_days: number;
  invoice_number_prefix: string;
  next_number: number;
  currency: string;
  active: boolean;
};
type GstReportRow = {
  document_type?: string;
  number: string;
  customer: string;
  customer_gstin: string | null;
  invoice_date: string;
  currency: string;
  taxable_minor: string;
  cgst_minor: string;
  sgst_minor: string;
  igst_minor: string;
  total_minor: string;
  status: string;
  reverse_charge: boolean;
  sac_code: string | null;
};
type WhatsAppHistory = {
  id: string;
  message_type: "invoice" | "reminder" | "receipt";
  status: "sent" | "failed";
  error_code: string | null;
  created_at: string;
};
type WhatsAppConnection = {
  ready: boolean;
  missing: string[];
  connected: boolean;
  display_name: string | null;
  display_phone_number: string | null;
  display_name_verified: boolean;
  connected_at: string | null;
  revocation_pending: boolean;
  revocation_error: string | null;
  embedded_signup_ready: boolean;
  signup_missing: string[];
};
type PlatformOrganization = {
  id: string;
  name: string;
  trade_name: string | null;
  license_status: "trial" | "active" | "suspended";
  expires_at: string;
  display_phone_number: string | null;
  whatsapp_state: "active" | "revocation_pending" | "revocation_failed" | null;
  revocation_error: string | null;
};
type PlatformModuleStatus = {
  module_key: "billing" | "inventory";
  status: "operational" | "down";
  message: string | null;
  updated_at: string;
};
type Supplier = Party & { contact_person?:string|null; notes?:string|null; pending_minor?:string };
type Purchase = { id:string; supplier_id:string; number:string; supplier_invoice_number:string|null; status:string; currency:string; purchase_date:string; due_date:string; total_minor:string; supplier_name:string; line_count:number; payment_status:string; paid_minor:string };
type PurchaseLine = { product_id:string; description:string; hsn_code:string|null; quantity:number; unit_price_minor:string; discount_minor:string; gst_rate_bps:number; taxable_minor:string; line_total_minor:string };
type PurchaseDetail = Purchase & { supplier_id:string; supplier_gstin:string|null; supplier_state:string|null; discount_minor:string; taxable_minor:string; cgst_minor:string; sgst_minor:string; igst_minor:string; round_off_minor:number; lines:PurchaseLine[] };
type SupplierPayment = { id:string; supplier_id:string; supplier_name:string; amount_minor:string; payment_mode:string; reference:string; paid_at:string; notes?:string|null; allocated_minor?:string };
type SupplierLedger = { supplier:Supplier; opening_balance_minor:string; purchases_minor:number; payments_minor:number; pending_minor:number; entries:{id:string;date:string;amount_minor:string;type:string;status?:string;number?:string;reference?:string;payment_mode?:string;purchase_id?:string|null;notes?:string|null}[] };
type PurchaseSummary = { total_payable_minor:string; purchases_this_month_minor:string; due_this_week_minor:string };
type PurchaseReports = { from:string; to:string; bySupplier:{supplier_id:string;supplier:string;purchase_count:number;total_minor:string}[]; byProduct:{product_id:string;sku:string;name:string;quantity:number;total_minor:string}[]; gstInput:{cgst_minor:string;sgst_minor:string;igst_minor:string;taxable_minor:string} };
type SupplierPayable = {id:string;name:string;opening_balance_minor:string;pending_minor:string;days_0_30_minor:string;days_31_60_minor:string;days_61_90_minor:string;days_90_plus_minor:string;due_this_week_minor:string};
type CustomerLedger = { customer:Party & {credit_days:number;credit_limit_minor:string;phone_e164?:string|null}; opening_balance_minor:string; invoiced_minor:number; paid_minor:number; pending_minor:number; advance_minor:number; invoices:{id:string;number:string;status:string;currency:string;issued_at:string|null;due_at:string;total_minor:string;paid_minor:string;credited_minor:string;pending_minor:string}[]; receipts:{id:string;receipt_number:string;amount_minor:string;allocated_minor:string;advance_minor:string;payment_mode:string;reference:string;received_at:string;notes?:string|null;allocations:{invoice_id:string;invoice_number:string;amount_minor:string}[]}[]; entries:{id:string;date:string;type:string;description:string;debit_minor:string;credit_minor:string;running_balance_minor:number}[] };
type OutstandingRow = { id:string; number:string; currency:string; invoice_date:string; due_at:string; total_minor:string; received_minor:string; pending_minor:string; customer_id:string;customer:string; ageing_bucket:string; days_overdue:number };
type CustomerBalanceRow={id:string;name:string;currency:string;opening_balance_minor:string;billed_minor:string;received_minor:string;pending_minor:string;max_days_overdue:number};
type DashboardSummary = { receivable:{currency:string;amount:string}[]; payable:{currency:string;amount:string}[]; todays_collection:{currency:string;amount:string}[];overdue_amount:string;due_today:string;collected_month:string;top_customers:CustomerBalanceRow[];recent_payments:{id:string;receipt_number:string;amount_minor:string;payment_mode:string;received_at:string;customer_id:string;customer_name:string}[] };
type WorkspaceMember = { user_id:string;email:string;phone_e164?:string|null;role:string;can_view_cost:boolean;can_delete_invoices:boolean;is_active:boolean };
type WorkspaceInvite = {id:string;email:string|null;phone_e164:string|null;role:string;expires_at:string;accepted_at:string|null;created_at:string};
type WorkspaceChoice = {id:string;name:string;trade_name:string|null;role:string};
type CoreReport = {profit?:{currency:string;sales_minor:string;cost_minor:string;profit_minor:string}[];sales:{date:string;currency:string;sales_minor:string;invoice_count:number}[];stock:{sku:string;name:string;unit:string;stock_on_hand:number;reorder_level:number;stock_value_minor?:string;low_stock:boolean}[];receivables:{customer:string;currency:string;pending_minor:string}[];payables:{supplier:string;currency:string;pending_minor:string}[]};
type ReportBundle = Record<string, any>;
type ImportField = { key:string; label:string; required?:boolean; aliases:string[]; instruction:string };
type ImportHistory = {id:string;import_type:string;file_name:string;duplicate_mode:string;total_rows:number;success_count:number;skipped_count:number;error_count:number;created_at:string;imported_by:string|null};
type MoneySummary = {cash_minor:string;bank_minor:string;upi_minor:string;expenses_month_minor:string;net_cash_flow_month_minor:string};
type BranchOption = {id:string;name:string;code:string;branch_type:string;is_default:boolean;is_active:boolean;can_operate:boolean};
type ImportValidationRow = {row:number;status:"insert"|"update"|"skip"|"error";message:string};
const importFields:Record<string,ImportField[]> = {
  products:[
    {key:"sku",label:"SKU",required:true,aliases:["sku","product code","item code"],instruction:"Unique product code; letters, numbers, dot, dash, slash and underscore."},
    {key:"barcode",label:"Barcode",aliases:["barcode","ean","upc","barcode number"],instruction:"Optional EAN / UPC / Code128 text. A unique workspace code is generated when blank."},
    {key:"name",label:"Product name",required:true,aliases:["name","product name","item name"],instruction:"Product or service name."},
    {key:"category",label:"Category",aliases:["category"],instruction:"Optional grouping label."},
    {key:"unit",label:"Unit",aliases:["unit","uom"],instruction:"Defaults to pcs when blank."},
    {key:"sellingPrice",label:"Selling price",aliases:["selling price","sale price","sellingprice"],instruction:"Rupees, up to two decimal places."},
    {key:"costPrice",label:"Cost price",aliases:["cost price","purchase price","costprice"],instruction:"Rupees, up to two decimals; cost permission required."},
    {key:"hsnCode",label:"HSN code",aliases:["hsn code","hsncode","hsn"],instruction:"Optional HSN/SAC code."},
    {key:"gstPercent",label:"GST %",aliases:["gst %","gst percentage","gst rate percent","gstpercent"],instruction:"Percentage from 0 to 100, for example 18."},
    {key:"reorderPoint",label:"Reorder point",aliases:["reorder point","reorder level","reorderpoint"],instruction:"Non-negative whole number."},
    {key:"openingStock",label:"Opening stock",aliases:["opening stock","openingstock"],instruction:"Non-negative whole number; creates a stock ledger movement."},
  ],
  customers:[
    {key:"name",label:"Customer name",required:true,aliases:["name","customer name"],instruction:"Customer or business name."},
    {key:"phone",label:"Phone",aliases:["phone","phone number","phone e164"],instruction:"Include country code, for example +919876543210."},
    {key:"email",label:"Email",aliases:["email","email address"],instruction:"Valid email address."},
    {key:"gstin",label:"GSTIN",aliases:["gstin","gst number"],instruction:"Optional 15-character GSTIN."},
    {key:"address",label:"Address",aliases:["address","address line 1"],instruction:"Registered / billing address."},
    {key:"city",label:"City",aliases:["city"],instruction:"City or town."},
    {key:"state",label:"State",aliases:["state","state/region"],instruction:"State or region."},
    {key:"postalCode",label:"Postal code",aliases:["postal code","pincode"],instruction:"Postal / PIN code."},
    {key:"openingBalance",label:"Opening balance",aliases:["opening balance","openingbalance"],instruction:"Rupees; added to customer ledger opening balance."},
    {key:"creditDays",label:"Credit days",aliases:["credit days","creditdays"],instruction:"Whole number from 0 to 365."},
    {key:"creditLimit",label:"Credit limit",aliases:["credit limit","creditlimit"],instruction:"Rupees; non-negative."},
  ],
  suppliers:[
    {key:"name",label:"Supplier name",required:true,aliases:["name","supplier name"],instruction:"Supplier or business name."},
    {key:"phone",label:"Phone",aliases:["phone","phone number","phone e164"],instruction:"Include country code, for example +919876543210."},
    {key:"email",label:"Email",aliases:["email","email address"],instruction:"Valid email address."},
    {key:"gstin",label:"GSTIN",aliases:["gstin","gst number"],instruction:"Optional 15-character GSTIN."},
    {key:"address",label:"Address",aliases:["address","address line 1"],instruction:"Registered / billing address."},
    {key:"city",label:"City",aliases:["city"],instruction:"City or town."},
    {key:"state",label:"State",aliases:["state","state/region"],instruction:"State or region."},
    {key:"postalCode",label:"Postal code",aliases:["postal code","pincode"],instruction:"Postal / PIN code."},
    {key:"openingBalance",label:"Opening balance",aliases:["opening balance","openingbalance"],instruction:"Rupees; added to supplier payable opening balance."},
  ],
};
const headerKey=(value:string)=>value.trim().toLowerCase().replace(/[\s_-]/g,"");
type Tab =
  | "overview"
  | "invoices"
  | "customers"
  | "inventory"
  | "purchases"
  | "suppliers"
  | "receivables"
  | "imports"
  | "team"
  | "core-reports"
  | "accounts"
  | "recurring"
  | "credit-notes"
  | "returns"
  | "commercial-docs"
  | "pos"
  | "reminders"
  | "reports"
  | "money"
  | "branches"
  | "whatsapp"
  | "platform";
const moduleTabs: { key: Tab; label: string }[] = [
  { key: "overview", label: "Dashboard" },
  { key: "invoices", label: "Invoices" },
  { key: "customers", label: "Customers" },
  { key: "inventory", label: "Inventory" },
  { key: "purchases", label: "Purchases" },
  { key: "suppliers", label: "Suppliers" },
  { key: "receivables", label: "Customer balances" },
  { key: "imports", label: "Import / export" },
  { key: "team", label: "Users & permissions" },
  { key: "core-reports", label: "Owner dashboard & reports" },
  { key: "accounts", label: "Chart of accounts" },
  { key: "recurring", label: "Recurring invoices" },
  { key: "credit-notes", label: "Credit notes" },
  { key: "returns", label: "Sales & purchase returns" },
  { key: "commercial-docs", label: "Quotations & orders" },
  { key: "pos", label: "Barcode & POS" },
  { key: "reminders", label: "Payment reminders" },
  { key: "reports", label: "GST reports" },
  { key: "money", label: "Expenses & day book" },
  { key: "branches", label: "Branches & transfers" },
  { key: "whatsapp", label: "WhatsApp setup" },
];
const navGroups: { label: string; items: Tab[] }[] = [
  { label: "OVERVIEW", items: ["overview"] },
  {
    label: "SALES",
    items: ["invoices", "customers", "recurring", "credit-notes", "returns", "commercial-docs", "pos", "reminders"],
  },
  { label: "INVENTORY", items: ["inventory"] },
  { label: "PURCHASING", items: ["purchases", "suppliers"] },
  { label: "FINANCE", items: ["receivables", "accounts", "reports", "core-reports", "money"] },
  { label: "OPERATIONS", items: ["branches"] },
  { label: "WORKSPACE", items: ["imports", "team"] },
  { label: "INTEGRATIONS", items: ["whatsapp"] },
];

function money(minor: string | number, currency = "USD") {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
  }).format(Number(minor) / 100);
}
function percentFromBps(bps: string | number) {
  return `${(Number(bps) / 100)
    .toFixed(2)
    .replace(/\.00$/, "")
    .replace(/(\.\d)0$/, "$1")}%`;
}
function billingPeriodLabel(value?: string | null) {
  if (!value) return "—";
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}
function paymentModeLabel(value: string) {
  const labels: Record<string, string> = {
    cash: "Cash",
    upi: "UPI",
    bank_transfer: "Bank transfer",
    card: "Card",
    other: "Other",
  };
  return labels[value] || value;
}
function totalsByCurrency(
  invoices: Invoice[],
  amount: (invoice: Invoice) => number,
) {
  const totals = new Map<string, number>();
  for (const invoice of invoices)
    totals.set(
      invoice.currency,
      (totals.get(invoice.currency) || 0) + amount(invoice),
    );
  return (
    [...totals]
      .map(([currency, minor]) => money(minor, currency))
      .join(" · ") || money(0)
  );
}
function field(form: FormData, name: string) {
  return String(form.get(name) || "").trim();
}
function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function invoiceDueLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}
function dateAfterDays(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function ProductLanding({
  onCreateWorkspace,
  onSignIn,
}: {
  onCreateWorkspace: () => void;
  onSignIn: () => void;
}) {
  const supportNumber = (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP_NUMBER || "").replace(/\D/g, "");
  const demoText = "Hello Velrona One, I would like to book a product demo.";
  const demoHref = supportNumber ? `https://wa.me/${supportNumber}?text=${encodeURIComponent(demoText)}` : "";
  const [demoOpen, setDemoOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoMessage, setDemoMessage] = useState("");
  function displayPilotPrice(value: string) {
    const price = value.trim();
    const amount = price.replace(/^₹\s*/, "").replace(/\s*\/\s*month$/i, "");
    if (!/^\d[\d,]*(?:\.\d+)?$/.test(amount)) return price;
    const numeric = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(numeric)) return price;
    return `₹${numeric.toLocaleString("en-IN", { maximumFractionDigits: 2 })}/month`;
  }
  useEffect(() => {
    if (demoOpen) document.getElementById("pilot-demo-title")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [demoOpen]);
  function openDemo() { setMobileMenuOpen(false); setDemoMessage(""); setDemoOpen(true); }
  function closeFeatures(event: MouseEvent<HTMLAnchorElement>) {
    event.currentTarget.closest("details")?.removeAttribute("open");
  }
  async function submitDemoRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setDemoBusy(true); setDemoMessage("");
    try {
      const response = await fetch("/api/public/demo-requests", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({name:String(data.get("name")||""),email:String(data.get("email")||""),company:String(data.get("company")||""),phone:String(data.get("phone")||"")||undefined,message:String(data.get("message")||"")||undefined}),cache:"no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not save your demo request.");
      setDemoMessage(result.message || "Your demo request is saved."); form.reset();
    } catch (error) { setDemoMessage(error instanceof Error ? error.message : "Could not save your demo request."); }
    finally { setDemoBusy(false); }
  }
  return (
    <main className="product-landing">
      <header className="product-header">
        <a className="product-brand" href="#top" aria-label="Velrona One home">
          <img className="product-logo-image" src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </a>
        <nav className="product-nav" aria-label="Product navigation">
          <details className="product-features-menu">
            <summary>Features <span aria-hidden="true">⌄</span></summary>
            <div className="product-features-dropdown">
              <a href="#features" onClick={closeFeatures}>All features</a>
              <a href="#billing" onClick={closeFeatures}>Billing &amp; GST</a>
              <a href="#pos" onClick={closeFeatures}>Barcode POS</a>
              <a href="#inventory" onClick={closeFeatures}>Inventory &amp; stock</a>
              <a href="#purchasing" onClick={closeFeatures}>Purchases &amp; suppliers</a>
              <a href="#collections" onClick={closeFeatures}>Collections</a>
              <a href="#workflow" onClick={closeFeatures}>How it works</a>
            </div>
          </details>
          <a href="#pricing">Pricing</a>
        </nav>
        <div className="product-header-actions">
          <button className="product-signin" type="button" onClick={openDemo}>Book a demo</button>
          <button className="product-signin" onClick={onSignIn}>
            Sign in
          </button>
          <button className="product-button product-button-dark" onClick={onCreateWorkspace}>
            Start free trial <span aria-hidden="true">→</span>
          </button>
        </div>
        <button className="product-mobile-menu-toggle" type="button" aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileMenuOpen} aria-controls="product-mobile-menu" onClick={() => setMobileMenuOpen(open => !open)}>
          <span aria-hidden="true">{mobileMenuOpen ? "×" : "☰"}</span>
        </button>
        {mobileMenuOpen && <nav className="product-mobile-menu" id="product-mobile-menu" aria-label="Mobile product navigation">
          <a href="#features" onClick={() => setMobileMenuOpen(false)}>Features</a>
          <a href="#billing" onClick={() => setMobileMenuOpen(false)}>Billing &amp; GST</a>
          <a href="#pos" onClick={() => setMobileMenuOpen(false)}>Barcode POS</a>
          <a href="#inventory" onClick={() => setMobileMenuOpen(false)}>Inventory &amp; stock</a>
          <a href="#purchasing" onClick={() => setMobileMenuOpen(false)}>Purchases &amp; suppliers</a>
          <a href="#collections" onClick={() => setMobileMenuOpen(false)}>Collections</a>
          <a href="#workflow" onClick={() => setMobileMenuOpen(false)}>How it works</a>
          <a href="#pricing" onClick={() => setMobileMenuOpen(false)}>Pricing</a>
          <button type="button" onClick={openDemo}>Book a demo</button>
          <button type="button" onClick={() => { setMobileMenuOpen(false); onSignIn(); }}>Sign in</button>
          <button className="product-button product-button-dark" type="button" onClick={() => { setMobileMenuOpen(false); onCreateWorkspace(); }}>Start free trial <span aria-hidden="true">→</span></button>
        </nav>}
      </header>

      <section className="product-hero" id="top">
        <div className="product-hero-copy">
          <p className="product-eyebrow"><span /> PURCHASING, BILLING AND STOCK, CONNECTED</p>
          <h1>Keep purchases, stock and invoices in sync.</h1>
          <p className="product-hero-description">
            Velrona One brings suppliers, purchases, stock and billing into one
            workspace. Receive purchased products into stock, create GST-ready
            invoices from the same catalogue, and track what customers and
            suppliers still owe. At the counter, scan a barcode, take payment
            and issue the same stock-linked invoice.
          </p>
          <div className="product-hero-actions">
            <button className="product-button product-button-dark" onClick={onCreateWorkspace}>
              Create your workspace <span aria-hidden="true">→</span>
            </button>
            <a className="product-text-link" href="#features">
              Explore features <span aria-hidden="true">↓</span>
            </a>
            <button className="product-text-link product-demo-open" type="button" onClick={openDemo}>Book a demo <span aria-hidden="true">↗</span></button>
          </div>
          <p className="product-trial-note">Start with a 14-day trial. No card required.</p>
        </div>

        <div className="product-preview-wrap" aria-label="Illustrative Velrona One billing, inventory and purchasing dashboard">
          <div className="product-preview-glow" />
          <div className="product-preview-window">
            <div className="product-preview-sidebar">
              <div className="product-preview-logo"><img src="/velrona-mark.png" alt="" /><span>Velrona One</span></div>
              <span className="product-preview-nav-active"><i /> Overview</span>
              <span><i /> Invoices</span>
              <span><i /> Inventory</span>
              <span><i /> Purchases</span>
              <span><i /> Suppliers</span>
              <div className="product-preview-sidebar-foot">Business workspace</div>
            </div>
            <div className="product-preview-content">
              <div className="product-preview-topline">
                <span>Workspace overview</span>
                <span className="product-preview-date">Sample workspace</span>
              </div>
              <div className="product-preview-welcome">
                <div><small>YOUR OPERATIONS AT A GLANCE</small><strong>Good morning</strong></div>
                <span className="product-preview-avatar">V</span>
              </div>
              <div className="product-preview-stats">
                <div><small>Supplier payable</small><strong>₹ 32,400</strong><em>Open purchase balance</em></div>
                <div><small>Products stocked</small><strong>24</strong><em>3 need attention</em></div>
                <div><small>Purchases received</small><strong>₹ 1.2L</strong><em>Recorded this month</em></div>
              </div>
              <div className="product-preview-lower">
                <div className="product-preview-chart-card">
                  <div className="product-preview-card-title"><strong>Billing activity</strong><span>Last 6 months</span></div>
                  <div className="product-preview-chart" aria-hidden="true">
                    {[34, 52, 43, 69, 57, 78, 63, 89, 71, 95, 76, 100].map((height, index) => (
                      <i key={index} style={{ height: `${height}%` }} />
                    ))}
                  </div>
                  <div className="product-preview-chart-labels"><span>Jul</span><span>Aug</span><span>Sep</span><span>Oct</span><span>Nov</span><span>Dec</span></div>
                </div>
                <div className="product-preview-invoices">
                  <div className="product-preview-card-title"><strong>Recent purchases</strong><span>View all →</span></div>
                  <div><span><b>PUR-028</b><small>Aruna Office Supply</small></span><strong>₹ 24,780</strong><em className="paid">Received</em></div>
                  <div><span><b>PUR-027</b><small>Northline Traders</small></span><strong>₹ 18,000</strong><em>Partial</em></div>
                  <div><span><b>PUR-026</b><small>Greenfield Goods</small></span><strong>₹ 9,500</strong><em>Due soon</em></div>
                </div>
              </div>
            </div>
          </div>
          <div className="product-preview-caption"><span className="product-online-dot" /> One stock balance across purchases and invoices</div>
        </div>
      </section>

      <section className="product-trust-strip" aria-label="Velrona One capabilities">
        <span>BUILT FOR EVERYDAY OPERATIONS</span>
        <div><i>✓</i> GST-ready invoices</div>
        <div><i>✓</i> Barcode POS billing</div>
        <div><i>✓</i> Purchase-to-stock updates</div>
        <div><i>✓</i> Supplier balances</div>
        <div><i>✓</i> Customer outstanding &amp; collections</div>
        <div><i>✓</i> GST reports</div>
      </section>

      <section className="product-section" id="features">
        <div className="product-section-heading">
          <p className="product-eyebrow">ONE WORKSPACE FOR YOUR DAILY OPERATIONS</p>
          <h2>One connected ERP from purchase to payment.</h2>
          <p>Purchases and invoices use the same product catalogue and stock ledger, so your team can follow goods and balances through one business workspace.</p>
        </div>
        <div className="product-feature-grid">
          <article className="product-feature-card product-feature-invoice" id="billing">
            <span className="product-feature-icon">↗</span>
            <p className="product-eyebrow">INVOICING</p>
            <h3>Make every invoice easier to follow.</h3>
            <p>Create, issue and track invoices with customer details, line items, due dates, tax breakdowns and payment status in one place.</p>
            <div className="product-invoice-mini">
              <div><span>INVOICE</span><strong>INV-024</strong><em>ISSUED</em></div>
              <div><small>BILL TO</small><b>Meera Studio</b></div>
              <div className="product-invoice-total"><small>Balance due</small><strong>₹ 24,780.00</strong></div>
            </div>
          </article>
          <article className="product-feature-card product-feature-pos" id="pos">
            <span className="product-feature-icon">▥</span>
            <p className="product-eyebrow">BARCODE &amp; POS BILLING</p>
            <h3>Scan, collect and get back to the next customer.</h3>
            <p>Search or scan a barcode or SKU, adjust quantities, take cash, UPI, card or split payment, and issue a GST invoice from your shared product catalogue.</p>
            <div className="product-pos-mini">
              <div className="product-pos-mini-top"><span>COUNTER BILL</span><b>READY</b></div>
              <div className="product-pos-mini-scan"><i>▥</i><span>Scan barcode or SKU</span><kbd>Enter</kbd></div>
              <div><span>Counter Widget · 2 pcs</span><strong>₹ 236.00</strong></div>
              <div><span>Cash + UPI</span><b>Invoice · stock updated</b></div>
            </div>
          </article>
          <article className="product-feature-card product-feature-inventory" id="inventory">
            <span className="product-feature-icon">▦</span>
            <p className="product-eyebrow">INVENTORY &amp; STOCK</p>
            <h3>Know what you have on hand.</h3>
            <p>Keep a product list, record stock coming in or going out, and spot items that need replenishing.</p>
            <div className="product-stock-mini">
              <div className="product-stock-heading"><span>PRODUCT</span><span>ON HAND</span></div>
              <div><span><i className="product-stock-dot" />Packaging box</span><b>128 pcs</b></div>
              <div><span><i className="product-stock-dot product-stock-dot-low" />Coffee beans</span><b>8 kg <em>Low stock</em></b></div>
              <div className="product-stock-foot"><span>Stock movements</span><strong>View activity →</strong></div>
            </div>
          </article>
          <article className="product-feature-card product-feature-purchase" id="purchasing">
            <span className="product-feature-icon">↙</span>
            <p className="product-eyebrow">PURCHASES</p>
            <h3>Receive stock when you confirm a purchase.</h3>
            <p>Record the supplier invoice, purchase date, product quantities, discounts and GST. Drafts leave stock untouched; confirming a purchase adds its quantities to the shared stock ledger.</p>
            <div className="product-purchase-mini">
              <div><span>PURCHASE</span><strong>PUR-028</strong><em>CONFIRMED</em></div>
              <div><small>SUPPLIER</small><b>Aruna Office Supply</b></div>
              <div className="product-purchase-total"><small>Stock received</small><strong>+50 units</strong></div>
            </div>
          </article>
          <article className="product-feature-card product-feature-supplier">
            <span className="product-feature-icon">◎</span>
            <p className="product-eyebrow">SUPPLIERS &amp; PAYABLES</p>
            <h3>Keep supplier balances clear.</h3>
            <p>Maintain supplier details, review purchase and payment history, record part payments or advances, and see pending balances with due-date ageing.</p>
            <div className="product-supplier-mini">
              <div><span>Aruna Office Supply</span><b>Supplier ledger</b></div>
              <div><span>Purchases</span><strong>₹ 50,000.00</strong></div>
              <div><span>Payments</span><strong>₹ 20,000.00</strong></div>
              <div className="product-supplier-balance"><span>Payable balance</span><strong>₹ 30,000.00</strong></div>
            </div>
          </article>
          <article className="product-feature-card product-feature-gst">
            <span className="product-feature-icon">▤</span>
            <p className="product-eyebrow">GST &amp; REPORTING</p>
            <h3>See the tax detail behind every total.</h3>
            <p>Review CGST, SGST and IGST across sales and purchases, with HSN and GST rates carried from your shared product records.</p>
            <div className="product-tax-mini"><span>Taxable value <b>₹ 21,000.00</b></span><span>CGST <b>₹ 1,890.00</b></span><span>SGST <b>₹ 1,890.00</b></span><strong>Total <b>₹ 24,780.00</b></strong></div>
          </article>
          <article className="product-feature-card product-feature-collections" id="collections">
            <span className="product-feature-icon">◎</span>
            <p className="product-eyebrow">CUSTOMER OUTSTANDING &amp; COLLECTIONS</p>
            <h3>See who owes you, what is due, and what came in today.</h3>
            <p>Review customer balances and running ledgers, record partial or advance payments, and see invoice ageing from not due through 90+ days. Set credit terms and send polite WhatsApp reminders with a share link.</p>
            <div className="product-collections-mini">
              <div className="product-collections-top"><span><small>TOTAL RECEIVABLE</small><strong>₹ 6,42,800</strong></span><b>Collected today <i>₹ 42,000</i></b></div>
              <div className="product-collections-rows"><span>Not due <b>₹ 2,10,000</b></span><span>0–30 days <b>₹ 1,82,800</b></span><span>31–60 days <b>₹ 1,20,000</b></span><span>90+ days <b>₹ 35,000</b></span></div>
              <div className="product-collections-foot"><span>INV-024 · Meera Studio</span><b>₹ 24,780 pending</b><em>Reminder ready</em></div>
            </div>
          </article>
          <article className="product-feature-card">
            <span className="product-feature-icon">↻</span>
            <p className="product-eyebrow">PAYMENTS &amp; RECURRING</p>
            <h3>Know what’s been collected.</h3>
            <p>Record partial or full payments, manage recurring invoice schedules and follow up on open balances.</p>
            <div className="product-payment-mini"><div><span>Collected</span><b>₹ 1,20,000</b></div><div className="product-payment-progress"><i /></div><small>Payments recorded against invoices</small></div>
          </article>
          <article className="product-feature-card">
            <span className="product-feature-icon">⌁</span>
            <p className="product-eyebrow">REPORTS &amp; WORKSPACE</p>
            <h3>Get a useful view of daily operations.</h3>
            <p>Review sales, stock value, low-stock items, customer receivables, supplier payables and GST totals. Use roles and audit history to support your team.</p>
            <div className="product-report-mini"><span>Sales this month <b>₹ 1,84,500</b></span><div><i style={{ height: "42%" }} /><i style={{ height: "61%" }} /><i style={{ height: "48%" }} /><i style={{ height: "78%" }} /><i style={{ height: "92%" }} /><i style={{ height: "68%" }} /></div><small>Monthly business activity</small></div>
          </article>
        </div>
      </section>

      <section className="product-workflow" id="workflow">
        <div className="product-workflow-heading">
          <p className="product-eyebrow">A SIMPLE WAY TO GET STARTED</p>
          <h2>Choose the tools that fit your work.</h2>
          <p>Set up once, then use Billing, Barcode POS, Inventory, Purchases, Supplier Management and Customer Collections in the same workspace.</p>
        </div>
        <div className="product-steps">
          <article><span>01</span><div><h3>Add your company profile</h3><p>Enter your legal name, GST details and registered business address for your invoice profile.</p></div></article>
          <article><span>02</span><div><h3>Open the tools you need</h3><p>Use Billing &amp; Invoicing, Barcode POS, Inventory &amp; Stock, and Purchase &amp; Suppliers without changing workspaces.</p></div></article>
          <article><span>03</span><div><h3>Keep stock and balances in sync</h3><p>Scan a barcode at the counter or issue an invoice, and both update the shared stock ledger. Then follow customer collections, overdue balances and supplier payables.</p></div></article>
        </div>
      </section>

      <section className="product-section pilot-pricing" id="pricing">
        <div className="product-section-heading">
          <p className="product-eyebrow">PILOT ACCESS</p>
          <h2>Choose a starting point for your business.</h2>
          <p>Starter, Growth, and Multi-Branch plans are billed annually plus 18% GST. Monthly billing is available at 20% above the listed rate. Every workspace gets a 14-day free trial with no card.</p>
        </div>
        <div className="pilot-pricing-grid">
          {([
            ["Starter","₹499/month","Billing, stock and customer records","starter"],
            ["Growth","₹999/month","Purchases, collections and daily reports","growth"],
            ["Multi-Branch","₹1,999/month","Branch-wise operations and stock movement","multi_branch"],
          ] as const).map(([name,price,description,slug]) => <article className="pilot-pricing-card" key={name}><p className="product-eyebrow">VELRONA ONE · {name.toUpperCase()}</p><h3>{name}</h3><p>{description}</p><strong className="pilot-price">{displayPilotPrice(price)}</strong><small className="pilot-price-note">per month · billed annually + 18% GST</small><a className="product-button product-button-dark" href={`/checkout?plan=${slug}&cycle=annual`}>Choose {name} <span aria-hidden="true">→</span></a></article>)}
        </div>
        {demoOpen && <section className="pilot-demo-form-wrap" id="pilot-demo-contact" aria-labelledby="pilot-demo-title"><div><p className="product-eyebrow">BOOK A DEMO</p><h3 id="pilot-demo-title">Choose how to reach us.</h3><p>Speak with the Velrona One team or send a demo request.</p><div className="pilot-demo-contact-actions">{demoHref && <a className="product-button product-button-dark" href={demoHref} target="_blank" rel="noreferrer">WhatsApp us <span aria-hidden="true">↗</span></a>}<a className="product-button product-button-light" href="tel:+914224802421">Call 0422-4802421</a></div></div><form className="pilot-demo-form" onSubmit={submitDemoRequest}><label>Your name<input name="name" required maxLength={120} autoComplete="name" /></label><label>Work email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label><label>Company<input name="company" required maxLength={160} autoComplete="organization" /></label><label>Phone <span>(optional)</span><input name="phone" type="tel" maxLength={40} autoComplete="tel" /></label><label className="pilot-demo-message">What would you like to see? <span>(optional)</span><textarea name="message" maxLength={1000} rows={3}/></label><div className="pilot-demo-actions"><button className="product-button product-button-dark" disabled={demoBusy}>{demoBusy ? "Sending…" : "Send request"} <span aria-hidden="true">→</span></button><button className="product-signin" type="button" onClick={() => setDemoOpen(false)}>Close</button></div>{demoMessage && <p className="pilot-demo-feedback" role="status">{demoMessage}</p>}</form></section>}
      </section>

      <section className="product-cta">
        <div><p className="product-eyebrow">A CLEARER VIEW OF YOUR BUSINESS</p><h2>Bring your daily business work together.</h2><p>Set up once, then manage invoices, barcode counter sales, inventory, purchases, suppliers and customer collections in one workspace.</p></div>
        <div className="product-cta-actions"><button className="product-button product-button-light" onClick={onCreateWorkspace}>Create your workspace <span aria-hidden="true">→</span></button><button className="product-cta-signin" onClick={onSignIn}>Already have a workspace? Sign in</button></div>
        <span className="product-cta-orbit product-cta-orbit-one" /><span className="product-cta-orbit product-cta-orbit-two" />
      </section>

      <footer className="product-footer">
        <a className="product-brand" href="https://www.velrona.com/">
          <img className="product-logo-image" src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </a>
        <div><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refund-policy">Refund policy</a><a href="/contact">Contact</a>{demoHref && <a href={demoHref} target="_blank" rel="noreferrer">WhatsApp support</a>}<a href="tel:+914224802421">Call 0422-4802421</a></div>
        <small>© {new Date().getFullYear()} Velrona Technologies Private Limited</small>
      </footer>
    </main>
  );
}

export default function Home() {
  const [token, setToken] = useState("");
  const [inviteToken,setInviteToken]=useState("");
  const [ready, setReady] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>("checking");
  const [selectedModule, setSelectedModule] = useState<"billing" | "inventory" | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [branches,setBranches]=useState<BranchOption[]>([]);
  const [selectedBranchId,setSelectedBranchId]=useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [inventoryProducts, setInventoryProducts] = useState<InventoryProduct[]>([]);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseSummary, setPurchaseSummary] = useState<PurchaseSummary>({total_payable_minor:"0",purchases_this_month_minor:"0",due_this_week_minor:"0"});
  const [commercialSummary,setCommercialSummary]=useState<any|null>(null);
  const [supplierPayables, setSupplierPayables] = useState<SupplierPayable[]>([]);
  const [purchaseReports, setPurchaseReports] = useState<PurchaseReports|null>(null);
  const [purchaseDetail, setPurchaseDetail] = useState<PurchaseDetail|null>(null);
  const [purchaseSearch, setPurchaseSearch] = useState("");
  const [purchaseStatusFilter, setPurchaseStatusFilter] = useState("");
  const [purchasePaymentFilter, setPurchasePaymentFilter] = useState("");
  const [purchaseSupplierFilter, setPurchaseSupplierFilter] = useState("");
  const [purchaseFrom, setPurchaseFrom] = useState("");
  const [purchaseTo, setPurchaseTo] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [supplierEditing, setSupplierEditing] = useState(false);
  const [purchaseEditing, setPurchaseEditing] = useState(false);
  const [purchaseInlineProduct, setPurchaseInlineProduct] = useState(false);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [customerReceipts, setCustomerReceipts] = useState<Record<string, unknown>[]>([]);
  const [outstandingRows, setOutstandingRows] = useState<OutstandingRow[]>([]);
  const [customerBalances,setCustomerBalances]=useState<CustomerBalanceRow[]>([]);
  const [collectionReport,setCollectionReport]=useState<{rows:Record<string,unknown>[];by_mode:Record<string,number>;total_minor:number}>({rows:[],by_mode:{},total_minor:0});
  const [reminderHistory,setReminderHistory]=useState<Record<string,unknown>[]>([]);
  const [creditBlock,setCreditBlock]=useState(false);
  const [customerSearch,setCustomerSearch]=useState("");
  const [outstandingCustomerFilter,setOutstandingCustomerFilter]=useState("");
  const [outstandingOverdueOnly,setOutstandingOverdueOnly]=useState(false);
  const [outstandingSort,setOutstandingSort]=useState("due");
  const [outstandingFrom,setOutstandingFrom]=useState("");
  const [outstandingTo,setOutstandingTo]=useState("");
  const [outstandingMin,setOutstandingMin]=useState("");
  const [outstandingMax,setOutstandingMax]=useState("");
  const [collectionFrom,setCollectionFrom]=useState("");
  const [collectionTo,setCollectionTo]=useState("");
  const [collectionMode,setCollectionMode]=useState("");
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary>({ receivable: [], payable: [], todays_collection: [],overdue_amount:"0",due_today:"0",collected_month:"0",top_customers:[],recent_payments:[] });
  const [moneySummary,setMoneySummary]=useState<MoneySummary|null>(null);
  const [supplierLedger, setSupplierLedger] = useState<SupplierLedger | null>(null);
  const [customerLedger, setCustomerLedger] = useState<CustomerLedger | null>(null);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [purchaseLineCount, setPurchaseLineCount] = useState(1);
  const [workspaceMembers,setWorkspaceMembers]=useState<WorkspaceMember[]>([]);
  const [workspaceInvites,setWorkspaceInvites]=useState<WorkspaceInvite[]>([]);
  const [workspaces,setWorkspaces]=useState<WorkspaceChoice[]>([]);
  const [inviteLink,setInviteLink]=useState("");
  const [auditUserFilter,setAuditUserFilter]=useState("");
  const [auditActionFilter,setAuditActionFilter]=useState("");
  const [auditFromFilter,setAuditFromFilter]=useState("");
  const [auditToFilter,setAuditToFilter]=useState("");
  const [auditEntries,setAuditEntries]=useState<{id:string;action:string;entity_type:string;actor_email:string|null;created_at:string;details:Record<string,unknown>}[]>([]);
  const [coreReport,setCoreReport]=useState<CoreReport|null>(null);
  const [reportBundle,setReportBundle]=useState<ReportBundle|null>(null);
  const [reportPreset,setReportPreset]=useState("month");
  const [reportCustomerFilter,setReportCustomerFilter]=useState("");
  const [reportSupplierFilter,setReportSupplierFilter]=useState("");
  const [reportProductFilter,setReportProductFilter]=useState("");
  const [reportMovementFilter,setReportMovementFilter]=useState("");
  const [importType,setImportType]=useState("products");
  const [importFileName,setImportFileName]=useState("");
  const [importHeaders,setImportHeaders]=useState<string[]>([]);
  const [importSourceRows,setImportSourceRows]=useState<Record<string,unknown>[]>([]);
  const [importMapping,setImportMapping]=useState<Record<string,string>>({});
  const [duplicateMode,setDuplicateMode]=useState("skip");
  const [importPreview,setImportPreview]=useState<{total:number;validCount:number;skippedCount:number;errorCount:number;rows:ImportValidationRow[]}|null>(null);
  const [importResult,setImportResult]=useState<{id:string;imported:number;skipped:number;errorCount:number;total:number;errors:{row:number;status:"error"|"skipped";message:string}[]}|null>(null);
  const [importHistory,setImportHistory]=useState<ImportHistory[]>([]);
  const [importWorking,setImportWorking]=useState(false);
  const [exportFrom,setExportFrom]=useState("");
  const [exportTo,setExportTo]=useState("");
  const [lastBackupAt,setLastBackupAt]=useState("");
  const [inventorySettings, setInventorySettings] = useState<InventorySettings>({ allow_negative_stock: false, sample_data_loaded_at: null });
  const [showProductForm, setShowProductForm] = useState(false);
  const [productEditing, setProductEditing] = useState<InventoryProduct | null>(null);
  const [productQuery, setProductQuery] = useState("");
  const [inventoryCategoryFilter, setInventoryCategoryFilter] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [invoiceEditMode, setInvoiceEditMode] = useState(false);
  const [sharedInvoiceUrl, setSharedInvoiceUrl] = useState("");
  const [organization, setOrganization] = useState<OrganizationProfile | null>(
    null,
  );
  const [parties, setParties] = useState<Party[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);
  const [salesReturns,setSalesReturns]=useState<SalesReturnNote[]>([]);
  const [purchaseReturns,setPurchaseReturns]=useState<PurchaseReturnNote[]>([]);
  const [returnSettings,setReturnSettings]=useState<ReturnSettings>({requireApproval:false});
  const [recurringInvoices, setRecurringInvoices] = useState<
    RecurringInvoice[]
  >([]);
  const [gstRows, setGstRows] = useState<GstReportRow[]>([]);
  const [reportFrom, setReportFrom] = useState(
    `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`,
  );
  const [reportTo, setReportTo] = useState(localDateKey());
  const [selected, setSelected] = useState<Detail | null>(null);
  const [whatsAppMissing, setWhatsAppMissing] = useState<string[]>([]);
  const [whatsAppConnection, setWhatsAppConnection] =
    useState<WhatsAppConnection | null>(null);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [permissions,setPermissions]=useState({role:"owner",canViewCost:true,canDeleteInvoices:true,emailVerified:true});
  const [platformOrganizations, setPlatformOrganizations] = useState<
    PlatformOrganization[]
  >([]);
  const [platformModuleStatuses, setPlatformModuleStatuses] = useState<
    PlatformModuleStatus[]
  >([]);
  const [platformStatusUnavailable, setPlatformStatusUnavailable] = useState(false);
  const [platformStatusChecked, setPlatformStatusChecked] = useState(false);
  const [platformStatusMessages, setPlatformStatusMessages] = useState({
    billing: "",
    inventory: "",
  });
  const [licenseDates, setLicenseDates] = useState<Record<string, string>>({});
  const [subscriptionSummary, setSubscriptionSummary] = useState<{ status?: string; plan?: string; trial_ends_at?: string | null; period_end?: string | null } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot" | "reset">("register");
  const [authResetToken, setAuthResetToken] = useState("");
  const [showAuth, setShowAuth] = useState(false);
  const [invoiceLineCount, setInvoiceLineCount] = useState(1);
  const [showInlineCustomer, setShowInlineCustomer] = useState(false);
  const [globalQuery, setGlobalQuery] = useState("");
  const [registrationCountry, setRegistrationCountry] = useState("IN");
  const [gstNotRegistered, setGstNotRegistered] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billingPlan = params.get("billingPlan");
    if (["starter", "growth", "multi_branch"].includes(billingPlan || "")) {
      sessionStorage.setItem("velrona-checkout-return", `/checkout?plan=${encodeURIComponent(billingPlan!)}&cycle=${encodeURIComponent(params.get("cycle") === "monthly" ? "monthly" : "annual")}`);
      setAuthMode("login"); setShowAuth(true);
    }
    const invitation = params.get("invite");
    if (invitation) setInviteToken(invitation);
    const reset = params.get("resetPassword");
    if (reset) { setAuthResetToken(reset); setAuthMode("reset"); setShowAuth(true); }
    const verify = params.get("verifyEmail");
    if (verify) {
      setShowAuth(true); setAuthMode("login");
      void fetch("/api/auth/email-verification/verify",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token:verify}),cache:"no-store"})
        .then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.message||"Verification link could not be used.");setMessage(result.message||"Email verified. You can sign in.");})
        .catch(error=>setMessage(error instanceof Error?error.message:"Email verification failed."))
        .finally(()=>{params.delete("verifyEmail");history.replaceState({},"",`${window.location.pathname}${params.size?`?${params}`:""}${window.location.hash}`);});
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || !organization) return;
    setLastBackupAt(localStorage.getItem(`velrona-one-last-export-${organization.name}`) || "");
  }, [ready, organization]);

  const api = useCallback(
    async <T,>(
      path: string,
      method = "GET",
      body?: object,
      accessToken = token,
    ): Promise<T> => {
      const response = await fetch(`/api${path}`, {
        method,
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          ...(selectedBranchId ? { "x-branch-id": selectedBranchId } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          Array.isArray(data.message)
            ? data.message.join(", ")
            : data.message || `Request failed (${response.status})`,
        );
      return data as T;
    },
    [token,selectedBranchId],
  );

  useEffect(() => {
    if (!token) { setSubscriptionSummary(null); return; }
    let active = true;
    api<{ status?: string; plan?: string; trial_ends_at?: string | null; period_end?: string | null }>("/billing/status").then(value => { if (active) setSubscriptionSummary(value); }).catch(() => { if (active) setSubscriptionSummary(null); });
    return () => { active = false; };
  }, [token, api]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const generated = await api<{ created?: { number: string }[] }>(
      "/finance/recurring/run-due",
      "POST",
    ).catch(() => ({ created: [] }));
    if (generated.created?.length)
      setMessage(
        `${generated.created.length} recurring invoice${generated.created.length === 1 ? "" : "s"} generated.`,
      );
    const [
      nextOrganization,
      nextAccounts,
      nextParties,
      nextInvoices,
      whatsAppStatus,
      nextCredits,
      nextSalesReturns,
      nextPurchaseReturns,
      nextReturnSettings,
      nextRecurring,
      nextInventoryProducts,
      nextInventoryMovements,
      nextInventorySettings,
      nextPurchases,
      nextSuppliers,
      nextPurchaseSummary,
      nextCommercialSummary,
      nextSupplierPayables,
      nextSupplierPayments,
      nextCustomerReceipts,
      nextOutstandingRows,
      nextDashboardSummary,
      nextMoneySummary,
      nextCustomerBalances,
      nextCollectionReport,
      nextCreditControl,
      principal,
      nextImportHistory,
      nextWorkspaces,
      nextBranches,
    ] = await Promise.all([
      api<OrganizationProfile>("/auth/organization"),
      api<Account[]>("/finance/accounts").catch(()=>[]),
      api<Party[]>("/parties").catch(()=>[]),
      api<Invoice[]>("/finance/invoices").catch(()=>[]),
      api<WhatsAppConnection>("/finance/whatsapp/status").catch(()=>({ready:false,missing:[],connected:false,display_name:null,display_phone_number:null,display_name_verified:false,connected_at:null,revocation_pending:false,revocation_error:null,embedded_signup_ready:false,signup_missing:[]})),
      api<CreditNote[]>("/finance/credit-notes").catch(()=>[]),
      api<SalesReturnNote[]>(`/returns/sales?from=${reportFrom}&to=${reportTo}`).catch(()=>[]),
      api<PurchaseReturnNote[]>(`/returns/purchases?from=${reportFrom}&to=${reportTo}`).catch(()=>[]),
      api<ReturnSettings>("/returns/settings").catch(()=>({requireApproval:false})),
      api<RecurringInvoice[]>("/finance/recurring").catch(()=>[]),
      api<InventoryProduct[]>("/inventory/products"),
      api<InventoryMovement[]>("/inventory/movements"),
      api<InventorySettings>("/inventory/settings").catch(()=>({allow_negative_stock:false,sample_data_loaded_at:null})),
      api<Purchase[]>("/purchases").catch(()=>[]),
      api<Supplier[]>("/suppliers").catch(()=>[]),
      api<PurchaseSummary>("/purchase-summary").catch(()=>({total_payable_minor:"0",purchases_this_month_minor:"0",due_this_week_minor:"0"})),
      api<any>("/commercial/summary").catch(()=>null),
      api<SupplierPayable[]>("/supplier-payables").catch(()=>[]),
      api<SupplierPayment[]>("/supplier-payments").catch(()=>[]),
      api<Record<string, unknown>[]>("/finance/customer-receipts").catch(()=>[]),
      api<OutstandingRow[]>("/finance/reports/outstanding").catch(()=>[]),
      api<DashboardSummary>("/finance/dashboard/summary").catch(()=>({receivable:[],payable:[],todays_collection:[],overdue_amount:"0",due_today:"0",collected_month:"0",top_customers:[],recent_payments:[]})),
      api<MoneySummary>("/money/summary").catch(()=>null),
      api<CustomerBalanceRow[]>("/finance/reports/customer-outstanding").catch(()=>[]),
      api<{rows:Record<string,unknown>[];by_mode:Record<string,number>;total_minor:number}>("/finance/reports/collections").catch(()=>({rows:[],by_mode:{},total_minor:0})),
      api<{block_credit_over_limit:boolean}>("/finance/credit-control").catch(()=>({block_credit_over_limit:false})),
      api<{ platformAdmin: boolean; role:string; canViewCost:boolean; canDeleteInvoices:boolean; emailVerified?:boolean }>("/auth/me"),
      api<ImportHistory[]>("/imports/history").catch(()=>[]),
      api<WorkspaceChoice[]>("/auth/workspaces").catch(()=>[]),
      api<BranchOption[]>("/branches").catch(()=>[]),
    ]);
    const nextPlatformOrganizations = principal.platformAdmin
      ? await api<PlatformOrganization[]>("/platform/organizations")
      : [];
    setPlatformAdmin(principal.platformAdmin);
    setPermissions({role:principal.role,canViewCost:principal.canViewCost,canDeleteInvoices:principal.canDeleteInvoices,emailVerified:principal.emailVerified!==false});
    setPlatformOrganizations(nextPlatformOrganizations);
    setLicenseDates((current) => ({
      ...Object.fromEntries(
        nextPlatformOrganizations.map((item) => [
          item.id,
          item.expires_at.slice(0, 10),
        ]),
      ),
      ...current,
    }));
    setAccounts(nextAccounts);
    setOrganization(nextOrganization);
    setParties(nextParties);
    setInvoices(nextInvoices);
    setCreditNotes(nextCredits);
    setSalesReturns(nextSalesReturns);
    setPurchaseReturns(nextPurchaseReturns);
    setReturnSettings(nextReturnSettings);
    setRecurringInvoices(nextRecurring);
    setInventoryProducts(nextInventoryProducts);
    setInventoryMovements(nextInventoryMovements);
    setInventorySettings(nextInventorySettings);
    setPurchases(nextPurchases);
    setSuppliers(nextSuppliers);
    setPurchaseSummary(nextPurchaseSummary);
    setCommercialSummary(nextCommercialSummary);
    setSupplierPayables(nextSupplierPayables);
    setSupplierPayments(nextSupplierPayments);
    setCustomerReceipts(nextCustomerReceipts);
    setOutstandingRows(nextOutstandingRows);
    setDashboardSummary(nextDashboardSummary);
    setMoneySummary(nextMoneySummary);
    setCustomerBalances(nextCustomerBalances);
    setCollectionReport(nextCollectionReport);
    setCreditBlock(nextCreditControl.block_credit_over_limit);
    setWhatsAppMissing(whatsAppStatus.missing);
    setWhatsAppConnection(whatsAppStatus);
    setImportHistory(nextImportHistory);
    setWorkspaces(nextWorkspaces);
    setBranches(nextBranches);
    if(nextBranches.length && selectedBranchId && selectedBranchId!=="all" && !nextBranches.some(branch=>branch.id===selectedBranchId))setSelectedBranchId(nextBranches.find(branch=>branch.is_default)?.id||nextBranches[0].id);
    if(nextBranches.length && !selectedBranchId){const stored=localStorage.getItem("velrona-one-current-branch");setSelectedBranchId(stored==="all"&&["owner","admin","manager"].includes(principal.role)?"all":nextBranches.some(branch=>branch.id===stored)?stored!:nextBranches.find(branch=>branch.is_default)?.id||nextBranches[0].id);}
  }, [api, token, selectedBranchId]);

  const refreshPlatformModuleStatuses = useCallback(async () => {
    try {
      const result = await api<PlatformModuleStatus[]>("/platform/status");
      setPlatformModuleStatuses(result);
      setPlatformStatusUnavailable(false);
      setPlatformStatusChecked(true);
    } catch {
      setPlatformStatusUnavailable(true);
      setPlatformStatusChecked(true);
    }
  }, [api]);

  useEffect(() => {
    if (!ready || !token) return;
    void refreshPlatformModuleStatuses();
    const interval = window.setInterval(() => {
      void refreshPlatformModuleStatuses();
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [ready, token, refreshPlatformModuleStatuses]);

  useEffect(() => {
    if (!ready) return;
    if (!token) {
      setOnboardingStep("checking");
      return;
    }
    let active = true;
    api<OrganizationProfile>("/auth/organization")
      .then((profile) => {
        if (!active) return;
        setOrganization(profile);
        setSelectedModule(profile.selected_module || null);
        setOnboardingStep(
          !profile.setup_completed_at
            ? "business"
            : profile.selected_module
              ? "app"
              : "tools",
        );
      })
      .catch((error) => {
        if (active) {
          setMessage(error.message);
          setOnboardingStep("business");
        }
      });
    return () => { active = false; };
  }, [ready, token, api]);

  useEffect(() => {
    if (ready && token && onboardingStep === "app")
      refresh().catch((error) => setMessage(error.message));
  }, [ready, token, onboardingStep, refresh]);

  useEffect(() => {
    if (!ready || !token || onboardingStep !== "app" || !["overview","core-reports"].includes(tab) || !["owner","admin","manager","accountant"].includes(permissions.role)) return;
    loadReportBundle().catch((error) => setMessage(error instanceof Error ? error.message : "Could not load reports."));
  }, [ready, token, onboardingStep, tab, reportFrom, reportTo, reportCustomerFilter, reportSupplierFilter, reportProductFilter, reportMovementFilter, permissions.canViewCost, permissions.role]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Something went wrong",
      );
    } finally {
      setBusy(false);
    }
  }
  function signOut() {
    localStorage.removeItem("velrona_token");
    setToken("");
    setShowAuth(false);
    setOnboardingStep("checking");
    setSelectedModule(null);
    setSelected(null);
    setMessage("");
  }

  function resendEmailVerification() {
    void run(async()=>{const result=await api<{sent:boolean;message:string}>("/auth/email-verification/resend","POST",{});setMessage(result.message);});
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      if (authMode === "forgot") {
        const result = await api<{message:string}>("/auth/password-reset/request","POST",{email:field(data,"email")},"");
        setAuthMode("login"); setMessage(result.message); form.reset(); return;
      }
      if (authMode === "reset") {
        const password=field(data,"password");
        if(password!==field(data,"confirmPassword"))throw new Error("Passwords do not match.");
        const result=await api<{message:string}>("/auth/password-reset/complete","POST",{token:authResetToken,password},"");
        setAuthResetToken("");setAuthMode("login");setMessage(result.message);history.replaceState({},"",window.location.pathname);form.reset();return;
      }
      const result = await api<{ token: string }>(
        authMode === "register" ? "/auth/register" : "/auth/login",
        "POST",
        {
          ...(authMode === "register"
            ? {
                organizationName: field(data, "organizationName"),
                tradeName: field(data, "tradeName"),
                gstin: field(data, "gstin").toUpperCase(),
                pan: field(data, "pan").toUpperCase(),
                gstNotRegistered: data.get("gstNotRegistered") === "on",
                billingEmail: field(data, "billingEmail"),
                phoneE164: field(data, "phoneE164"),
                addressLine1: field(data, "addressLine1"),
                addressLine2: field(data, "addressLine2"),
                city: field(data, "city"),
                state: field(data, "state"),
                postalCode: field(data, "postalCode"),
                countryCode: field(data, "countryCode"),
              }
            : {}),
          email: field(data, "email"),
          password: field(data, "password"),
        },
        "",
      );
      localStorage.setItem("velrona_token", result.token);
      setToken(result.token);
      setOnboardingStep("checking");
      form.reset();
      if (authMode === "login") {
        const checkout = sessionStorage.getItem("velrona-checkout-return");
        if (checkout) { sessionStorage.removeItem("velrona-checkout-return"); window.location.assign(checkout); return; }
      }
    });
  }

  function saveBusinessSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const profile = await api<OrganizationProfile>("/auth/organization", "PATCH", {
        name: field(data, "name"),
        tradeName: field(data, "tradeName"),
        gstin: field(data, "gstin"),
        pan: field(data, "pan"),
        billingEmail: field(data, "billingEmail"),
        phoneE164: field(data, "phoneE164"),
        addressLine1: field(data, "addressLine1"),
        addressLine2: field(data, "addressLine2"),
        city: field(data, "city"),
        state: field(data, "state"),
        postalCode: field(data, "postalCode"),
        countryCode: field(data, "countryCode"),
      });
      setOrganization(profile);
      setOnboardingStep("tools");
      setMessage("");
    });
  }

  function rowsForImport(){return importSourceRows.map(row=>Object.fromEntries(importFields[importType].map(field=>[field.key,importMapping[field.key]?row[importMapping[field.key]]??"":""])));}
  async function importSpreadsheet(file:File){
    setImportWorking(true);setImportResult(null);setImportPreview(null);setImportFileName(file.name);
    try{const XLSX=await import("xlsx");const workbook=XLSX.read(await file.arrayBuffer(),{type:"array"});const sheet=workbook.Sheets[workbook.SheetNames[0]];if(!sheet)throw new Error("The selected file has no worksheet.");const matrix=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,defval:""});const headers=(matrix[0]||[]).map((header,index)=>String(header||`Column ${index+1}`).trim());const rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{defval:""});if(!rows.length)throw new Error("The first worksheet does not contain any data rows.");if(rows.length>5000)throw new Error("Import files can contain up to 5,000 data rows.");setImportHeaders(headers);setImportSourceRows(rows);const fields=importFields[importType];const nextMapping:Record<string,string>={};for(const field of fields){const match=headers.find(header=>field.aliases.some(alias=>headerKey(alias)===headerKey(header)));if(match)nextMapping[field.key]=match;}setImportMapping(nextMapping);}
    catch(error){setMessage(error instanceof Error?error.message:"Could not read this spreadsheet.");}
    finally{setImportWorking(false);const input=document.getElementById("import-file") as HTMLInputElement|null;if(input)input.value="";}
  }
  async function previewSpreadsheet(){setImportWorking(true);try{const result=await api<{total:number;validCount:number;skippedCount:number;errorCount:number;rows:ImportValidationRow[]}>(`/imports/${importType}/preview`,"POST",{rows:rowsForImport(),duplicateMode});setImportPreview(result);setImportResult(null);}catch(error){setMessage(error instanceof Error?error.message:"Could not validate this spreadsheet.");}finally{setImportWorking(false);}}
  async function confirmSpreadsheet(){setImportWorking(true);try{const result=await api<{id:string;imported:number;skipped:number;errorCount:number;total:number;errors:{row:number;status:"error"|"skipped";message:string}[]}>(`/imports/${importType}`,"POST",{rows:rowsForImport(),duplicateMode,fileName:importFileName});setImportResult(result);setImportPreview(null);await refresh();setMessage(`Import finished: ${result.imported} imported, ${result.skipped} skipped, ${result.errorCount} errors.`);}catch(error){setMessage(error instanceof Error?error.message:"Import failed; no rows were saved.");}finally{setImportWorking(false);}}
  async function downloadImportErrors(id:string,knownErrors?:{row:number;status:"error"|"skipped";message:string}[]){try{const XLSX=await import("xlsx");const errors=knownErrors??(await api<{errors:{row:number;status:"error"|"skipped";message:string}[]}>(`/imports/history/${id}/errors`)).errors;const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(errors.map(error=>({"Row number":error.row,Status:error.status,Reason:error.message}))),"Import errors");XLSX.writeFile(book,`velrona-import-errors-${id}.xlsx`);}catch(error){setMessage(error instanceof Error?error.message:"Could not download the error report.");}}
  async function downloadWorkbook(kind:string){try{await api(`/exports/authorize?kind=${encodeURIComponent(kind)}`);}catch(error){setMessage(error instanceof Error?error.message:"You don't have permission to export this data.");return;}const XLSX=await import("xlsx");const products=inventoryProducts.map(p=>({SKU:p.sku,Barcode:p.barcode||"","Product name":p.name,Category:p.category||"",Unit:p.unit,"Selling price":Number(p.sale_price_minor)/100,...(permissions.canViewCost?{"Cost price":Number(p.cost_price_minor)/100}:{}),"Current stock":p.stock_on_hand,"Reorder point":p.reorder_level,"HSN code":p.hsn_code||"","GST %":Number(p.gst_rate_bps)/100}));const customers=parties.filter(p=>p.kind==="customer").map(p=>{const balance=customerBalances.find(x=>x.id===p.id);return{Name:p.name,Phone:p.phone_e164||"",Email:p.email||"",GSTIN:p.gstin||"",Address:p.address_line1||"",State:p.state||"","Opening balance":Number(p.opening_balance_minor||0)/100,"Total billed":Number(balance?.billed_minor||0)/100,"Total received":Number(balance?.received_minor||0)/100,Outstanding:Number(balance?.pending_minor||0)/100};});const suppliersExport=suppliers.map(p=>{const balance=supplierPayables.find(x=>x.id===p.id);return{Name:p.name,Phone:p.phone_e164||"",Email:p.email||"",GSTIN:p.gstin||"",Address:p.address_line1||"",State:p.state||"","Opening balance":Number(p.opening_balance_minor||0)/100,Payable:Number(balance?.pending_minor||p.pending_minor||0)/100};});const invoiceRows=invoices.filter(i=>(!exportFrom||(i.issued_at||i.created_at)>=exportFrom)&&(!exportTo||(i.issued_at||i.created_at).slice(0,10)<=exportTo)).map(i=>({Invoice:i.number,Customer:i.customer,Status:i.status,Date:i.issued_at||i.created_at,Currency:i.currency,Total:Number(i.total_minor)/100,Paid:Number(i.paid_minor)/100}));const purchaseRows=purchases.filter(p=>(!exportFrom||p.purchase_date>=exportFrom)&&(!exportTo||p.purchase_date<=exportTo)).map(p=>({Purchase:p.number,Supplier:p.supplier_name,Status:p.status,Date:p.purchase_date,Due:p.due_date,Currency:p.currency,Total:Number(p.total_minor)/100,Paid:Number(p.paid_minor)/100,Payment:p.payment_status}));const movementRows=inventoryMovements.map(m=>({Date:m.created_at,SKU:m.sku,Product:m.product_name,Type:m.movement_type,Change:m.quantity_delta,"Stock before":m.stock_before,"Stock after":m.stock_after,Reason:m.reason,"Reference type":m.reference_type,"Reference ID":m.reference_id}));const customerPaymentRows=customerReceipts.map(r=>({Receipt:r.receipt_number,Customer:r.customer_name,Date:r.received_at,Mode:r.payment_mode,Amount:Number(r.amount_minor)/100,Reference:r.reference}));const supplierPaymentRows=supplierPayments.map(r=>({Supplier:r.supplier_name,Date:r.paid_at,Mode:r.payment_mode,Amount:Number(r.amount_minor)/100,Reference:r.reference}));const outstanding=outstandingRows.map(r=>({Invoice:r.number,Customer:r.customer,Currency:r.currency,"Due date":r.due_at,Pending:Number(r.pending_minor)/100,Ageing:r.ageing_bucket}));const sheets:Record<string,Record<string,unknown>[]>=kind==="backup"?{Products:products,Customers:customers,Suppliers:suppliersExport,Invoices:invoiceRows,Purchases:purchaseRows,"Customer payments":customerPaymentRows,"Supplier payments":supplierPaymentRows,"Stock movements":movementRows}:{};let rows:Record<string,unknown>[]=[];
    if(kind!=="backup"){if(kind==="products"||kind==="stock")rows=products;if(kind==="customers")rows=customers;if(kind==="suppliers")rows=suppliersExport;if(kind==="sales"||kind==="invoices")rows=invoiceRows;if(kind==="purchases")rows=purchaseRows;if(kind==="stock-movements")rows=movementRows;if(kind==="outstanding")rows=outstanding;if(kind==="collections")rows=collectionReport.rows.map(r=>({Receipt:r.receipt_number,Customer:r.customer_name,Date:r.received_at,Mode:r.payment_mode,Amount:Number(r.amount_minor)/100,Allocated:Number(r.allocated_minor)/100,Advance:Number(r.advance_minor)/100,Reference:r.reference}));if(kind==="customer-payments")rows=customerPaymentRows;if(kind==="supplier-payments")rows=supplierPaymentRows;if(kind==="customer-ledger"&&customerLedger)rows=customerLedger.entries.map(r=>({Date:r.date,Entry:r.description,Debit:Number(r.debit_minor)/100,Credit:Number(r.credit_minor)/100,"Running balance":r.running_balance_minor/100}));sheets[kind]=rows;}
    const book=XLSX.utils.book_new();for(const [sheetName,sheetRows] of Object.entries(sheets))XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(sheetRows),sheetName.slice(0,31));XLSX.writeFile(book,`velrona-one-${kind}.xlsx`);const stamp=new Date().toISOString();setLastBackupAt(stamp);if(typeof window!=="undefined")localStorage.setItem(`velrona-one-last-export-${organization?.name||"workspace"}`,stamp);
  }
  async function downloadTemplate(type:string){const XLSX=await import("xlsx");const fields=importFields[type]||importFields.products;const sample:Record<string,unknown>={};for(const field of fields){if(type==="products"){sample[field.label]=({SKU:"DEMO-001",Barcode:"","Product name":"Sample product",Category:"General",Unit:"pcs","Selling price":100,"Cost price":60,"HSN code":"","GST %":18,"Reorder point":5,"Opening stock":25} as Record<string,unknown>)[field.label]??"";}else sample[field.label]=({"Customer name":"Sample customer","Supplier name":"Sample supplier",Phone:"+919876543210",Email:"sample@example.com",GSTIN:"",Address:"12 Sample Street",City:"Chennai",State:"Tamil Nadu","Postal code":"600001","Opening balance":0,"Credit days":15,"Credit limit":50000} as Record<string,unknown>)[field.label]??"";}const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([sample]),"Data");XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(fields.map(field=>({Column:field.label,Required:field.required?"Yes":"No",Instructions:field.instruction}))),"Instructions");XLSX.writeFile(book,`velrona-${type}-template.xlsx`);}
  async function loadTeam(){const query=new URLSearchParams();if(auditUserFilter)query.set("userId",auditUserFilter);if(auditActionFilter)query.set("action",auditActionFilter);if(auditFromFilter)query.set("from",auditFromFilter);if(auditToFilter)query.set("to",auditToFilter);const [members,invites,audit]=await Promise.all([api<WorkspaceMember[]>("/workspace/members"),api<WorkspaceInvite[]>("/workspace/invites"),api<{id:string;action:string;entity_type:string;actor_email:string|null;created_at:string;details:Record<string,unknown>}[]>(`/workspace/audit${query.size?`?${query}`:""}`)]);setWorkspaceMembers(members);setWorkspaceInvites(invites);setAuditEntries(audit);}
  async function inviteWorkspaceUser(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);try{const result=await api<{inviteLink:string}>("/workspace/invites","POST",{email:field(data,"email")||undefined,phoneE164:field(data,"phoneE164")||undefined,role:field(data,"role")});setInviteLink(result.inviteLink);await loadTeam();setMessage("Invitation created. Share the one-time link with the invited person.");}catch(error){setMessage(error instanceof Error?error.message:"Could not create invitation.");}}
  async function addTeamMember(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);try{await api("/workspace/members","POST",{email:field(data,"email"),role:field(data,"role")});event.currentTarget.reset();await loadTeam();setMessage("Workspace member role saved.");}catch(error){setMessage(error instanceof Error?error.message:"Could not add this member.");}}
  async function loadCoreReport(){setCoreReport(await api<CoreReport>("/finance/reports/core"));}
  async function loadReportBundle(){
    const params=`from=${reportFrom}&to=${reportTo}`;
    const [dashboard,sales,purchase,stock,gst,moneyReport,profitReport]=await Promise.all([
      api<ReportBundle>(`/reports/owner-dashboard?${params}`),
      api<ReportBundle>(`/reports/sales-register?${params}${reportCustomerFilter?`&customerId=${encodeURIComponent(reportCustomerFilter)}`:""}`),
      api<ReportBundle>(`/reports/purchase-register?${params}${reportSupplierFilter?`&supplierId=${encodeURIComponent(reportSupplierFilter)}`:""}`),
      api<ReportBundle>(`/reports/stock?${params}${reportProductFilter?`&productId=${encodeURIComponent(reportProductFilter)}`:""}${reportMovementFilter?`&type=${encodeURIComponent(reportMovementFilter)}`:""}`),
      api<ReportBundle>(`/reports/gst-summary?${params}`),
      api<ReportBundle>(`/reports/money?${params}`),
      permissions.canViewCost?api<ReportBundle>(`/reports/profit?${params}`).catch(()=>null):Promise.resolve(null),
    ]);
    setReportBundle({dashboard,sales,purchase,stock,gst,money:moneyReport,profit:profitReport});
  }
  async function exportReportSheet(name:string,rows:Record<string,unknown>[]){
    try {
      await api(`/exports/authorize?kind=${encodeURIComponent(name)}`);
      const XLSX=await import("xlsx");const book=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book,rows.length?XLSX.utils.json_to_sheet(rows):XLSX.utils.aoa_to_sheet([["No rows for this period"]]),name.slice(0,31));
      const append=(sheet:string,items:Record<string,unknown>[])=>XLSX.utils.book_append_sheet(book,items.length?XLSX.utils.json_to_sheet(items):XLSX.utils.aoa_to_sheet([["No rows for this period"]]),sheet.slice(0,31));
      if(name==="sales"&&reportBundle){append("By product",reportBundle.sales.byProduct||[]);append("By category",reportBundle.sales.byCategory||[]);append("By customer",reportBundle.sales.byCustomer||[]);append("Monthly",reportBundle.sales.monthly||[]);}
      if(name==="purchase-reports"&&reportBundle){append("By supplier",reportBundle.purchase.bySupplier||[]);append("By product",reportBundle.purchase.byProduct||[]);}
      if(name==="stock"&&reportBundle)append("Movements",reportBundle.stock.movements||[]);
      if(name==="gst"&&reportBundle){append("B2B B2C",reportBundle.gst.b2b_b2c||[]);append("Tax rates",reportBundle.gst.tax_rates||[]);}
      XLSX.writeFile(book,`velrona-${name}-${reportFrom}-to-${reportTo}.xlsx`);
    } catch(error) { setMessage(error instanceof Error?error.message:"Could not export this report."); }
  }
  function setReportRange(preset:string){
    setReportPreset(preset);const now=new Date();const day=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
    let start=new Date(now),end=new Date(now);
    if(preset==="yesterday"){start.setDate(start.getDate()-1);end=new Date(start);}
    else if(preset==="week"){start.setDate(start.getDate()-((start.getDay()+6)%7));}
    else if(preset==="month"){start=new Date(now.getFullYear(),now.getMonth(),1);}
    else if(preset==="last-month"){start=new Date(now.getFullYear(),now.getMonth()-1,1);end=new Date(now.getFullYear(),now.getMonth(),0);}
    else if(preset==="today"){}
    else return;
    setReportFrom(day(start));setReportTo(day(end));
  }
  async function loadCollectionReport(){setCollectionReport(await api<{rows:Record<string,unknown>[];by_mode:Record<string,number>;total_minor:number}>(`/finance/reports/collections?from=${collectionFrom}&to=${collectionTo}&paymentMode=${collectionMode}`));}
  async function updateMember(member:WorkspaceMember,field:"role"|"canViewCost"|"canDeleteInvoices"|"isActive",value:string|boolean){try{await api(`/workspace/members/${member.user_id}`,"PATCH",{[field]:value});await loadTeam();}catch(error){setMessage(error instanceof Error?error.message:"Could not update this member.");}}
  async function switchWorkspace(organizationId:string){try{const result=await api<{token:string}>("/auth/switch-workspace","POST",{organizationId});localStorage.setItem("velrona_token",result.token);localStorage.removeItem("velrona-one-current-branch");setSelectedBranchId("");setToken(result.token);setSelected(null);setSelectedModule(null);setTab("overview");setOnboardingStep("checking");setMessage("");}catch(error){setMessage(error instanceof Error?error.message:"Could not switch workspace.");}}
  async function acceptWorkspaceInvite(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget,data=new FormData(form);void run(async()=>{const result=await api<{token:string}>("/auth/accept-invite","POST",{token:inviteToken,email:field(data,"email"),phoneE164:field(data,"phoneE164")||undefined,password:field(data,"password")},"");localStorage.setItem("velrona_token",result.token);history.replaceState({},"",window.location.pathname);setInviteToken("");setToken(result.token);setOnboardingStep("checking");form.reset();});}

  function openModule(module: "billing" | "inventory", startTab?: Tab) {
    void run(async () => {
      await api("/auth/module", "POST", { module });
      setSelectedModule(module);
      setTab(startTab || (module === "inventory" ? "inventory" : "overview"));
      setOnboardingStep("app");
      setMessage("");
    });
  }
  function createSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;const data=new FormData(form);
    void run(async()=>{
      const opening=Number(field(data,"openingBalance")||"0");
      if(!Number.isFinite(opening)||opening<0||Math.round(opening*100)!==opening*100)throw new Error("Opening balance must be a non-negative amount with up to two decimals.");
      await api<Supplier>("/suppliers","POST",{name:field(data,"name"),contactPerson:field(data,"contactPerson")||undefined,
        phone:field(data,"phone")||undefined,email:field(data,"email")||undefined,gstin:field(data,"gstin").toUpperCase()||undefined,
        addressLine1:field(data,"addressLine1")||undefined,addressLine2:field(data,"addressLine2")||undefined,
        city:field(data,"city")||undefined,state:field(data,"state")||undefined,postalCode:field(data,"postalCode")||undefined,
        openingBalanceMinor:Math.round(opening*100),notes:field(data,"notes")||undefined});
      await refresh();form.reset();setMessage("Supplier added to this workspace.");
    });
  }
  function createParty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const kind = field(data, "kind") === "vendor" ? "vendor" : "customer";
      const openingBalance = Number(field(data, "openingBalance") || "0");
      if (!Number.isFinite(openingBalance) || openingBalance < 0 || Math.round(openingBalance * 100) !== openingBalance * 100)
        throw new Error("Opening balance must be a non-negative amount with up to two decimals.");
      await api<Party>("/parties", "POST", {
        kind,
        name: field(data, "name"),
        email: field(data, "email") || undefined,
        phoneE164: field(data, "phone") || undefined,
        gstin: field(data, "gstin").toUpperCase() || undefined,
        addressLine1: field(data, "addressLine1") || undefined,
        addressLine2: field(data, "addressLine2") || undefined,
        city: field(data, "city") || undefined,
        state: field(data, "state") || undefined,
        postalCode: field(data, "postalCode") || undefined,
        countryCode: field(data, "countryCode").toUpperCase() || "IN",
        whatsappOptIn: data.get("whatsappOptIn") === "on",
        creditDays: Number(field(data,"creditDays")||"0"),
        creditLimitMinor: Math.round(Number(field(data,"creditLimit")||"0")*100),
        ...(kind === "vendor" || openingBalance > 0 ? { openingBalanceMinor: Math.round(openingBalance * 100) } : {}),
      });
      await refresh();
      form.reset();
      setMessage(kind === "vendor" ? "Supplier added." : "Customer added.");
    });
  }
  function createPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget; const data=new FormData(form);
    void run(async()=>{
      const discount=Number(field(data,"discount")||"0");
      if(!Number.isFinite(discount)||discount<0||Math.round(discount*100)!==discount*100) throw new Error("Enter a valid purchase discount with up to two decimals.");
      const lines=data.getAll("purchaseProductId").map((productId,index)=>{
        const quantity=Number(data.getAll("purchaseQuantity")[index]);
        const rate=Number(data.getAll("purchaseRate")[index]);
        const lineDiscount=Number(data.getAll("purchaseLineDiscount")[index]||"0");
        const gst=Number(data.getAll("purchaseGst")[index]||"0");
        if(!productId||!Number.isSafeInteger(quantity)||quantity<1||!Number.isFinite(rate)||rate<0||Math.round(rate*100)!==rate*100||!Number.isFinite(lineDiscount)||lineDiscount<0||Math.round(lineDiscount*100)!==lineDiscount*100||!Number.isFinite(gst)||gst<0||gst>100) throw new Error(`Check purchase line ${index+1}: product, whole quantity, cost, discount and GST rate are required.`);
        return {productId:String(productId),quantity,unitPriceMinor:Math.round(rate*100),lineDiscountMinor:Math.round(lineDiscount*100),gstRateBps:Math.round(gst*100)};
      });
      const status=field(data,"status");
      const result=await api<{id:string;number:string;status:string}>("/purchases","POST",{supplierId:field(data,"supplierId"),number:field(data,"number"),supplierInvoiceNumber:field(data,"supplierInvoiceNumber")||undefined,purchaseDate:field(data,"purchaseDate"),dueDate:field(data,"dueDate")||undefined,status,currency:"INR",discountMinor:Math.round(discount*100),lines});
      await refresh(); form.reset(); setPurchaseLineCount(1); setMessage(result.status==="draft"?`Purchase ${result.number} saved as a draft. Stock has not changed.`:`Purchase ${result.number} confirmed. Stock increased through the purchase ledger.`);
    });
  }
  function createPurchaseProduct(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
    void run(async()=>{
      const sale=Number(field(data,"salePrice")||"0"),cost=Number(field(data,"costPrice")||"0"),gst=Number(field(data,"gstPercent")||"0");
      if(![sale,cost,gst].every(Number.isFinite)||sale<0||cost<0||gst<0||gst>100||Math.round(sale*100)!==sale*100||Math.round(cost*100)!==cost*100)throw new Error("Enter valid product prices and GST percentage.");
      await api("/inventory/products","POST",{sku:field(data,"sku").toUpperCase(),name:field(data,"productName"),category:field(data,"category")||undefined,unit:field(data,"unit")||"pcs",hsnCode:field(data,"hsnCode").toUpperCase()||undefined,gstRateBps:Math.round(gst*100),salePriceMinor:Math.round(sale*100),costPriceMinor:Math.round(cost*100)});
      await refresh();form.reset();setPurchaseInlineProduct(false);setMessage("Product added to the shared catalogue and is ready for this purchase.");
    });
  }
  function loadPurchase(id:string){setPurchaseEditing(false);void run(async()=>setPurchaseDetail(await api<PurchaseDetail>(`/purchases/${id}`)));}
  function confirmPurchase(id:string){void run(async()=>{await api(`/purchases/${id}/confirm`,"POST",{});await refresh();setPurchaseDetail(await api<PurchaseDetail>(`/purchases/${id}`));setMessage("Purchase confirmed and stock received.");});}
  function cancelPurchase(id:string){if(!window.confirm("Cancel this purchase and reverse its stock receipt?"))return;void run(async()=>{await api(`/purchases/${id}/cancel`,"POST",{});await refresh();setPurchaseDetail(await api<PurchaseDetail>(`/purchases/${id}`));setMessage("Purchase cancelled. Any stock receipt was reversed once.");});}
  function savePurchaseEdit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);if(!purchaseDetail)return;
    void run(async()=>{
      const lines=data.getAll("editPurchaseProductId").map((productId,index)=>({productId:String(productId),quantity:Number(data.getAll("editPurchaseQuantity")[index]),unitPriceMinor:Math.round(Number(data.getAll("editPurchaseRate")[index])*100),lineDiscountMinor:Math.round(Number(data.getAll("editPurchaseLineDiscount")[index]||"0")*100),gstRateBps:Math.round(Number(data.getAll("editPurchaseGst")[index])*100)}));
      await api(`/purchases/${purchaseDetail.id}`,"PATCH",{supplierId:field(data,"supplierId"),number:field(data,"number"),supplierInvoiceNumber:field(data,"supplierInvoiceNumber"),purchaseDate:field(data,"purchaseDate"),dueDate:field(data,"dueDate"),discountMinor:Math.round(Number(field(data,"discount")||"0")*100),currency:"INR",lines});
      await refresh();await loadPurchase(purchaseDetail.id);setMessage("Purchase updated. Stock adjustments were written to the ledger.");
    });
  }
  async function loadPurchaseReports(){setPurchaseReports(await api<PurchaseReports>(`/purchase-reports?from=${reportFrom}&to=${reportTo}`));}
  function createSupplierPayment(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
    void run(async()=>{const amount=Number(field(data,"amount"));if(!Number.isFinite(amount)||amount<=0||Math.round(amount*100)!==amount*100) throw new Error("Enter a positive supplier payment with up to two decimals.");
      await api("/supplier-payments","POST",{supplierId:field(data,"supplierId"),purchaseId:field(data,"purchaseId")||undefined,amountMinor:Math.round(amount*100),paymentMode:field(data,"paymentMode"),reference:field(data,"reference"),paidAt:field(data,"paidAt"),notes:field(data,"notes")||undefined});
      await refresh(); if(selectedSupplierId) setSupplierLedger(await api<SupplierLedger>(`/suppliers/${selectedSupplierId}/ledger`)); form.reset(); setMessage("Supplier payment recorded.");});
  }
  function saveSupplier(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);const supplier=supplierLedger?.supplier;if(!supplier)return;
    void run(async()=>{
      const opening=Number(field(data,"openingBalance")||"0");
      if(!Number.isFinite(opening)||opening<0||Math.round(opening*100)!==opening*100)throw new Error("Opening balance must be a non-negative amount with up to two decimals.");
      await api(`/suppliers/${supplier.id}`,"PATCH",{name:field(data,"name"),contactPerson:field(data,"contactPerson"),phone:field(data,"phone"),email:field(data,"email"),gstin:field(data,"gstin"),addressLine1:field(data,"addressLine1"),addressLine2:field(data,"addressLine2"),city:field(data,"city"),state:field(data,"state"),postalCode:field(data,"postalCode"),openingBalanceMinor:Math.round(opening*100),notes:field(data,"notes")});
      await refresh();setSupplierEditing(false);setSupplierLedger(await api<SupplierLedger>(`/suppliers/${supplier.id}/ledger`));setMessage("Supplier details updated.");
    });
  }
  function loadSupplierLedger(id:string){setSelectedSupplierId(id);setSupplierLedger(null);if(id)void run(async()=>setSupplierLedger(await api<SupplierLedger>(`/suppliers/${id}/ledger`)));}
  function loadCustomerLedger(id:string){setSelectedCustomerId(id);setCustomerLedger(null);if(id)void run(async()=>{const [ledger,history]=await Promise.all([api<CustomerLedger>(`/customers/${id}/ledger`),api<Record<string,unknown>[]>(`/finance/payment-reminders?customerId=${id}`)]);setCustomerLedger(ledger);setReminderHistory(history);});}
  function collectCustomerPayment(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
    void run(async()=>{const allocations=data.getAll("allocationInvoiceId").map((invoiceId,index)=>({invoiceId:String(invoiceId),amountMinor:Math.round(Number(data.getAll("allocationAmount")[index]||"0")*100)})).filter((item)=>item.amountMinor>0);
      const amount=Number(field(data,"amount"));if(!Number.isFinite(amount)||amount<=0||Math.round(amount*100)!==amount*100)throw new Error("Enter a positive payment amount with up to two decimals.");const amountMinor=Math.round(amount*100);if(allocations.reduce((sum,item)=>sum+item.amountMinor,0)>amountMinor)throw new Error("Invoice allocations cannot exceed the collected amount.");
      await api("/finance/customer-receipts","POST",{customerId:field(data,"customerId"),receiptNumber:field(data,"receiptNumber"),amountMinor,paymentMode:field(data,"paymentMode"),reference:field(data,"reference")||"On account",receivedAt:field(data,"receivedAt"),notes:field(data,"notes")||undefined,allocations});
      await refresh();loadCustomerLedger(field(data,"customerId"));form.reset();setMessage(allocations.length?"Customer collection saved; any remainder is an advance.":"Customer advance saved on account.");});
  }
  async function deleteCustomerReceipt(id:string){if(!window.confirm("Delete this receipt and recalculate its invoice balances?"))return;await api(`/finance/customer-receipts/${id}`,"DELETE");await refresh();if(selectedCustomerId)loadCustomerLedger(selectedCustomerId);setMessage("Receipt deleted and invoice balances recalculated.");}
  async function editCustomerReceipt(receipt:CustomerLedger["receipts"][number]){const current=(Number(receipt.amount_minor)/100).toFixed(2);const value=window.prompt("Receipt total (₹). The amount must cover its allocations.",current);if(value===null)return;const amount=Number(value);if(!Number.isFinite(amount)||amount<=0||Math.round(amount*100)!==amount*100){setMessage("Enter a positive amount with up to two decimals.");return;}await api(`/finance/customer-receipts/${receipt.id}`,"PATCH",{amountMinor:Math.round(amount*100),paymentMode:receipt.payment_mode,reference:receipt.reference,receivedAt:receipt.received_at.slice(0,10),notes:receipt.notes||"",allocations:receipt.allocations.map(a=>({invoiceId:a.invoice_id,amountMinor:Number(a.amount_minor)}))});await refresh();if(selectedCustomerId)loadCustomerLedger(selectedCustomerId);setMessage("Receipt updated.");}
  async function allocateCustomerAdvance(receipt:CustomerLedger["receipts"][number]){if(!customerLedger)return;const pending=customerLedger.invoices.filter(i=>Number(i.pending_minor)>0);if(!pending.length){setMessage("There are no pending invoices to allocate this advance to.");return;}const choice=window.prompt(`Enter an invoice number to allocate to:\n${pending.map(i=>i.number).join(", ")}`);if(!choice)return;const invoice=pending.find(i=>i.number.toLowerCase()===choice.trim().toLowerCase());if(!invoice){setMessage("That invoice is not open for this customer.");return;}const remaining=Number(receipt.advance_minor);if(remaining<=0){setMessage("This receipt has no unallocated advance.");return;}const value=window.prompt(`Amount to allocate (up to ₹${(Math.min(remaining,Number(invoice.pending_minor))/100).toFixed(2)}):`,(Math.min(remaining,Number(invoice.pending_minor))/100).toFixed(2));if(value===null)return;const amount=Number(value);const minor=Math.round(amount*100);if(!Number.isFinite(amount)||minor<=0||minor>remaining||minor>Number(invoice.pending_minor)){setMessage("Allocation must fit both the receipt advance and invoice balance.");return;}await api(`/finance/customer-receipts/${receipt.id}`,"PATCH",{amountMinor:Number(receipt.amount_minor),paymentMode:receipt.payment_mode,reference:receipt.reference,receivedAt:receipt.received_at.slice(0,10),notes:receipt.notes||"",allocations:[...receipt.allocations.map(a=>({invoiceId:a.invoice_id,amountMinor:Number(a.amount_minor)})),{invoiceId:invoice.id,amountMinor:minor}]});await refresh();loadCustomerLedger(selectedCustomerId);setMessage("Customer advance allocated to the invoice.");}
  async function makeReminder(customerId:string,invoiceId:string){const result=await api<{url:string}>(`/customers/${customerId}/invoices/${invoiceId}/reminder-link`,"POST",{});window.open(result.url,"_blank","noopener,noreferrer");setReminderHistory(await api<Record<string,unknown>[]>(`/finance/payment-reminders?customerId=${customerId}`));}
  async function updateCustomerCredit(customerId:string,form:HTMLFormElement){const data=new FormData(form);const creditDays=Number(field(data,"creditDays")),creditLimit=Number(field(data,"creditLimit"));if(!Number.isInteger(creditDays)||creditDays<0||creditDays>365||!Number.isFinite(creditLimit)||creditLimit<0||Math.round(creditLimit*100)!==creditLimit*100)throw new Error("Enter credit days from 0 to 365 and a non-negative limit with two decimals.");await api(`/parties/${customerId}`,"PATCH",{creditDays,creditLimitMinor:Math.round(creditLimit*100)});await refresh();loadCustomerLedger(customerId);setMessage("Customer credit settings updated.");}
  function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await api("/finance/accounts", "POST", {
        code: field(data, "code"),
        name: field(data, "name"),
        type: field(data, "type"),
      });
      await refresh();
      form.reset();
      setMessage("Account added.");
    });
  }
  function createInventoryProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const priceMinor = (name: string, label: string) => {
        const value = field(data, name);
        const amount = value ? Number(value) : 0;
        if (
          !Number.isFinite(amount) ||
          amount < 0 ||
          Math.abs(Math.round(amount * 100) - amount * 100) > 1e-7
        )
          throw new Error(`${label} must be a non-negative amount with up to two decimals.`);
        return Math.round(amount * 100);
      };
      const reorderLevel = Number(field(data, "reorderLevel") || "0");
      const openingStock = Number(field(data, "openingStock") || "0");
      const gstPercent = Number(field(data, "gstPercent") || "0");
      if (
        !Number.isSafeInteger(reorderLevel) ||
        reorderLevel < 0 ||
        (!productEditing && (!Number.isSafeInteger(openingStock) || openingStock < 0)) ||
        !Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 100 ||
        Math.abs(Math.round(gstPercent * 100) - gstPercent * 100) > 1e-7
      )
        throw new Error("Reorder point and opening stock must be whole numbers. GST must be between 0 and 100 with up to two decimals.");
      const productPayload = {
        sku: field(data, "sku").toUpperCase(),
        barcode: field(data, "barcode") || undefined,
        name: field(data, "productName"),
        category: field(data, "category") || null,
        hsnCode: field(data, "hsnCode").toUpperCase() || null,
        gstRateBps: Math.round(gstPercent * 100),
        unit: field(data, "unit") || "pcs",
        salePriceMinor: priceMinor("salePrice", "Selling price"),
        ...(permissions.canViewCost ? { costPriceMinor: priceMinor("costPrice", "Cost price") } : {}),
        reorderLevel,
        ...(productEditing ? { isActive: data.get("isActive") === "on" } : { openingStock }),
      };
      if (productEditing)
        await api<InventoryProduct>(`/inventory/products/${productEditing.id}`, "PATCH", productPayload);
      else
        await api<InventoryProduct>("/inventory/products", "POST", productPayload);
      await refresh();
      form.reset();
      setShowProductForm(false);
      setMessage(productEditing ? "Product updated and shared with Billing." : "Product added and shared with Billing.");
      setProductEditing(null);
    });
  }
  function recordInventoryMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const productId = field(data, "productId");
      const quantity = Number(field(data, "quantity"));
      if (!productId || !Number.isSafeInteger(quantity) || quantity < 1)
        throw new Error("Choose a product and enter a positive whole quantity.");
      await api(`/inventory/products/${productId}/movements`, "POST", {
        direction: field(data, "direction"),
        movementType: field(data, "movementType"),
        quantity,
        reason: field(data, "reason"),
      });
      await refresh();
      form.reset();
      setMessage("Stock movement recorded.");
    });
  }
  function setAllowNegativeStock(allowNegativeStock: boolean) {
    void run(async () => {
      const result = await api<InventorySettings>("/inventory/settings", "PATCH", { allowNegativeStock });
      setInventorySettings(result);
      setMessage(allowNegativeStock ? "Negative stock is allowed for this workspace." : "Negative stock is blocked for this workspace.");
    });
  }
  function loadSampleData() {
    void run(async () => {
      const result = await api<{ loaded: boolean; message: string }>("/inventory/sample-data", "POST", {});
      await refresh();
      setMessage(result.message);
    });
  }
  function removeSampleData() {
    if (!window.confirm("Remove unused Velrona sample products and their sample stock history?")) return;
    void run(async () => {
      const result = await api<{ removed: number; message: string }>("/inventory/sample-data/remove", "POST", {});
      await refresh();
      setMessage(result.message);
    });
  }
  function createInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const discountValue = field(data, "discount");
      const discount = discountValue ? Number(discountValue) : 0;
      if (
        !Number.isFinite(discount) ||
        discount < 0 ||
        Math.abs(Math.round(discount * 100) - discount * 100) > 1e-7
      ) {
        throw new Error("Enter a discount with up to two decimal places.");
      }
      const lines = data.getAll("description").map((description, index) => {
        const quantity = Number(data.getAll("quantity")[index]);
        const price = Number(data.getAll("price")[index]);
        const gstPercent = Number(data.getAll("gstPercent")[index] || 0);
        const hsnCode = String(data.getAll("hsnCode")[index] || "").trim().toUpperCase();
        if (
          !String(description).trim() ||
          !Number.isSafeInteger(quantity) ||
          quantity < 1 ||
          !Number.isFinite(price) ||
          price <= 0 ||
          Math.abs(Math.round(price * 100) - price * 100) > 1e-7 ||
          !Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 100 ||
          (hsnCode && !/^[A-Z0-9-]{2,20}$/.test(hsnCode))
        ) {
          throw new Error(
            `Check line item ${index + 1}: enter a description, a positive whole quantity, and a price with up to two decimals.`,
          );
        }
        return {
          description: String(description).trim(),
          quantity,
          unitPriceMinor: Math.round(price * 100),
          productId: String(data.getAll("productId")[index] || "") || null,
          hsnCode: hsnCode || null,
          gstRateBps: Math.round(gstPercent * 100),
        };
      });
      let customerId = field(data, "customerId");
      if (customerId === "new") {
        const customerName = field(data, "newCustomerName");
        if (!customerName) throw new Error("Enter the new customer's name.");
        const customer = await api<Party>("/parties", "POST", {
          kind: "customer",
          name: customerName,
          email: field(data, "newCustomerEmail") || undefined,
          phoneE164: field(data, "newCustomerPhone") || undefined,
          gstin: field(data, "newCustomerGstin").toUpperCase() || undefined,
          addressLine1: field(data, "newCustomerAddress") || undefined,
          city: field(data, "newCustomerCity") || undefined,
          state: field(data, "newCustomerState") || undefined,
          postalCode: field(data, "newCustomerPostalCode") || undefined,
          countryCode: field(data, "newCustomerCountry").toUpperCase() || "IN",
          whatsappOptIn: data.get("newCustomerWhatsappOptIn") === "on",
        });
        customerId = customer.id;
      }
      const created = await api<{ id: string;creditWarnings?:string[] }>("/finance/invoices", "POST", {
        customerId,
        number: field(data, "number"),
        currency: field(data, "currency"),
        dueAt: field(data, "dueAt") || undefined,
        billingPeriod: field(data, "billingPeriod") || undefined,
        sacCode: field(data, "sacCode").toUpperCase() || undefined,
        reverseCharge: data.get("reverseCharge") === "on",
        discountMinor: Math.round(discount * 100),
        lines,
      });
      await refresh();
      await openInvoice(created.id);
      if(created.creditWarnings?.length)setMessage(`Credit control: ${created.creditWarnings.join(" ")}`);
      form.reset();
      setShowInlineCustomer(false);
      setInvoiceLineCount(1);
      setMessage("Draft invoice created.");
    });
  }
  function createRecurring(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const price = Number(field(data, "price"));
      const discount = Number(field(data, "discount") || "0");
      const cgst = Number(field(data, "cgstPercent") || "0");
      const sgst = Number(field(data, "sgstPercent") || "0");
      const igst = Number(field(data, "igstPercent") || "0");
      if (
        ![price, discount, cgst, sgst, igst].every(Number.isFinite) ||
        price <= 0 ||
        discount < 0
      )
        throw new Error("Enter valid recurring invoice amounts and tax rates.");
      const created = await api<RecurringInvoice>(
        "/finance/recurring",
        "POST",
        {
          customerId: field(data, "customerId"),
          name: field(data, "name"),
          frequency: field(data, "frequency"),
          nextInvoiceDate: field(data, "nextInvoiceDate"),
          dueDays: Number(field(data, "dueDays")),
          invoiceNumberPrefix: field(data, "prefix"),
          currency: field(data, "currency"),
          discountMinor: Math.round(discount * 100),
          cgstRateBps: igst > 0 ? 0 : Math.round(cgst * 100),
          sgstRateBps: igst > 0 ? 0 : Math.round(sgst * 100),
          igstRateBps: Math.round(igst * 100),
          lines: [
            {
              description: field(data, "description"),
              quantity: Number(field(data, "quantity")),
              unitPriceMinor: Math.round(price * 100),
            },
          ],
        },
      );
      await refresh();
      form.reset();
      setMessage(`Recurring schedule “${created.name}” saved.`);
    });
  }
  function createCreditNote(
    event: FormEvent<HTMLFormElement>,
    invoice: Detail,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const amount = Number(field(data, "creditAmount"));
      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        Math.round(amount * 100) !== amount * 100
      )
        throw new Error(
          "Enter a positive credit amount with at most two decimals.",
        );
      await api(`/finance/invoices/${invoice.id}/credit-notes`, "POST", {
        number: field(data, "creditNumber"),
        reason: field(data, "creditReason"),
        amountMinor: Math.round(amount * 100),
      });
      await refresh();
      await openInvoice(invoice.id);
      form.reset();
      setMessage("Credit note issued.");
    });
  }
  async function loadGstReport() {
    const rows = await api<GstReportRow[]>(
      `/finance/reports/gst?from=${reportFrom}&to=${reportTo}`,
    );
    setGstRows(rows);
  }
  function connectShopWhatsApp() {
    void run(async () => {
      const appId = process.env.NEXT_PUBLIC_META_APP_ID;
      const configId = process.env.NEXT_PUBLIC_META_CONFIG_ID;
      if (!appId || !configId)
        throw new Error(
          "Set NEXT_PUBLIC_META_APP_ID and NEXT_PUBLIC_META_CONFIG_ID in the web deployment first.",
        );
      if (!window.FB) {
        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(
            () =>
              reject(
                new Error(
                  "Meta signup SDK did not load. Check the app ID and network.",
                ),
              ),
            15000,
          );
          window.fbAsyncInit = () => {
            window.clearTimeout(timeout);
            window.FB?.init({
              appId,
              cookie: true,
              xfbml: false,
              version:
                process.env.NEXT_PUBLIC_WHATSAPP_GRAPH_API_VERSION || "v23.0",
            });
            resolve();
          };
          const script = document.createElement("script");
          script.async = true;
          script.defer = true;
          script.crossOrigin = "anonymous";
          script.src = "https://connect.facebook.net/en_US/sdk.js";
          script.onerror = () => {
            window.clearTimeout(timeout);
            reject(new Error("Could not load Meta signup SDK."));
          };
          document.head.appendChild(script);
        });
      }
      if (!window.FB) throw new Error("Meta signup SDK is unavailable.");
      const result = await new Promise<{
        code: string;
        wabaId: string;
        phoneNumberId: string;
        businessId?: string;
      }>((resolve, reject) => {
        let code: string | undefined;
        let signup:
          | { waba_id?: string; phone_number_id?: string; business_id?: string }
          | undefined;
        let settled = false;
        const cleanup = () => {
          settled = true;
          window.clearTimeout(timeout);
          window.removeEventListener("message", onMessage);
        };
        const finish = () => {
          if (settled || !code || !signup?.waba_id || !signup.phone_number_id)
            return;
          cleanup();
          resolve({
            code,
            wabaId: signup.waba_id,
            phoneNumberId: signup.phone_number_id,
            businessId: signup.business_id,
          });
        };
        const onMessage = (event: MessageEvent) => {
          if (
            !["https://www.facebook.com", "https://web.facebook.com"].includes(
              event.origin,
            ) ||
            event.data?.type !== "WA_EMBEDDED_SIGNUP"
          )
            return;
          if (event.data.event === "FINISH") {
            signup = event.data.data;
            finish();
          }
          if (event.data.event === "CANCEL" || event.data.event === "ERROR") {
            cleanup();
            reject(
              new Error(
                "WhatsApp Business signup was cancelled or could not finish.",
              ),
            );
          }
        };
        const timeout = window.setTimeout(() => {
          cleanup();
          reject(new Error("Meta signup timed out. Please try again."));
        }, 180000);
        window.addEventListener("message", onMessage);
        window.FB!.login(
          (response) => {
            code = response.authResponse?.code;
            if (!code) {
              cleanup();
              reject(new Error("Meta did not return an authorization code."));
              return;
            }
            finish();
          },
          {
            config_id: configId,
            response_type: "code",
            override_default_response_type: true,
            extras: {
              setup: {},
              featureType: "whatsapp_business_app_onboarding",
              sessionInfoVersion: "3",
            },
          },
        );
      });
      await api("/finance/whatsapp/connect", "POST", result);
      await refresh();
      setMessage("This company’s WhatsApp Business number is connected.");
    });
  }
  function disconnectShopWhatsApp() {
    if (!window.confirm("Disconnect this company’s WhatsApp Business number?"))
      return;
    void run(async () => {
      try {
        await api("/finance/whatsapp/disconnect", "POST", {});
        await refresh();
        setMessage(
          "Company WhatsApp connection removed and Meta permissions revoked.",
        );
      } catch (error) {
        await refresh();
        throw error;
      }
    });
  }
  function suspendOrganization(item: PlatformOrganization) {
    if (
      !window.confirm(
        `Suspend ${item.trade_name || item.name}? This immediately blocks ERP access and WhatsApp sends, then asks Meta to revoke its WhatsApp permissions.`,
      )
    )
      return;
    void run(async () => {
      const result = await api<{
        metaRevoked: boolean;
        revocationError: string | null;
      }>(`/platform/organizations/${item.id}/suspend`, "POST", {});
      await refresh();
      setMessage(
        result.metaRevoked
          ? `${item.name} suspended and Meta access revoked.`
          : `${item.name} suspended. Meta revocation still needs attention: ${result.revocationError}`,
      );
    });
  }
  function reactivateOrganization(item: PlatformOrganization) {
    const expiresOn = licenseDates[item.id];
    if (!expiresOn) {
      setMessage("Choose a license expiry date first.");
      return;
    }
    if (
      !window.confirm(
        `Restore ERP access for ${item.trade_name || item.name} through ${expiresOn}?`,
      )
    )
      return;
    void run(async () => {
      await api(`/platform/organizations/${item.id}/reactivate`, "POST", {
        expiresOn,
      });
      await refresh();
      setMessage(
        `${item.name} access restored through ${expiresOn}. The shop will need to reconnect WhatsApp if its Meta access was revoked.`,
      );
    });
  }
  function revokeOrganizationWhatsApp(item: PlatformOrganization) {
    if (
      !window.confirm(
        `Disable WhatsApp for ${item.trade_name || item.name} and ask Meta to revoke its permissions?`,
      )
    )
      return;
    void run(async () => {
      const result = await api<{
        metaRevoked: boolean;
        revocationError: string | null;
      }>(`/platform/organizations/${item.id}/revoke-whatsapp`, "POST", {});
      await refresh();
      setMessage(
        result.metaRevoked
          ? `${item.name} WhatsApp access revoked.`
          : `WhatsApp was disabled at Velrona, but Meta revocation needs attention: ${result.revocationError}`,
      );
    });
  }
  function updatePlatformModuleStatus(
    module: "billing" | "inventory",
    status: "operational" | "down",
  ) {
    const label = module === "billing" ? "Billing & invoicing" : "Inventory & stock";
    void run(async () => {
      const result = await api<PlatformModuleStatus>(
        `/platform/status/${module}`,
        "POST",
        {
          status,
          message: status === "down" ? platformStatusMessages[module] : undefined,
        },
      );
      setPlatformModuleStatuses((current) => [
        ...current.filter((item) => item.module_key !== module),
        result,
      ]);
      setPlatformStatusMessages((current) => ({ ...current, [module]: "" }));
      setMessage(
        status === "down"
          ? `${label} is now marked as down.`
          : `${label} is marked operational again.`,
      );
    });
  }
  function downloadGstCsv() {
    const columns: (keyof GstReportRow)[] = [
      "document_type",
      "number",
      "customer",
      "customer_gstin",
      "invoice_date",
      "currency",
      "sac_code",
      "taxable_minor",
      "cgst_minor",
      "sgst_minor",
      "igst_minor",
      "total_minor",
      "status",
      "reverse_charge",
    ];
    const csv = [
      columns.join(","),
      ...gstRows.map((row) =>
        columns
          .map(
            (key) => `"${String(row[key] ?? "invoice").replaceAll('"', '""')}"`,
          )
          .join(","),
      ),
    ].join("\r\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `velrona-gst-sales-${reportFrom}-${reportTo}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  function emailInvoice(invoice: Detail) {
    const subject = encodeURIComponent(
      `Invoice ${invoice.number} from ${organization?.trade_name || organization?.name || "Velrona One"}`,
    );
    const body = encodeURIComponent(
      `Hello ${invoice.customer_name},\n\nPlease find invoice ${invoice.number} for ${money(invoice.total_minor, invoice.currency)}.\nDue date: ${invoiceDueLabel(invoice.due_at)}.\n\nDownload the invoice PDF from Velrona One and attach it before sending this email.\n\nRegards,\n${organization?.trade_name || organization?.name || ""}`,
    );
    window.location.href = `mailto:${encodeURIComponent(invoice.customer_email || "")}?subject=${subject}&body=${body}`;
  }
  async function openInvoice(id: string) {
    const [invoice, whatsappMessages] = await Promise.all([
      api<Omit<Detail, "whatsappMessages">>(`/finance/invoices/${id}`),
      api<WhatsAppHistory[]>(`/finance/invoices/${id}/whatsapp`).catch(
        () => [],
      ),
    ]);
    setSelected({ ...invoice, whatsappMessages });
    setInvoiceEditMode(false);
  }
  function issueInvoice(id: string) {
    void run(async () => {
      await api(`/finance/invoices/${id}/issue`, "POST");
      await refresh();
      await openInvoice(id);
      setMessage("Invoice issued.");
    });
  }
  function updateInvoiceLines(event: FormEvent<HTMLFormElement>, invoice: Detail) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const lines = invoice.lines.map((line, index) => {
        const quantity = Number(data.getAll("editQuantity")[index]);
        const price = Number(data.getAll("editPrice")[index]);
        const description = String(data.getAll("editDescription")[index] || "").trim();
        if (!description || !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isFinite(price) || price < 0 || Math.round(price * 100) !== price * 100)
          throw new Error(`Check invoice line ${index + 1}: enter a description, positive whole quantity, and price with up to two decimals.`);
        return { description, quantity, unitPriceMinor: Math.round(price * 100), productId: line.product_id };
      });
      await api(`/finance/invoices/${invoice.id}`, "PATCH", { lines });
      await refresh();
      await openInvoice(invoice.id);
      setInvoiceEditMode(false);
      setMessage(invoice.status === "draft" ? "Draft invoice updated." : "Invoice updated and stock ledger adjusted.");
    });
  }
  function cancelInvoice(id: string) {
    if (!window.confirm("Cancel this invoice? Issued product quantities will be returned to stock.")) return;
    void run(async () => {
      const result = await api<{ alreadyCancelled: boolean }>(`/finance/invoices/${id}/cancel`, "POST", {});
      await refresh();
      await openInvoice(id);
      setMessage(result.alreadyCancelled ? "This invoice was already cancelled." : "Invoice cancelled and stock returned.");
    });
  }
  function createInvoiceShareLink(invoice: Detail) {
    void run(async () => {
      const result = await api<{ url: string }>(`/finance/invoices/${invoice.id}/share-link`, "POST", {});
      setSharedInvoiceUrl(result.url);
      setMessage(`Secure invoice link created for ${invoice.number}. It expires in 30 days.`);
    });
  }
  function sendWhatsApp(
    id: string,
    type: "invoice" | "reminder" | "receipt",
    paymentId?: string,
  ) {
    void run(async () => {
      await api(
        `/finance/invoices/${id}/whatsapp/${type}`,
        "POST",
        paymentId ? { paymentId } : {},
      );
      await refresh();
      await openInvoice(id);
      setMessage(
        `WhatsApp ${type} message accepted by Meta. Delivery status updates require webhooks.`,
      );
    });
  }
  function recordPayment(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const amount = Number(field(data, "amount"));
      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        Math.round(amount * 100) !== amount * 100
      )
        throw new Error("Enter a positive amount with at most two decimals.");
      await api(`/finance/invoices/${id}/payments`, "POST", {
        amountMinor: Math.round(amount * 100),
        reference: field(data, "reference"),
        paymentMode: field(data, "paymentMode"),
      });
      await refresh();
      await openInvoice(id);
      form.reset();
      setMessage("Payment recorded.");
    });
  }

  const billingModuleStatus = platformModuleStatuses.find(
    (item) => item.module_key === "billing",
  );
  const inventoryModuleStatus = platformModuleStatuses.find(
    (item) => item.module_key === "inventory",
  );
  const statusBadgeText = (status?: PlatformModuleStatus) =>
    status?.status === "down"
      ? "DOWNTIME"
      : status?.status === "operational"
        ? "READY TO USE"
        : platformStatusUnavailable || platformStatusChecked
          ? "STATUS UNAVAILABLE"
          : "CHECKING STATUS";
  const configuredSupportNumber=(process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP_NUMBER||"").replace(/\D/g,"");
  const supportHref=configuredSupportNumber?`https://wa.me/${configuredSupportNumber}?text=${encodeURIComponent(`Hello Velrona One support, I need help with ${organization?.trade_name||organization?.name||"my workspace"}.`)}`:"";

  if (!ready) return <main className="loading">Loading Velrona One…</main>;
  if (!token && inviteToken) return <main className="auth-page"><div className="auth-card"><img className="auth-logo-image" src="/velrona-one-logo.png" alt="Velrona One"/><p className="eyebrow">WORKSPACE INVITATION</p><h1>Join a Velrona One workspace</h1><p className="muted">Use the invited email address and create a password to activate your workspace access.</p><form className="stack-form" onSubmit={acceptWorkspaceInvite}><label>Email<input name="email" type="email" autoComplete="email" required/></label><label>Phone (if invited by phone)<input name="phoneE164" type="tel" placeholder="+919876543210"/></label><label>Create password<input name="password" type="password" autoComplete="new-password" minLength={12} required/></label><button className="primary" disabled={busy}>Accept invitation</button></form>{message&&<div className="notice error">{message}</div>}</div></main>;
  if (!token)
    if (!showAuth)
      return (
        <ProductLanding
          onCreateWorkspace={() => {
            setAuthMode("register");
            setMessage("");
            setShowAuth(true);
          }}
          onSignIn={() => {
            setAuthMode("login");
            setMessage("");
            setShowAuth(true);
          }}
        />
      );
  if (!token)
    return (
      <main className="auth-page">
        <button
          className="auth-return"
          onClick={() => {
            setShowAuth(false);
            setMessage("");
          }}
        >
          ← Back to Velrona One overview
        </button>
        <div className="auth-brand">
          <img className="auth-logo-image" src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
          <h1>
            One place to run
            <br />
            <em>your business.</em>
          </h1>
          <p>Welcome to Velrona One, your unified ERP workspace.</p>
          <div className="auth-decoration">
            <span>Billing</span>
            <span>Invoices</span>
            <span>Payments</span>
            <span>Customers</span>
          </div>
        </div>
        <section className="auth-card">
          <div className="brand-mobile">Velrona One</div>
          <p className="eyebrow">GET STARTED</p>
          <h2>
            {authMode === "register" ? "Set up your billing workspace" : authMode === "forgot" ? "Reset your password" : authMode === "reset" ? "Choose a new password" : "Welcome back"}
          </h2>
          <p className="muted">
            {authMode === "register" ? "Start your 14-day trial. Add your registered business details for invoices." : authMode === "forgot" ? "If an account matches your email, we’ll send a secure reset link." : authMode === "reset" ? "Set a password with at least 12 characters. Existing sessions will be signed out." : "Sign in to continue managing your business."}
          </p>
          <form onSubmit={authenticate}>
            {authMode === "register" && (
              <section className="company-setup-fields">
                <div className="setup-section-heading">
                  <strong>Company billing profile</strong>
                  <span>These details appear on invoices you issue.</span>
                </div>
                <label className="setup-full">
                  Legal company name
                  <input
                    name="organizationName"
                    placeholder="As registered on tax documents"
                    maxLength={160}
                    required
                  />
                </label>
                <label className="setup-full">
                  Trading name <span className="field-optional">Optional</span>
                  <input
                    name="tradeName"
                    placeholder="If different from the legal name"
                    maxLength={160}
                  />
                </label>
                <label>
                  GSTIN / tax registration number
                  <input
                    name="gstin"
                    placeholder={
                      registrationCountry === "IN"
                        ? "15 character GSTIN"
                        : "Tax registration number"
                    }
                    maxLength={30}
                    required={registrationCountry === "IN" && !gstNotRegistered}
                    autoCapitalize="characters"
                  />
                </label>
                <label>
                  PAN <span className="field-optional">Optional</span>
                  <input
                    name="pan"
                    placeholder="10 character PAN"
                    maxLength={10}
                    autoCapitalize="characters"
                  />
                </label>
                {registrationCountry === "IN" && (
                  <label className="setup-consent setup-full">
                    <input
                      name="gstNotRegistered"
                      type="checkbox"
                      checked={gstNotRegistered}
                      onChange={(event) =>
                        setGstNotRegistered(event.target.checked)
                      }
                    />
                    <span>My business is not registered for GST</span>
                  </label>
                )}
                <label className="setup-full">
                  Registered business address
                  <input
                    name="addressLine1"
                    placeholder="Building, street, and area"
                    maxLength={200}
                    required
                  />
                </label>
                <label className="setup-full">
                  Address line 2{" "}
                  <span className="field-optional">Optional</span>
                  <input
                    name="addressLine2"
                    placeholder="Suite, floor, or landmark"
                    maxLength={200}
                  />
                </label>
                <label>
                  City
                  <input name="city" maxLength={100} required />
                </label>
                <label>
                  State / region
                  <input name="state" maxLength={100} required />
                </label>
                <label>
                  Postal code
                  <input name="postalCode" maxLength={20} required />
                </label>
                <label>
                  Country
                  <select
                    name="countryCode"
                    value={registrationCountry}
                    onChange={(event) =>
                      setRegistrationCountry(event.target.value)
                    }
                  >
                    <option value="IN">India</option>
                    <option value="US">United States</option>
                    <option value="GB">United Kingdom</option>
                    <option value="AE">United Arab Emirates</option>
                    <option value="SG">Singapore</option>
                    <option value="AU">Australia</option>
                  </select>
                </label>
                <label>
                  Business phone{" "}
                  <span className="field-optional">Optional</span>
                  <input
                    name="phoneE164"
                    type="tel"
                    placeholder="+919876543210"
                    pattern="\+[1-9][0-9]{7,14}"
                  />
                </label>
                <label>
                  Billing email{" "}
                  <span className="field-optional">Defaults to work email</span>
                  <input
                    name="billingEmail"
                    type="email"
                    placeholder="accounts@company.com"
                  />
                </label>
              </section>
            )}
            {authMode !== "reset" && <label>
              Work email
              <input
                name="email"
                type="email"
                placeholder="you@company.com"
                required
              />
            </label>}
            {(authMode === "register" || authMode === "login" || authMode === "reset") && <label>
              Password
              <input
                name="password"
                type="password"
                minLength={authMode === "register" || authMode === "reset" ? 12 : 1}
                placeholder="At least 12 characters"
                required
              />
            </label>}
            {authMode === "reset" && <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} required /></label>}
            <button className="primary wide" disabled={busy}>
              {authMode === "register" ? "Create workspace" : authMode === "forgot" ? "Send reset link" : authMode === "reset" ? "Update password" : "Sign in"}{" "}
              <span>→</span>
            </button>
          </form>
          {message && <div className="notice error">{message}</div>}
          {authMode === "login" && <button className="auth-forgot-link" type="button" onClick={() => {setAuthMode("forgot");setMessage("");}}>Forgot password?</button>}
          {(authMode === "login" || authMode === "register") && <p className="switch">
            {authMode === "register"
              ? "Already have a workspace?"
              : "New to Velrona One?"}{" "}
            <button
              onClick={() => {
                setAuthMode(authMode === "register" ? "login" : "register");
                setMessage("");
              }}
            >
              {authMode === "register" ? "Sign in" : "Create one"}
            </button>
          </p>}
          {authMode === "register" && <nav className="auth-legal-links" aria-label="Signup terms and policies"><a href="/terms">Terms of Service</a><a href="/privacy">Privacy Policy</a><a href="/refund-policy">Refund &amp; Cancellation</a><a href="/contact">Contact</a></nav>}
          {(authMode === "forgot" || authMode === "reset") && <button className="auth-forgot-link" type="button" onClick={() => {setAuthMode("login");setAuthResetToken("");setMessage("");history.replaceState({},"",window.location.pathname);}}>Back to sign in</button>}
        </section>
      </main>
    );

  if (token && onboardingStep === "checking")
    return <main className="loading">Loading your Velrona One workspace…</main>;

  if (token && onboardingStep === "business")
    return (
      <main className="onboarding-page">
        <header className="onboarding-header">
          <img src="/velrona-one-logo.png" alt="Velrona One" />
          <button className="onboarding-link" onClick={signOut}>Sign out</button>
        </header>
        <section className="onboarding-card onboarding-business-card">
          <p className="eyebrow">STEP 1 OF 2 · BUSINESS PROFILE</p>
          <h1>Set up your business</h1>
          <p className="onboarding-intro">Add the details Velrona One will use across your workspace and business documents.</p>
          <form className="onboarding-form" onSubmit={saveBusinessSetup}>
            <label className="onboarding-full">Legal business name<input name="name" required maxLength={160} defaultValue={organization?.name || ""} /></label>
            <label className="onboarding-full">Trading name <span className="field-optional">Optional</span><input name="tradeName" maxLength={160} defaultValue={organization?.trade_name || ""} /></label>
            <label>Billing email<input name="billingEmail" type="email" required defaultValue={organization?.billing_email || ""} /></label>
            <label>Business phone <span className="field-optional">Optional · include country code</span><input name="phoneE164" type="tel" pattern="\+[1-9][0-9]{7,14}" placeholder="+919876543210" defaultValue={organization?.phone_e164 || ""} /></label>
            <label className="onboarding-full">Registered address<input name="addressLine1" required maxLength={200} defaultValue={organization?.address_line1 || ""} /></label>
            <label className="onboarding-full">Address line 2 <span className="field-optional">Optional</span><input name="addressLine2" maxLength={200} defaultValue={organization?.address_line2 || ""} /></label>
            <label>City<input name="city" required maxLength={100} defaultValue={organization?.city || ""} /></label>
            <label>State / region<input name="state" required maxLength={100} defaultValue={organization?.state || ""} /></label>
            <label>Postal code<input name="postalCode" required maxLength={20} defaultValue={organization?.postal_code || ""} /></label>
            <label>Country<select name="countryCode" defaultValue={organization?.country_code || "IN"}><option value="IN">India</option><option value="US">United States</option><option value="GB">United Kingdom</option><option value="AE">United Arab Emirates</option><option value="SG">Singapore</option><option value="AU">Australia</option></select></label>
            <label>GSTIN / tax number <span className="field-optional">Optional</span><input name="gstin" maxLength={30} defaultValue={organization?.gstin || ""} /></label>
            <label>PAN <span className="field-optional">Optional</span><input name="pan" maxLength={10} defaultValue={organization?.pan || ""} /></label>
            <div className="onboarding-actions onboarding-full">
              <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save business and continue"}<span>→</span></button>
            </div>
          </form>
          {message && <div className="notice error">{message}</div>}
        </section>
      </main>
    );

  if (token && onboardingStep === "tools")
    return (
      <main className="onboarding-page">
        <header className="onboarding-header">
          <img src="/velrona-one-logo.png" alt="Velrona One" />
          <button className="onboarding-link" onClick={signOut}>Sign out</button>
        </header>
        <section className="onboarding-tool-page">
          <div className="onboarding-tool-intro">
            <div>
              <p className="eyebrow">VELRONA ONE · WORKSPACE SETUP</p>
              <h1>Open your shared workspace</h1>
              <p className="onboarding-intro">Billing, Inventory, and Purchase &amp; Supplier Management share one product catalogue and one stock ledger. Choose where to start; switch tools anytime from the same workspace.</p>
            </div>
            <div className="onboarding-company-chip">
              <span className="onboarding-company-avatar">{(organization?.trade_name || organization?.name || "V").slice(0, 1).toUpperCase()}</span>
              <span><small>BUSINESS PROFILE COMPLETE</small><strong>{organization?.trade_name || organization?.name || "Your business"}</strong></span>
              <span className="onboarding-company-check" role="img" aria-label="Complete"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15.5 6.8" /></svg></span>
            </div>
          </div>
          <div className="onboarding-progress" aria-label="Setup progress">
            <div className="onboarding-progress-done"><span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15.5 6.8" /></svg></span><strong>Business setup</strong></div>
            <i />
            <div className="onboarding-progress-active"><span>02</span><strong>Choose tools</strong></div>
            <small>Select a workspace to continue</small>
          </div>
          <div className="tool-choice-grid">
            <button className="tool-choice" disabled={busy || billingModuleStatus?.status !== "operational"} onClick={() => openModule("billing")}>
              <span className="tool-choice-top"><span className="tool-choice-icon">₹</span><span className={`tool-choice-ready ${billingModuleStatus?.status === "down" ? "tool-choice-down" : !billingModuleStatus ? "tool-choice-unknown" : ""}`}><i /> {statusBadgeText(billingModuleStatus)}</span></span>
              <span className="tool-choice-copy"><span className="tool-choice-number">01 · FINANCE</span><strong>Billing &amp; invoicing</strong><small>Create GST-ready invoices, keep customer details close, and follow every payment.</small></span>
              <span className="tool-choice-features"><span>GST invoices &amp; reports</span><span>Customer records</span><span>Payment tracking</span></span>
              {billingModuleStatus?.status === "down" && <span className="tool-choice-status-message">{billingModuleStatus.message || "This workspace is temporarily unavailable."}</span>}
              {!billingModuleStatus && platformStatusUnavailable && <span className="tool-choice-status-message">We can’t confirm availability right now. Please try again shortly.</span>}
              <span className="tool-choice-action">Start in Billing <b aria-hidden="true">→</b></span>
            </button>
            <button className="tool-choice" disabled={busy || inventoryModuleStatus?.status !== "operational"} onClick={() => openModule("inventory")}>
              <span className="tool-choice-top"><span className="tool-choice-icon tool-choice-inventory-icon">▦</span><span className={`tool-choice-ready ${inventoryModuleStatus?.status === "down" ? "tool-choice-down" : !inventoryModuleStatus ? "tool-choice-unknown" : ""}`}><i /> {statusBadgeText(inventoryModuleStatus)}</span></span>
              <span className="tool-choice-copy"><span className="tool-choice-number">02 · OPERATIONS</span><strong>Inventory &amp; stock</strong><small>Manage your product list, record stock movements, and see what needs replenishing.</small></span>
              <span className="tool-choice-features"><span>Product catalogue</span><span>Stock in &amp; out</span><span>Low stock visibility</span></span>
              {inventoryModuleStatus?.status === "down" && <span className="tool-choice-status-message">{inventoryModuleStatus.message || "This workspace is temporarily unavailable."}</span>}
              {!inventoryModuleStatus && platformStatusUnavailable && <span className="tool-choice-status-message">We can’t confirm availability right now. Please try again shortly.</span>}
              <span className="tool-choice-action">Start in Inventory <b aria-hidden="true">→</b></span>
            </button>
            <button className="tool-choice" disabled={busy} onClick={() => openModule("billing","purchases")}>
              <span className="tool-choice-top"><span className="tool-choice-icon tool-choice-purchase-icon">↙</span><span className="tool-choice-ready"><i /> READY TO USE</span></span>
              <span className="tool-choice-copy"><span className="tool-choice-number">03 · PURCHASING</span><strong>Purchase &amp; suppliers</strong><small>Manage suppliers, record purchases, receive stock, and track payments due.</small></span>
              <span className="tool-choice-features"><span>Supplier ledger</span><span>Purchase GST</span><span>Payable tracking</span></span>
              <span className="tool-choice-action">Start in Purchasing <b aria-hidden="true">→</b></span>
            </button>
          </div>
          <div className="onboarding-roadmap"><span className="onboarding-roadmap-icon">✦</span><div><strong>One product catalogue, one stock balance</strong><p>Products and invoice stock movements stay shared across both tools in this workspace.</p></div><span className="onboarding-roadmap-tag">ONE ERP</span></div>
          {message && <div className="notice error">{message}</div>}
        </section>
      </main>
    );

  const outstanding = totalsByCurrency(
    invoices,
    (invoice) =>
      Number(invoice.total_minor) -
      Number(invoice.paid_minor) -
      Number(invoice.credited_minor || 0),
  );
  const paid = totalsByCurrency(invoices, (invoice) =>
    Number(invoice.paid_minor),
  );
  const customerCount = parties.filter((p) => p.kind === "customer").length;
  // One selected module is the initial landing choice only. Once in a
  // workspace, Billing and Inventory share the same navigation and records.
  const roleIn=(...roles:string[])=>roles.includes(permissions.role);
  const enabledModuleTabs = moduleTabs.filter((item)=>{
    if(item.key==="pos")return roleIn("owner","admin","manager","cashier");
    if(["invoices","customers","credit-notes"].includes(item.key))return roleIn("owner","admin","manager","cashier","accountant","viewer");
    if(item.key==="returns")return roleIn("owner","admin","manager","cashier","accountant");
    if(item.key==="commercial-docs")return roleIn("owner","admin","manager","cashier","accountant","viewer");
    if(["purchases","suppliers"].includes(item.key))return roleIn("owner","admin","manager","accountant");
    if(item.key==="receivables"||item.key==="reminders")return roleIn("owner","admin","manager","accountant","viewer");
    if(item.key==="imports")return roleIn("owner","admin");
    if(item.key==="team")return roleIn("owner","admin");
    if(item.key==="core-reports"||item.key==="reports"||item.key==="accounts")return roleIn("owner","admin","manager","accountant");
    if(item.key==="money")return roleIn("owner","admin","manager","accountant");
    if(item.key==="branches")return true;
    if(item.key==="whatsapp")return roleIn("owner","admin");
    return true;
  });
  const nav = platformAdmin
    ? [...enabledModuleTabs, { key: "platform" as const, label: "Platform admin" }]
    : enabledModuleTabs;
  const enabledKeys = new Set(enabledModuleTabs.map((item) => item.key));
  const visibleNavGroups = [
    ...navGroups.map((group) => ({ ...group, items: group.items.filter((key) => enabledKeys.has(key)) })).filter((group) => group.items.length),
    ...(platformAdmin ? [{ label: "PLATFORM", items: ["platform" as Tab] }] : []),
  ];
  const mobileSalesTab: Tab = enabledKeys.has("pos") ? "pos" : "invoices";
  const mobileStockTab: Tab = enabledKeys.has("inventory") ? "inventory" : "core-reports";
  const mobileCustomerTab: Tab = enabledKeys.has("receivables") ? "receivables" : "customers";
  const mobileMainTabs = new Set<Tab>(["overview", mobileSalesTab, mobileStockTab, mobileCustomerTab]);
  const mobileNavItems = [
    { key: "overview" as Tab, label: "Dashboard" },
    { key: mobileSalesTab, label: mobileSalesTab === "pos" ? "POS / Billing" : "Billing" },
    { key: mobileStockTab, label: mobileStockTab === "inventory" ? "Inventory" : "Reports" },
    { key: mobileCustomerTab, label: mobileCustomerTab === "receivables" ? "Outstanding" : "Customers" },
  ];
  const pendingCount = invoices.filter(
    (invoice) => invoice.status === "issued",
  ).length;
  const paidCount = invoices.filter(
    (invoice) => invoice.status === "paid",
  ).length;
  const overdueInvoices = invoices.filter(
    (invoice) =>
      invoice.status === "issued" &&
      invoice.due_at.slice(0, 10) < localDateKey(),
  );
  const overdue = totalsByCurrency(
    overdueInvoices,
    (invoice) =>
      Number(invoice.total_minor) -
      Number(invoice.paid_minor) -
      Number(invoice.credited_minor || 0),
  );
  const issuedInvoices = invoices.filter(
    (invoice) => invoice.status === "issued",
  );
  const globalTerm = globalQuery.trim().toLowerCase();
  const globalResults = globalTerm
    ? [
        ...invoices
          .filter((invoice) =>
            `${invoice.number} ${invoice.customer}`
              .toLowerCase()
              .includes(globalTerm),
          )
          .slice(0, 4)
          .map((invoice) => ({
            type: "Invoice",
            label: `${invoice.number} · ${invoice.customer}`,
            action: () => {
              setGlobalQuery("");
              void openInvoice(invoice.id);
            },
          })),
        ...parties
          .filter(
            (party) =>
              party.kind === "customer" &&
              `${party.name} ${party.email || ""}`
                .toLowerCase()
                .includes(globalTerm),
          )
          .slice(0, 3)
          .map((party) => ({
            type: "Customer",
            label: party.name,
            action: () => {
              setTab("customers");
              setGlobalQuery("");
            },
          })),
        ...accounts
          .filter((account) =>
            `${account.code} ${account.name}`
              .toLowerCase()
              .includes(globalTerm),
          )
          .slice(0, 3)
          .map((account) => ({
            type: "Account",
            label: `${account.code} · ${account.name}`,
            action: () => {
              setTab("accounts");
              setGlobalQuery("");
            },
          })),
        ...inventoryProducts
          .filter((product) =>
            `${product.sku} ${product.barcode} ${product.name}`.toLowerCase().includes(globalTerm),
          )
          .slice(0, 3)
          .map((product) => ({
            type: "Product",
            label: `${product.sku} · ${product.barcode} · ${product.name}`,
            action: () => {
              setTab("inventory");
              setGlobalQuery("");
            },
          })),
      ].slice(0, 7)
    : [];
  const invoiceActivity = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() - 6 + index);
    const key = date.toISOString().slice(0, 10);
    return {
      label: new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        timeZone: "UTC",
      }).format(date),
      count: invoices.filter(
        (invoice) => invoice.created_at?.slice(0, 10) === key,
      ).length,
    };
  });
  const maxInvoiceActivity = Math.max(
    1,
    ...invoiceActivity.map((day) => day.count),
  );
  const collectedByMode =
    selected?.payments.reduce<Record<string, number>>((totals, payment) => {
      totals[payment.payment_mode] =
        (totals[payment.payment_mode] || 0) + Number(payment.amount_minor);
      return totals;
    }, {}) || {};
  const totalCollected =
    selected?.payments.reduce(
      (sum, payment) => sum + Number(payment.amount_minor),
      0,
    ) || 0;
  const lowStockProducts = inventoryProducts.filter(
    (product) => product.is_active && product.stock_on_hand <= product.reorder_level,
  );
  const inventoryCategories = [...new Set(inventoryProducts.map((product) => product.category).filter((category): category is string => Boolean(category)))].sort((a, b) => a.localeCompare(b));
  const filteredInventoryProducts = inventoryProducts.filter((product) => {
    const term = productQuery.trim().toLowerCase();
    return (!term || `${product.sku} ${product.barcode} ${product.name} ${product.category || ""}`.toLowerCase().includes(term)) &&
      (!inventoryCategoryFilter || product.category === inventoryCategoryFilter) &&
      (!lowStockOnly || (product.is_active && product.stock_on_hand <= product.reorder_level));
  });
  const totalStockUnits = inventoryProducts.reduce(
    (sum, product) => sum + product.stock_on_hand,
    0,
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img className="sidebar-logo-image" src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </div>
        <div className="organization-switcher">
          <span className="organization-avatar">
            {(organization?.trade_name || organization?.name || "V")
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </span>
          <span className="organization-switcher-copy">
            <strong>
              {organization?.trade_name ||
                organization?.name ||
                "Your business"}
            </strong>
            <small>Billing + Inventory workspace</small>
          </span>
          <span className="organization-switcher-chevron" aria-hidden="true">
            ⌄
          </span>
        </div>
        {workspaces.length>1&&<label className="workspace-quick-switch"><span>Workspace</span><select aria-label="Switch workspace" value={organization?.id||""} onChange={event=>void switchWorkspace(event.target.value)}>{workspaces.map(workspace=><option key={workspace.id} value={workspace.id}>{workspace.trade_name||workspace.name} · {workspace.role}</option>)}</select></label>}
        <nav aria-label="Main navigation" className="sidebar-navigation">
          {visibleNavGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-caption">{group.label}</div>
              {group.items.map((key) => {
                const item = nav.find((entry) => entry.key === key)!;
                return (
                  <SidebarItem
                    key={item.key}
                    active={tab === item.key}
                    label={item.label}
                    icon={<NavIcon kind={item.key} />}
                    onClick={() => {
                      setTab(item.key);
                      setSelected(null);
                      setShowInlineCustomer(false);
                      setMessage("");
                    }}
                  />
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="plan-card">
            <span className="plan-dot" /> {subscriptionSummary?.plan === "multi_branch" ? "Multi-Branch" : subscriptionSummary?.plan ? subscriptionSummary.plan[0].toUpperCase() + subscriptionSummary.plan.slice(1) : "Trial workspace"}
            <small>{subscriptionSummary?.status || "14-day trial"} · upgrade when ready</small>
            <a className="plan-upgrade-link" href="/billing">Plan &amp; billing</a>
          </div>
          <button className="change-tool" onClick={() => { setMessage(""); setOnboardingStep("tools"); }}>▦ <span>Switch tool</span></button>
          <button className="signout" onClick={signOut}>
            ↪ <span>Sign out</span>
          </button>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <a className="mobile-brand" href="#" aria-label="Velrona One home" onClick={(event) => { event.preventDefault(); setTab("overview"); setMobileMoreOpen(false); }}><img src="/icons/icon-192.png" alt="" /></a>
          <div className="search-wrap">
            <div className="searchbar">
              <span>⌕</span>
              <input
                aria-label="Search workspace"
                placeholder="Search invoices, customers, accounts…"
                value={globalQuery}
                onChange={(event) => setGlobalQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setGlobalQuery("");
                  if (event.key === "Enter" && globalResults[0])
                    globalResults[0].action();
                }}
              />
              {globalQuery && (
                <button
                  className="search-clear"
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setGlobalQuery("")}
                >
                  ×
                </button>
              )}
            </div>
            {globalTerm && (
              <div
                className="search-results"
                role="listbox"
                aria-label="Workspace search results"
              >
                {globalResults.length ? (
                  globalResults.map((result, index) => (
                    <button
                      key={`${result.type}-${result.label}-${index}`}
                      role="option"
                      aria-selected="false"
                      onClick={result.action}
                    >
                      <span>{result.type}</span>
                      <strong>{result.label}</strong>
                      <b>→</b>
                    </button>
                  ))
                ) : (
                  <p>No invoices, customers, or accounts found.</p>
                )}
              </div>
            )}
          </div>
          <div className="topbar-right">
            {workspaces.length>1&&<label className="mobile-workspace-switch"><span>Workspace</span><Select aria-label="Switch workspace" value={organization?.id||""} onChange={event=>void switchWorkspace(event.target.value)}>{workspaces.map(workspace=><option key={workspace.id} value={workspace.id}>{workspace.trade_name||workspace.name} · {workspace.role}</option>)}</Select></label>}
            {branches.length>0&&<div className="branch-topbar"><span>Branch</span><Select aria-label="Current branch" value={selectedBranchId||branches.find(b=>b.is_default)?.id||branches[0].id} onChange={event=>{const value=event.target.value;setSelectedBranchId(value);localStorage.setItem("velrona-one-current-branch",value);}}>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}{["owner","admin","manager"].includes(permissions.role)&&<option value="all">All branches</option>}</Select></div>}
            {!permissions.emailVerified&&<button className="email-verify-link" type="button" disabled={busy} onClick={resendEmailVerification}>Verify email</button>}
            {supportHref&&<a className="support-link" href={supportHref} target="_blank" rel="noreferrer">Support</a>}
            <a className="support-call-link" href="tel:+914224802421">Call 0422-4802421</a>
            <span className="status">
              <span /> All systems operational
            </span>
            <div className="avatar">VO</div>
          </div>
        </header>
        <main className="content">
          {subscriptionSummary && subscriptionSummary.status !== "active" && <aside className={`subscription-status-banner ${subscriptionSummary.status === "read_only" ? "is-read-only" : ""}`}><span>{subscriptionSummary.status === "read_only" ? "This workspace is read-only. Your data is safe." : subscriptionSummary.status === "past_due" ? "A subscription payment needs attention." : `Free trial ends ${subscriptionSummary.trial_ends_at ? new Date(subscriptionSummary.trial_ends_at).toLocaleDateString("en-IN") : "soon"}.`}</span><a href="/billing">Review plan &amp; billing</a></aside>}
          <div className="page-heading">
            <div>
              <p className="eyebrow">
                {organization?.trade_name ||
                  organization?.name ||
                  "VELRONA ONE"}{" "}
                · WORKSPACE
              </p>
              <h1>
                {tab === "overview"
                  ? "Dashboard"
                  : nav.find((item) => item.key === tab)?.label}
              </h1>
              <p className="muted">
                {tab === "overview"
                  ? "A clear view of your billing operations today."
                  : tab === "invoices"
                    ? "Create invoices and keep payments on track."
                    : tab === "customers"
                      ? "Manage the people and businesses you bill."
                      : tab === "purchases"
                        ? "Record supplier purchases and receive stock into the shared product master."
                        : tab === "suppliers"
                          ? "Manage supplier details, opening balances, payments and ledgers."
                          : tab === "receivables"
                            ? "Review customer ledgers, allocate collections and track ageing balances."
                            : tab === "core-reports"
                              ? "Review sales, stock value, profit and pending balances."
                              : tab === "imports"
                                ? "Import and export workspace data using spreadsheet files."
                                : tab === "team"
                                  ? "Manage workspace roles, permissions and activity history."
                      : tab === "inventory"
                        ? "Manage products, stock on hand, and movement history."
                      : tab === "accounts"
                        ? "Organize your chart of accounts."
                        : tab === "recurring"
                          ? "Automate repeat billing with customer-specific schedules."
                          : tab === "commercial-docs"
                            ? "Prepare quotes, reserve stock on confirmed sales orders, and invoice customer deliveries in parts."
                          : tab === "credit-notes"
                            ? "Review adjustments issued against customer invoices."
                            : tab === "reminders"
                              ? "Follow up on open invoices and overdue balances."
                              : tab === "reports"
                                ? "Review GST sales data and export a period report."
                                : "Connect this company’s WhatsApp Business number for branded billing messages."}
              </p>
            </div>
            <div className="heading-actions">
              <span className="date-chip">
                {new Date().toLocaleDateString("en-US", {
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}
              </span>
              {tab === "overview" && roleIn("owner","admin","manager","cashier") && (
                <button
                  className="primary new-invoice-button"
                  type="button"
                  onClick={() => setTab("invoices")}
                >
                  <span aria-hidden="true">＋</span> New invoice
                </button>
              )}
            </div>
          </div>
          {message && (
            <div
              className={`notice ${message.toLowerCase().includes("added") || message.toLowerCase().includes("created") || message.toLowerCase().includes("issued") || message.toLowerCase().includes("recorded") ? "success" : "error"}`}
            >
              {message}
              <button onClick={() => setMessage("")}>×</button>
            </div>
          )}
          {tab === "overview" && (
            <>
              {(() => {
                const checklist = [
                  {label:"Add company details and GSTIN",done:Boolean(organization?.name&&organization?.gstin),action:()=>setOnboardingStep("business"),cta:"Company profile"},
                  {label:"Import or add products",done:inventoryProducts.length>0,action:()=>setTab("inventory"),cta:"Products"},
                  {label:"Import or add customers",done:parties.some(p=>p.kind==="customer"),action:()=>setTab("customers"),cta:"Customers"},
                  {label:"Create your first invoice",done:invoices.some(i=>i.status!=="draft"),action:()=>setTab("invoices"),cta:"New invoice"},
                  {label:"Record your first payment",done:customerReceipts.length>0,action:()=>setTab("receivables"),cta:"Collections"},
                ];
                const complete=checklist.filter(item=>item.done).length;
                return <section className="panel onboarding-checklist"><div className="panel-heading"><div><span className="eyebrow">WORKSPACE SETUP</span><h2>Onboarding checklist</h2><p className="muted">Bring your current business data in, then start billing. {complete} of {checklist.length} complete.</p></div><strong className="onboarding-percent">{Math.round(complete/checklist.length*100)}%</strong></div><div className="onboarding-checklist-progress"><span style={{width:`${complete/checklist.length*100}%`}}/></div><div className="onboarding-checklist-items">{checklist.map(item=><div className={`onboarding-checklist-item ${item.done?"is-done":""}`} key={item.label}><span className="onboarding-check-icon" aria-hidden="true">{item.done?"✓":"○"}</span><span>{item.label}</span><button className="inline-link" type="button" onClick={item.action}>{item.done?"Review":item.cta} →</button></div>)}</div><div className="onboarding-import-tip"><span>Moving from another system?</span><button className="inline-link" type="button" onClick={()=>setTab("imports")}>Import products, customers and suppliers from Excel / CSV</button><span>Demo workspace? Sample products can be removed from Inventory anytime.</span><button className="inline-link" type="button" onClick={()=>setTab("inventory")}>Load or remove sample data</button></div></section>;
              })()}
              <section className="quick-actions" aria-label="Quick actions">
                <div className="quick-actions-copy">
                  <span className="eyebrow">GET STARTED</span>
                  <strong>What would you like to do?</strong>
                  <span>Common billing tasks, all in one place.</span>
                </div>
                <div className="quick-actions-buttons">
                  <button type="button" onClick={() => setTab("invoices")}>
                    <span className="quick-action-icon">＋</span>
                    <span>
                      <strong>Create invoice</strong>
                      <small>Bill a customer</small>
                    </span>
                    <b>→</b>
                  </button>
                  <button type="button" onClick={() => setTab("customers")}>
                    <span className="quick-action-icon">♙</span>
                    <span>
                      <strong>Add customer</strong>
                      <small>Save a billing contact</small>
                    </span>
                    <b>→</b>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const invoice = issuedInvoices[0];
                      if (invoice) void openInvoice(invoice.id);
                      else setTab("invoices");
                    }}
                  >
                    <span className="quick-action-icon">↙</span>
                    <span>
                      <strong>Record payment</strong>
                      <small>Update an invoice balance</small>
                    </span>
                    <b>→</b>
                  </button>
                </div>
              </section>
              <div className="stats-grid">
                <div className="stat-card">
                  <div className="stat-label">
                    <span className="metric-title">Outstanding</span>
                    <span className="metric-icon receivable-icon">↗</span>
                  </div>
                  <strong>{outstanding}</strong>
                  <small>
                    Balance across {issuedInvoices.length} open invoices
                  </small>
                </div>
                <div className="stat-card">
                  <div className="stat-label">
                    <span className="metric-title">Overdue</span>
                    <span className="metric-icon overdue-icon">!</span>
                  </div>
                  <strong>{overdue}</strong>
                  <small>{overdueInvoices.length} invoices past due</small>
                </div>
                <div className="stat-card">
                  <div className="stat-label">
                    <span className="metric-title">Collected</span>
                    <span className="metric-icon collected-icon">✓</span>
                  </div>
                  <strong>{paid}</strong>
                  <small>Payments recorded across your invoices</small>
                </div>
                <div className="stat-card">
                  <div className="stat-label">
                    <span className="metric-title">Customers</span>
                    <span className="metric-icon customer-icon">♙</span>
                  </div>
                  <strong>{customerCount}</strong>
                  <small>Billing contacts in your workspace</small>
                </div>
                <div className="stat-card"><div className="stat-label"><span className="metric-title">Total receivable</span></div><strong>{dashboardSummary.receivable.map(x=>money(x.amount,x.currency)).join(" · ")||money(0,"INR")}</strong><small>Customer balances across open invoices</small></div>
                <div className="stat-card"><div className="stat-label"><span className="metric-title">Total payable</span></div><strong>{dashboardSummary.payable.map(x=>money(x.amount,x.currency)).join(" · ")||money(0,"INR")}</strong><small>Supplier balances to pay</small></div>
                <div className="stat-card"><div className="stat-label"><span className="metric-title">Today's collection</span></div><strong>{dashboardSummary.todays_collection.map(x=>money(x.amount,x.currency)).join(" · ")||money(0,"INR")}</strong><small>Customer payments collected today</small></div>
              </div>
              {roleIn("owner","admin","manager","accountant")&&<section className="panel owner-dashboard-snapshot">
                <div className="panel-heading"><div><span className="eyebrow">OWNER DASHBOARD</span><h2>Business snapshot</h2><p className="muted">Sales, cash flow, supplier payments and stock from the selected period.</p></div><button className="text-button" type="button" onClick={()=>setTab("core-reports")}>Open all reports →</button></div>
                <div className="owner-dashboard-filter"><select aria-label="Dashboard date range" value={reportPreset} onChange={event=>setReportRange(event.target.value)}><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This week</option><option value="month">This month</option><option value="last-month">Last month</option><option value="custom">Custom range</option></select><input aria-label="Dashboard start date" type="date" value={reportFrom} onChange={event=>{setReportPreset("custom");setReportFrom(event.target.value);}}/><input aria-label="Dashboard end date" type="date" value={reportTo} onChange={event=>{setReportPreset("custom");setReportTo(event.target.value);}}/></div>
                {reportBundle?.dashboard?<div className="stats-grid owner-dashboard-kpis">
                  <Metric label="Sales" value={reportBundle.dashboard.sales?.map((x:any)=>money(x.total_minor,x.currency)).join(" · ")||money(0,"INR")} hint="Issued invoices · excluding cancelled"/><Metric label="Collections" value={reportBundle.dashboard.collections?.map((x:any)=>money(x.total_minor,x.currency)).join(" · ")||money(0,"INR")} hint="Received in selected period"/><Metric label="Purchases" value={reportBundle.dashboard.purchases?.map((x:any)=>money(x.total_minor,x.currency)).join(" · ")||money(0,"INR")} hint="Confirmed purchases"/><Metric label="Sales returns" value={money(reportBundle.dashboard.returns?.sales?.total_minor||0,"INR")} hint="Credit notes issued in selected period"/><Metric label="Purchase returns" value={money(reportBundle.dashboard.returns?.purchases?.total_minor||0,"INR")} hint="Debit notes issued in selected period"/><Metric label="Supplier payments" value={reportBundle.dashboard.supplier_payments?.map((x:any)=>money(x.total_minor,x.currency)).join(" · ")||money(0,"INR")} hint="Paid in selected period"/><Metric label="Total receivable" value={money(reportBundle.dashboard.receivable?.total_minor||0,"INR")} hint={`Overdue ${money(reportBundle.dashboard.receivable?.overdue_minor||0,"INR")} · Due today ${money(reportBundle.dashboard.receivable?.due_today_minor||0,"INR")}`}/><Metric label="Payable" value={money(reportBundle.dashboard.payable?.total_minor||0,"INR")} hint={`Due this week ${money(reportBundle.dashboard.payable?.due_this_week_minor||0,"INR")}`}/><Metric label="Stock value at cost" value={permissions.canViewCost?money(reportBundle.dashboard.stock?.stock_value_cost_minor||0,"INR"):"Restricted"} hint="Current stock at cost"/><Metric label="Low stock" value={String(reportBundle.dashboard.stock?.low_stock_count||0)} hint="At or below reorder point"/><Metric label="Out of stock" value={String(reportBundle.dashboard.stock?.out_of_stock_count||0)} hint="No stock available"/>{permissions.canViewCost&&reportBundle.dashboard.profit&&<Metric label="Gross profit" value={reportBundle.dashboard.profit.map((x:any)=>money(x.profit_minor,x.currency)).join(" · ")||money(0,"INR")} hint="Sales excluding GST less cost estimate"/>}
                </div>:<p className="muted">Loading the selected period snapshot…</p>}
                {commercialSummary&&<div className="stats-grid commercial-kpis"><Metric label="Quotations sent this month" value={String(commercialSummary.quotationsSentThisMonth?.count||0)} hint={money(commercialSummary.quotationsSentThisMonth?.total_minor||0,"INR")}/><Metric label="Pending sales orders" value={money(commercialSummary.pendingOrderValue?.pending_minor||0,"INR")} hint="Value not yet invoiced"/><Metric label="Delivery due this week" value={String(commercialSummary.dueThisWeek?.count||0)} hint={money(commercialSummary.dueThisWeek?.total_minor||0,"INR")}/></div>}
                {moneySummary&&<div className="stats-grid money-dashboard-kpis"><Metric label="Cash in hand" value={money(moneySummary.cash_minor,"INR")} hint="Current cash account balance"/><Metric label="Bank balance" value={money(moneySummary.bank_minor,"INR")} hint="Current bank account balance"/><Metric label="Expenses this month" value={money(moneySummary.expenses_month_minor,"INR")} hint="Recorded business expenses"/><Metric label="Net cash flow this month" value={money(moneySummary.net_cash_flow_month_minor,"INR")} hint="Money in less money out"/></div>}
              </section>}
              <div className="dashboard-mid">
                <section className="panel usage-panel">
                  <div className="panel-heading">
                    <h2>Invoice overview</h2>
                    <span className="muted">Current status</span>
                  </div>
                  <div className="donut-wrap">
                    <div
                      className="donut"
                      style={{
                        background: invoices.length
                          ? `conic-gradient(#12b76a ${((paidCount / invoices.length) * 360).toFixed(1)}deg, #5687e8 0deg ${(((paidCount + pendingCount) / invoices.length) * 360).toFixed(1)}deg, #e4e7ec 0deg)`
                          : "#e4e7ec",
                      }}
                    >
                      <div />
                    </div>
                    <div className="donut-legend">
                      <p>
                        <i className="dot paid-dot" />
                        Paid <strong>{paidCount} invoices</strong>
                      </p>
                      <p>
                        <i className="dot issued-dot" />
                        Issued <strong>{pendingCount} invoices</strong>
                      </p>
                      <p>
                        <i className="dot draft-dot" />
                        Draft{" "}
                        <strong>
                          {
                            invoices.filter(
                              (invoice) => invoice.status === "draft",
                            ).length
                          }{" "}
                          invoices
                        </strong>
                      </p>
                    </div>
                  </div>
                </section>
                <section className="panel tracking-panel">
                  <div className="panel-heading">
                    <h2>Recent invoices</h2>
                    <button
                      className="text-button"
                      onClick={() => setTab("invoices")}
                    >
                      View all →
                    </button>
                  </div>
                  <InvoiceTable
                    invoices={invoices.slice(0, 5)}
                    onOpen={(id) => void openInvoice(id)}
                  />
                </section>
              </div>
              <div className="dashboard-bottom">
                <section className="panel">
                  <div className="panel-heading">
                    <h2>Active invoices</h2>
                    <button
                      className="text-button"
                      onClick={() => setTab("invoices")}
                    >
                      Manage →
                    </button>
                  </div>
                  <InvoiceTable
                    invoices={invoices
                      .filter((invoice) => invoice.status !== "paid")
                      .slice(0, 4)}
                    onOpen={(id) => void openInvoice(id)}
                  />
                </section>
                <section className="panel invoice-volume-panel">
                  <div className="panel-heading">
                    <h2>Invoice volume</h2>
                    <span className="muted">Created · last 7 days</span>
                  </div>
                  <div
                    className="invoice-volume-chart"
                    role="img"
                    aria-label="Invoices created each day over the last 7 days"
                  >
                    {invoiceActivity.map((day) => (
                      <div className="invoice-volume-day" key={day.label}>
                        <span>{day.count}</span>
                        <div className="invoice-volume-track">
                          <i
                            style={{
                              height: `${Math.max(3, (day.count / maxInvoiceActivity) * 100)}%`,
                            }}
                          />
                        </div>
                        <small>{day.label}</small>
                      </div>
                    ))}
                  </div>
                  {!invoices.length && (
                    <p className="volume-empty">
                      Invoice activity will appear here when you create
                      invoices.
                    </p>
                  )}
                </section>
              </div>
            </>
          )}
          {tab === "invoices" && (
            <>
              <div className="two-column">
                {roleIn("owner","admin","manager","cashier")&&<section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Create invoice</h2>
                      <p className="muted">
                        Add a customer, due date, and one or more items.
                      </p>
                    </div>
                    <span className="panel-icon">＋</span>
                  </div>
                  <form onSubmit={createInvoice} className="form-grid">
                    <label>
                      Customer
                      <select
                        name="customerId"
                        required
                        defaultValue=""
                        onChange={(event) =>
                          setShowInlineCustomer(event.target.value === "new")
                        }
                      >
                        <option value="" disabled>
                          Select a customer
                        </option>
                        {parties
                          .filter((p) => p.kind === "customer")
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        <option value="new">＋ Create a new customer…</option>
                      </select>
                    </label>
                    {showInlineCustomer && (
                      <div className="inline-customer-fields full">
                        <div className="invoice-line-head">
                          <strong>New customer</strong>
                          <span>
                            This customer will be saved with the invoice.
                          </span>
                        </div>
                        <div className="form-grid">
                          <label>
                            Customer / shop name
                            <input
                              name="newCustomerName"
                              placeholder="Business or person"
                              required
                            />
                          </label>
                          <label>
                            Email
                            <input
                              name="newCustomerEmail"
                              type="email"
                              placeholder="billing@company.com"
                            />
                          </label>
                          <label>
                            WhatsApp number
                            <input
                              name="newCustomerPhone"
                              type="tel"
                              placeholder="+919876543210"
                              pattern="\+[1-9][0-9]{7,14}"
                            />
                          </label>
                          <label>
                            Customer GSTIN
                            <input
                              name="newCustomerGstin"
                              maxLength={15}
                              placeholder="15 character GSTIN"
                            />
                          </label>
                          <label>
                            Billing address
                            <input
                              name="newCustomerAddress"
                              placeholder="Street address"
                            />
                          </label>
                          <label>
                            City
                            <input name="newCustomerCity" />
                          </label>
                          <label>
                            State / region
                            <input name="newCustomerState" />
                          </label>
                          <label>
                            Postal code
                            <input name="newCustomerPostalCode" />
                          </label>
                          <label>
                            Country code
                            <input
                              name="newCustomerCountry"
                              maxLength={2}
                              defaultValue="IN"
                            />
                          </label>
                          <label className="consent-check full">
                            <input
                              name="newCustomerWhatsappOptIn"
                              type="checkbox"
                            />
                            Customer has agreed to receive WhatsApp invoices and
                            billing messages
                          </label>
                        </div>
                      </div>
                    )}
                    <label>
                      Invoice number
                      <input
                        name="number"
                        placeholder="e.g. INV-2026-001"
                        autoComplete="off"
                        required
                      />
                    </label>
                    <label>
                      Currency
                      <select name="currency" defaultValue="INR">
                        <option>USD</option>
                        <option>INR</option>
                        <option>EUR</option>
                        <option>GBP</option>
                      </select>
                    </label>
                    <label>
                      Billing period{" "}
                      <span className="field-optional">Optional</span>
                      <input name="billingPeriod" type="month" />
                    </label>
                    <label>
                      SAC / HSN code{" "}
                      <span className="field-optional">Optional</span>
                      <input
                        name="sacCode"
                        placeholder="e.g. 996331"
                        maxLength={20}
                      />
                    </label>
                    <label>
                      Due date <small>optional · defaults to customer credit terms</small>
                      <input
                        name="dueAt"
                        type="date"
                        min={dateAfterDays(0)}
                      />
                    </label>
                    <div className="invoice-line-editor full">
                      <div className="invoice-line-head">
                        <strong>Line items</strong>
                        <span>Description · quantity · unit price</span>
                        <button className="inline-link" type="button" onClick={() => { setTab("inventory"); setShowProductForm(true); setProductEditing(null); }}>Manage shared products →</button>
                      </div>
                      {Array.from({ length: invoiceLineCount }, (_, index) => (
                        <div className="invoice-line-row" key={index}>
                          <label>
                            Product stock link
                            <select
                              name="productId"
                              defaultValue=""
                              onChange={(event) => {
                                const product = inventoryProducts.find(
                                  (item) => item.id === event.currentTarget.value,
                                );
                                const row = event.currentTarget.closest(
                                  ".invoice-line-row",
                                );
                                if (!product || !row) return;
                                const description = row.querySelector<HTMLInputElement>(
                                  'input[name="description"]',
                                );
                                const price = row.querySelector<HTMLInputElement>(
                                  'input[name="price"]',
                                );
                                const hsn = row.querySelector<HTMLInputElement>(
                                  'input[name="hsnCode"]',
                                );
                                const gst = row.querySelector<HTMLInputElement>(
                                  'input[name="gstPercent"]',
                                );
                                if (description) description.value = product.name;
                                if (price && Number(product.sale_price_minor) > 0)
                                  price.value = (
                                    Number(product.sale_price_minor) / 100
                                  ).toFixed(2);
                                if (hsn) hsn.value = product.hsn_code || "";
                                if (gst) gst.value = String((product.gst_rate_bps || 0) / 100);
                              }}
                            >
                              <option value="">No inventory tracking</option>
                              {inventoryProducts
                                .filter((product) => product.is_active)
                                .map((product) => (
                                  <option key={product.id} value={product.id}>
                                    {product.sku} · {product.barcode} · {product.name} · {product.stock_on_hand} {product.unit}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label>
                            Description
                            <input
                              name="description"
                              placeholder="Service or product"
                              required
                            />
                          </label>
                          <label>
                            Qty
                            <input
                              name="quantity"
                              type="number"
                              min="1"
                              step="1"
                              defaultValue="1"
                              required
                            />
                          </label>
                          <label>
                            Taxable unit price
                            <input
                              name="price"
                              type="number"
                              min="0.01"
                              step="0.01"
                              placeholder="0.00"
                              required
                            />
                          </label>
                          <label>
                            HSN code
                            <input name="hsnCode" maxLength={20} placeholder="Product HSN" />
                          </label>
                          <label>
                            GST rate (%)
                            <input name="gstPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" />
                          </label>
                          {invoiceLineCount > 1 &&
                            index === invoiceLineCount - 1 && (
                              <button
                                type="button"
                                className="remove-line"
                                aria-label="Remove last line item"
                                onClick={() =>
                                  setInvoiceLineCount((count) =>
                                    Math.max(1, count - 1),
                                  )
                                }
                              >
                                ×
                              </button>
                            )}
                        </div>
                      ))}
                      <button
                        type="button"
                        className="add-line"
                        disabled={invoiceLineCount >= 20}
                        onClick={() =>
                          setInvoiceLineCount((count) =>
                            Math.min(20, count + 1),
                          )
                        }
                      >
                        ＋ Add line item
                      </button>
                    </div>
                    <div className="invoice-tax-editor full">
                      <div>
                        <strong>GST and round-off</strong>
                        <span>
                          GST is calculated per line from its product rate. CGST/SGST or IGST is selected from your registered state and the customer place of supply. Totals round to the nearest rupee.
                        </span>
                      </div>
                      <label>
                        Discount
                        <input
                          name="discount"
                          type="number"
                          min="0"
                          step="0.01"
                          defaultValue="0.00"
                        />
                      </label>
                      <label className="reverse-charge-field">
                        <input name="reverseCharge" type="checkbox" />
                        <span>Reverse charge applies</span>
                      </label>
                    </div>
                    <button
                      className="primary full"
                      disabled={busy || customerCount === 0}
                    >
                      Create draft invoice →
                    </button>
                    {customerCount === 0 && (
                      <p className="hint full">
                        Add a customer before creating an invoice.
                      </p>
                    )}
                  </form>
                </section>}
                <section className="panel insight">
                  <div className="panel-heading">
                    <div>
                      <h2>Invoice workflow</h2>
                      <p className="muted">From draft to paid</p>
                    </div>
                  </div>
                  <div className="steps">
                    <div>
                      <span>1</span>
                      <div>
                        <strong>Create a draft</strong>
                        <p>Add your customer, due date, and line item.</p>
                      </div>
                    </div>
                    <div>
                      <span>2</span>
                      <div>
                        <strong>Issue the invoice</strong>
                        <p>Confirm the amount before recording payments.</p>
                      </div>
                    </div>
                    <div>
                      <span>3</span>
                      <div>
                        <strong>Record payments</strong>
                        <p>Track partial payments until the balance is zero.</p>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
              <div className="section-heading">
                <div>
                  <h2>All invoices</h2>
                  <p className="muted">
                    {invoices.length} invoices in this workspace
                  </p>
                </div>
              </div>
              <InvoiceTable
                invoices={invoices}
                onOpen={(id) => void openInvoice(id)}
                controls
              />
            </>
          )}
          {tab === "customers" && (
            <>
              <div className="two-column">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Add customer</h2>
                      <p className="muted">
                        Keep your billing contacts together
                      </p>
                    </div>
                    <span className="panel-icon">＋</span>
                  </div>
                  <form onSubmit={createParty} className="stack-form">
                    <label>
                      Customer name
                      <input
                        name="name"
                        placeholder="Business or person"
                        required
                      />
                    </label>
                    <label>
                      Email address <small>optional</small>
                      <input
                        name="email"
                        type="email"
                        placeholder="billing@company.com"
                      />
                    </label>
                    <label>
                      WhatsApp number{" "}
                      <small>include country code, e.g. +14155552671</small>
                      <input
                        name="phone"
                        type="tel"
                        placeholder="+14155552671"
                        pattern="\+[1-9][0-9]{7,14}"
                      />
                    </label>
                    <label>
                      GSTIN <small>optional · 15 characters</small>
                      <input
                        name="gstin"
                        maxLength={15}
                        placeholder="29ABCDE1234F1Z5"
                      />
                    </label>
                    <label>
                      Billing address <small>optional</small>
                      <input name="addressLine1" placeholder="Street address" />
                    </label>
                    <label>
                      Address line 2 <small>optional</small>
                      <input
                        name="addressLine2"
                        placeholder="Building, unit, etc."
                      />
                    </label>
                    <label>
                      City
                      <input name="city" />
                    </label>
                    <label>
                      State / region
                      <input name="state" />
                    </label>
                    <label>
                      Postal code
                      <input name="postalCode" />
                    </label>
                    <label>
                      Country code
                      <input
                        name="countryCode"
                        maxLength={2}
                        defaultValue="IN"
                      />
                    </label>
                    <label>Credit days<input name="creditDays" type="number" min="0" max="365" defaultValue="0"/></label>
                    <label>Credit limit (₹)<input name="creditLimit" type="number" min="0" step="0.01" defaultValue="0.00"/></label>
                    <label className="consent-check">
                      <input name="whatsappOptIn" type="checkbox" />
                      Customer has agreed to WhatsApp messages
                    </label>
                    <button className="primary" disabled={busy}>
                    Add customer →
                  </button>
                  </form>
                </section>
                <section className="panel insight">
                  <div className="panel-heading">
                    <h2>Customer directory</h2>
                  </div>
                  <p className="muted">
                    Customers are shared core records, available to billing and
                    future Velrona One modules.
                  </p>
                  <div className="insight-number">
                    {customerCount}
                    <span>customers</span>
                  </div>
                  <p className="muted">Set credit terms now or update them later from Customer balances.</p>
                </section>
              </div>
              <div className="section-heading">
                <h2>All customers</h2>
              </div>
              <div className="panel list-panel">
                {customerCount ? (
                  parties
                    .filter((p) => p.kind === "customer")
                    .map((p) => (
                      <div className="list-row" key={p.id}>
                        <span className="list-avatar">
                          {p.name.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <strong>{p.name}</strong>
                          <small>{p.email || "No email added"}</small>
                          {p.gstin && <small>GSTIN {p.gstin}</small>}
                        </div>
                        <span className="pill">Customer</span>
                      </div>
                    ))
                ) : (
                  <Empty
                    label="No customers yet"
                    description="Add a customer to start invoicing."
                  />
                )}
              </div>
              <section className="panel"><div className="panel-heading"><div><h2>Customer balances</h2><p className="muted">Billed, collected and currently outstanding for this workspace.</p></div></div><input className="supplier-search" value={customerSearch} onChange={event=>setCustomerSearch(event.target.value)} placeholder="Search name, phone or GSTIN"/><div className="table-wrap"><table className="data-table"><thead><tr><th>CUSTOMER</th><th>PHONE</th><th>GSTIN</th><th>BILLED</th><th>RECEIVED</th><th>OUTSTANDING</th><th></th></tr></thead><tbody>{customerBalances.filter(row=>{const p=parties.find(item=>item.id===row.id);return !customerSearch||`${row.name} ${p?.phone_e164||""} ${p?.gstin||""}`.toLowerCase().includes(customerSearch.toLowerCase());}).map(row=><tr key={row.id}><td>{row.name}</td><td>{parties.find(item=>item.id===row.id)?.phone_e164||"—"}</td><td>{parties.find(item=>item.id===row.id)?.gstin||"—"}</td><td>{money(row.billed_minor,row.currency||"INR")}</td><td>{money(row.received_minor,row.currency||"INR")}</td><td>{money(row.pending_minor,row.currency||"INR")}</td><td><button className="inline-link" type="button" onClick={()=>{setTab("receivables");loadCustomerLedger(row.id);}}>Ledger</button></td></tr>)}</tbody></table>{!customerBalances.length&&<Empty label="No customer balances yet" description="Issued invoices and opening balances appear here."/>}</div></section>
            </>
          )}
          {tab === "purchases" && (
            <>
              <div className="stats-grid">
                <section className="stat-card"><div className="stat-label">TOTAL PAYABLE</div><strong>{money(purchaseSummary.total_payable_minor,"INR")}</strong><small>Opening balance + confirmed purchases − payments</small></section>
                <section className="stat-card"><div className="stat-label">PURCHASES THIS MONTH</div><strong>{money(purchaseSummary.purchases_this_month_minor,"INR")}</strong><small>Confirmed supplier purchases</small></section>
                <section className="stat-card"><div className="stat-label">DUE THIS WEEK</div><strong>{money(purchaseSummary.due_this_week_minor,"INR")}</strong><small>Open purchase balances due in 7 days</small></section>
              </div>
              <div className="two-column">
                <section className="panel">
                  <div className="panel-heading"><div><h2>Record a purchase</h2><p className="muted">Confirm a purchase to receive stock. Drafts do not change stock.</p></div><span className="panel-icon">↙</span></div>
                  {suppliers.length ? <form className="form-grid" onSubmit={createPurchase}>
                    <label>Supplier<select name="supplierId" required defaultValue=""><option value="" disabled>Select supplier</option>{suppliers.map((supplier)=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
                    <label>Purchase number<input name="number" placeholder="PUR-2026-001" required maxLength={40}/></label>
                    <label>Supplier invoice number<input name="supplierInvoiceNumber" maxLength={80}/></label>
                    <label>Status<select name="status" defaultValue="confirmed"><option value="draft">Save as draft</option><option value="confirmed">Confirm and receive stock</option></select></label>
                    <label>Purchase date<input name="purchaseDate" type="date" defaultValue={localDateKey()} required/></label>
                    <label>Payment due date<input name="dueDate" type="date" defaultValue={localDateKey()} required/></label>
                    <div className="full"><strong>Products and cost</strong></div>
                    {Array.from({length:purchaseLineCount},(_,index)=><div className="invoice-line-row full purchase-line-entry" key={index}>
                      <label>Product<select name="purchaseProductId" required defaultValue=""><option value="" disabled>Select product</option>{inventoryProducts.filter((product)=>product.is_active).map((product)=><option key={product.id} value={product.id}>{product.sku} · {product.barcode} · {product.name} · stock {product.stock_on_hand} {product.unit}</option>)}</select></label>
                      <label>Quantity<input name="purchaseQuantity" type="number" min="1" step="1" defaultValue="1" required/></label>
                      <label>Rate (₹)<input name="purchaseRate" type="number" min="0" step="0.01" required/></label>
                      <label>Discount (₹)<input name="purchaseLineDiscount" type="number" min="0" step="0.01" defaultValue="0.00"/></label>
                      <label>GST (%)<input name="purchaseGst" type="number" min="0" max="100" step="0.01" defaultValue="0" required/></label>
                    </div>)}
                    <button className="secondary-action" type="button" onClick={()=>setPurchaseLineCount((count)=>Math.min(20,count+1))} disabled={purchaseLineCount>=20}>＋ Add product line</button>
                    <button className="secondary-action" type="button" onClick={()=>setPurchaseInlineProduct((value)=>!value)}>{purchaseInlineProduct?"Close new product":"＋ Add product inline"}</button>
                    <label>Purchase discount (₹)<input name="discount" type="number" min="0" step="0.01" defaultValue="0.00"/></label>
                    <p className="hint full">CGST/SGST or IGST is calculated from supplier and business states. Confirmed receipts, edits and cancellations are recorded in the shared stock ledger.</p>
                    <button className="primary full" disabled={busy||!inventoryProducts.some((product)=>product.is_active)}>Save purchase</button>
                  </form> : <Empty label="Add a supplier first" description="Create a supplier before entering the first purchase."/>}
                  {purchaseInlineProduct&&<form className="form-grid inline-product-form" onSubmit={createPurchaseProduct}><strong className="full">Add product to shared catalogue</strong><label>SKU<input name="sku" required maxLength={60}/></label><label>Product name<input name="productName" required maxLength={160}/></label><label>Category<input name="category"/></label><label>Unit<input name="unit" defaultValue="pcs"/></label><label>HSN code<input name="hsnCode"/></label><label>GST %<input name="gstPercent" type="number" min="0" max="100" step="0.01" defaultValue="18"/></label><label>Cost price (₹)<input name="costPrice" type="number" min="0" step="0.01" defaultValue="0.00"/></label><label>Selling price (₹)<input name="salePrice" type="number" min="0" step="0.01" defaultValue="0.00"/></label><button className="primary full" disabled={busy}>Add shared product</button></form>}
                </section>
                <section className="panel insight"><div className="panel-heading"><h2>Purchase activity</h2></div><div className="insight-number">{purchases.filter((purchase)=>["confirmed","posted"].includes(purchase.status)).length}<span>confirmed purchases</span></div><p className="muted">The product catalogue and stock ledger are shared with Billing and Inventory. Purchase cost updates are retained in cost history.</p><button className="secondary-action" type="button" onClick={()=>setTab("suppliers")}>Manage suppliers →</button><button className="secondary-action" type="button" onClick={()=>void run(loadPurchaseReports)}>View purchase reports →</button></section>
              </div>
              <div className="section-heading"><h2>Purchase history</h2></div>
              <div className="purchase-filter-row"><input value={purchaseSearch} onChange={event=>setPurchaseSearch(event.target.value)} placeholder="Search purchase number or supplier" aria-label="Search purchases"/><select value={purchaseSupplierFilter} onChange={event=>setPurchaseSupplierFilter(event.target.value)} aria-label="Filter supplier"><option value="">All suppliers</option>{suppliers.map(supplier=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select><select value={purchaseStatusFilter} onChange={event=>setPurchaseStatusFilter(event.target.value)} aria-label="Filter purchase status"><option value="">All statuses</option><option value="draft">Draft</option><option value="confirmed">Confirmed</option><option value="posted">Posted</option><option value="cancelled">Cancelled</option></select><select value={purchasePaymentFilter} onChange={event=>setPurchasePaymentFilter(event.target.value)} aria-label="Filter purchase payment status"><option value="">All payment states</option><option value="paid">Paid</option><option value="partial">Partial</option><option value="unpaid">Unpaid</option></select><label>From<input type="date" value={purchaseFrom} onChange={event=>setPurchaseFrom(event.target.value)}/></label><label>To<input type="date" value={purchaseTo} onChange={event=>setPurchaseTo(event.target.value)}/></label></div>
              <div className="table-wrap"><table className="data-table"><thead><tr><th>DATE / DUE</th><th>NUMBER</th><th>SUPPLIER</th><th>LINES</th><th>STATUS</th><th>PAYMENT</th><th>TOTAL</th><th></th></tr></thead><tbody>{purchases.filter(purchase=>(!purchaseSupplierFilter||purchase.supplier_id===purchaseSupplierFilter)&&(!purchaseStatusFilter||purchase.status===purchaseStatusFilter)&&(!purchasePaymentFilter||purchase.payment_status===purchasePaymentFilter)&&(!purchaseFrom||purchase.purchase_date.slice(0,10)>=purchaseFrom)&&(!purchaseTo||purchase.purchase_date.slice(0,10)<=purchaseTo)&&(!purchaseSearch||`${purchase.number} ${purchase.supplier_invoice_number||""} ${purchase.supplier_name}`.toLowerCase().includes(purchaseSearch.toLowerCase()))).map((purchase)=><tr key={purchase.id}><td>{invoiceDueLabel(purchase.purchase_date)}<small className="table-subline">Due {invoiceDueLabel(purchase.due_date)}</small></td><td>{purchase.number}<small className="table-subline">Supplier ref {purchase.supplier_invoice_number||"—"}</small></td><td>{purchase.supplier_name}</td><td>{purchase.line_count}</td><td><span className="badge issued">{purchase.status}</span></td><td>{purchase.payment_status}</td><td>{money(purchase.total_minor,purchase.currency)}</td><td><button className="inline-link" type="button" onClick={()=>loadPurchase(purchase.id)}>View</button></td></tr>)}</tbody></table>{!purchases.length&&<Empty label="No purchases yet" description="Saved supplier purchases will appear here."/>}</div>
              {purchaseDetail&&<section className="panel purchase-detail purchase-print-surface"><div className="panel-heading"><div><p className="eyebrow">PURCHASE DETAIL · {purchaseDetail.status.toUpperCase()}</p><h2>{purchaseDetail.number}</h2><p className="muted">{purchaseDetail.supplier_name} · Supplier invoice {purchaseDetail.supplier_invoice_number||"—"} · Due {invoiceDueLabel(purchaseDetail.due_date)}</p></div><div className="button-row purchase-detail-actions"><button className="secondary" type="button" onClick={()=>window.print()}>Print / PDF</button>{purchaseDetail.status==="draft"&&<button className="primary" type="button" disabled={busy} onClick={()=>confirmPurchase(purchaseDetail.id)}>Confirm purchase</button>}{["confirmed","posted"].includes(purchaseDetail.status)&&<><button className="secondary" type="button" onClick={()=>setPurchaseEditing(value=>!value)}>{purchaseEditing?"Close edit":"Edit purchase"}</button><button className="danger-button" type="button" onClick={()=>cancelPurchase(purchaseDetail.id)}>Cancel purchase</button></>}</div></div>
                {!purchaseEditing?<><div className="table-wrap"><table className="data-table"><thead><tr><th>PRODUCT</th><th>HSN</th><th>QTY</th><th>RATE</th><th>DISCOUNT</th><th>GST</th><th>TAXABLE</th><th>TOTAL</th></tr></thead><tbody>{purchaseDetail.lines.map((line,index)=><tr key={`${line.product_id}-${index}`}><td>{line.description}</td><td>{line.hsn_code||"—"}</td><td>{line.quantity}</td><td>{money(line.unit_price_minor,"INR")}</td><td>{money(line.discount_minor,"INR")}</td><td>{(line.gst_rate_bps/100).toFixed(2)}%</td><td>{money(line.taxable_minor||"0","INR")}</td><td>{money(line.line_total_minor||"0","INR")}</td></tr>)}</tbody></table></div><div className="summary-strip"><div><small>Taxable</small><strong>{money(purchaseDetail.taxable_minor,"INR")}</strong></div><div><small>CGST / SGST</small><strong>{money(purchaseDetail.cgst_minor,"INR")} / {money(purchaseDetail.sgst_minor,"INR")}</strong></div><div><small>IGST</small><strong>{money(purchaseDetail.igst_minor,"INR")}</strong></div><div><small>Round-off</small><strong>{money(purchaseDetail.round_off_minor,"INR")}</strong></div><div><small>Paid · {purchaseDetail.payment_status}</small><strong>{money(purchaseDetail.paid_minor,"INR")}</strong></div><div><small>Grand total</small><strong>{money(purchaseDetail.total_minor,"INR")}</strong></div></div></>:<form className="form-grid" onSubmit={savePurchaseEdit}><label>Supplier<select name="supplierId" defaultValue={purchaseDetail.supplier_id}>{suppliers.map(supplier=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label><label>Purchase number<input name="number" defaultValue={purchaseDetail.number} required/></label><label>Supplier invoice number<input name="supplierInvoiceNumber" defaultValue={purchaseDetail.supplier_invoice_number||""}/></label><label>Purchase date<input type="date" name="purchaseDate" defaultValue={purchaseDetail.purchase_date.slice(0,10)} required/></label><label>Due date<input type="date" name="dueDate" defaultValue={purchaseDetail.due_date.slice(0,10)} required/></label><label>Purchase discount (₹)<input type="number" min="0" step="0.01" name="discount" defaultValue={(Math.max(0,Number(purchaseDetail.discount_minor)-purchaseDetail.lines.reduce((sum,line)=>sum+Number(line.discount_minor||0),0))/100).toFixed(2)}/></label>{purchaseDetail.lines.map((line,index)=><div className="invoice-line-row full purchase-line-entry" key={`${line.product_id}-${index}`}><input type="hidden" name="editPurchaseProductId" value={line.product_id}/><label>Product<input value={`${line.description} · ${line.hsn_code||"no HSN"}`} readOnly/></label><label>Qty<input name="editPurchaseQuantity" type="number" min="1" step="1" defaultValue={line.quantity}/></label><label>Rate (₹)<input name="editPurchaseRate" type="number" min="0" step="0.01" defaultValue={(Number(line.unit_price_minor)/100).toFixed(2)}/></label><label>Discount (₹)<input name="editPurchaseLineDiscount" type="number" min="0" step="0.01" defaultValue={(Number(line.discount_minor)/100).toFixed(2)}/></label><label>GST %<input name="editPurchaseGst" type="number" min="0" max="100" step="0.01" defaultValue={(line.gst_rate_bps/100).toFixed(2)}/></label></div>)}<button className="primary full" disabled={busy}>Save purchase changes</button></form>}</section>}
              {purchaseReports&&<section className="panel"><div className="panel-heading"><div><h2>Purchase reports</h2><p className="muted">{purchaseReports.from} to {purchaseReports.to}</p></div><div className="button-row"><label>From<input type="date" value={reportFrom} onChange={event=>setReportFrom(event.target.value)}/></label><label>To<input type="date" value={reportTo} onChange={event=>setReportTo(event.target.value)}/></label><button className="secondary" type="button" onClick={()=>void run(loadPurchaseReports)}>Generate</button></div></div><div className="stats-grid"><div><span>Input CGST</span><strong>{money(purchaseReports.gstInput.cgst_minor,"INR")}</strong></div><div><span>Input SGST</span><strong>{money(purchaseReports.gstInput.sgst_minor,"INR")}</strong></div><div><span>Input IGST</span><strong>{money(purchaseReports.gstInput.igst_minor,"INR")}</strong></div></div><h3>Purchases by supplier</h3>{purchaseReports.bySupplier.map(row=><p key={row.supplier_id}>{row.supplier} · {row.purchase_count} purchases · {money(row.total_minor,"INR")}</p>)}<h3>Purchases by product</h3>{purchaseReports.byProduct.map(row=><p key={row.product_id}>{row.sku} · {row.name} · {row.quantity} units · {money(row.total_minor,"INR")}</p>)}</section>}
            </>
          )}
          {tab === "suppliers" && (
            <>
              <div className="two-column">
                <section className="panel">
                  <div className="panel-heading"><div><h2>Add supplier</h2><p className="muted">Supplier details are stored in the shared, workspace-scoped party master.</p></div><span className="panel-icon">＋</span></div>
                  <form className="form-grid" onSubmit={createSupplier}>
                    <label>Supplier name<input name="name" required maxLength={160}/></label><label>Contact person<input name="contactPerson" maxLength={160}/></label>
                    <label>Phone<input name="phone" type="tel" placeholder="+919876543210" pattern="\+[1-9][0-9]{7,14}"/></label><label>Email<input name="email" type="email"/></label>
                    <label>GSTIN<input name="gstin" maxLength={15} placeholder="33ABCDE1234F1Z5"/></label><label>Opening payable (₹)<input name="openingBalance" type="number" min="0" step="0.01" defaultValue="0.00"/></label>
                    <label className="full">Address<input name="addressLine1"/></label><label className="full">Address line 2<input name="addressLine2"/></label>
                    <div className="form-grid full"><label>City<input name="city"/></label><label>State<input name="state"/></label><label>Postal code<input name="postalCode"/></label></div>
                    <label className="full">Notes<textarea name="notes" rows={3}/></label><button className="primary full" disabled={busy}>Add supplier →</button>
                  </form>
                </section>
                <section className="panel">
                  <div className="panel-heading"><div><h2>Supplier ledger</h2><p className="muted">Opening payable + confirmed purchases − supplier payments.</p></div></div>
                  <label>Choose supplier<select value={selectedSupplierId} onChange={(event)=>loadSupplierLedger(event.target.value)}><option value="">Select supplier</option>{suppliers.map((supplier)=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
                  {supplierLedger&&<>
                    <div className="supplier-ledger-heading"><div><h3>{supplierLedger.supplier.name}</h3><p>{supplierLedger.supplier.contact_person||"Supplier account"} · {supplierLedger.supplier.gstin||"GSTIN not added"}</p></div><button className="secondary" type="button" onClick={()=>setSupplierEditing(value=>!value)}>{supplierEditing?"Close edit":"Edit supplier"}</button></div>
                    {supplierEditing&&<form className="form-grid supplier-edit-form" onSubmit={saveSupplier}>
                      <label>Name<input name="name" defaultValue={supplierLedger.supplier.name} required/></label><label>Contact person<input name="contactPerson" defaultValue={supplierLedger.supplier.contact_person||""}/></label>
                      <label>Phone<input name="phone" defaultValue={supplierLedger.supplier.phone_e164||""}/></label><label>Email<input name="email" type="email" defaultValue={supplierLedger.supplier.email||""}/></label>
                      <label>GSTIN<input name="gstin" defaultValue={supplierLedger.supplier.gstin||""}/></label><label>Opening payable (₹)<input name="openingBalance" type="number" min="0" step="0.01" defaultValue={(Number(supplierLedger.opening_balance_minor)/100).toFixed(2)}/></label>
                      <label className="full">Address<input name="addressLine1" defaultValue={supplierLedger.supplier.address_line1||""}/></label><label className="full">Address line 2<input name="addressLine2" defaultValue={supplierLedger.supplier.address_line2||""}/></label>
                      <div className="form-grid full"><label>City<input name="city" defaultValue={supplierLedger.supplier.city||""}/></label><label>State<input name="state" defaultValue={supplierLedger.supplier.state||""}/></label><label>Postal code<input name="postalCode" defaultValue={supplierLedger.supplier.postal_code||""}/></label></div>
                      <label className="full">Notes<textarea name="notes" defaultValue={supplierLedger.supplier.notes||""} rows={3}/></label><button className="primary full" disabled={busy}>Save supplier changes</button>
                    </form>}
                    <div className="summary-strip"><div><small>Opening balance</small><strong>{money(supplierLedger.opening_balance_minor,"INR")}</strong></div><div><small>Purchases</small><strong>{money(supplierLedger.purchases_minor,"INR")}</strong></div><div><small>Paid</small><strong>{money(supplierLedger.payments_minor,"INR")}</strong></div><div><small>Pending payable</small><strong>{money(supplierLedger.pending_minor,"INR")}</strong></div></div>
                    <form className="form-grid supplier-payment-form" onSubmit={createSupplierPayment}>
                      <input type="hidden" name="supplierId" value={selectedSupplierId}/><strong className="full">Record supplier payment</strong>
                      <label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required/></label><label>Method<select name="paymentMode"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank</option><option value="cheque">Cheque</option></select></label>
                      <label>Against purchase<select name="purchaseId" defaultValue=""><option value="">On-account / advance</option>{purchases.filter(purchase=>purchase.supplier_id===selectedSupplierId&&["confirmed","posted"].includes(purchase.status)&&purchase.payment_status!=="paid").map(purchase=><option key={purchase.id} value={purchase.id}>{purchase.number} · balance {money(Number(purchase.total_minor)-Number(purchase.paid_minor),"INR")}</option>)}</select></label>
                      <label>Reference<input name="reference" required maxLength={100}/></label><label>Date<input name="paidAt" type="date" defaultValue={localDateKey()} required/></label><label className="full">Notes<input name="notes" maxLength={1000}/></label><button className="primary full" disabled={busy}>Record payment</button>
                    </form>
                    <div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>ENTRY</th><th>REFERENCE</th><th>AMOUNT</th></tr></thead><tbody>{supplierLedger.entries.map((entry)=><tr key={`${entry.type}-${entry.id}`}><td>{invoiceDueLabel(entry.date)}</td><td>{entry.type==="purchase"?`Purchase ${entry.number} · ${entry.status}`:`Payment · ${entry.payment_mode}`}</td><td>{entry.reference||entry.number||"On account"}</td><td className={entry.type==="payment"?"inventory-quantity-out":"inventory-quantity-in"}>{entry.type==="payment"?"−":"+"}{money(entry.amount_minor,"INR")}</td></tr>)}</tbody></table></div>
                  </>}
                  {!suppliers.length&&<Empty label="No suppliers yet" description="Add your first supplier to start a payable ledger."/>}
                </section>
              </div>
              <div className="section-heading"><h2>Supplier balances and ageing</h2></div>
              <input className="supplier-search" value={supplierSearch} onChange={event=>setSupplierSearch(event.target.value)} placeholder="Search name, phone, GSTIN or city" aria-label="Search suppliers"/>
              <div className="table-wrap"><table className="data-table"><thead><tr><th>SUPPLIER</th><th>PHONE</th><th>GSTIN</th><th>CITY</th><th>0–30 DAYS</th><th>31–60</th><th>61–90</th><th>90+</th><th>PENDING</th><th></th></tr></thead><tbody>
                {supplierPayables.filter(row=>{const supplier=suppliers.find(item=>item.id===row.id);return !supplierSearch||`${row.name} ${supplier?.phone_e164||""} ${supplier?.gstin||""} ${supplier?.city||""}`.toLowerCase().includes(supplierSearch.toLowerCase());}).map(row=>{const supplier=suppliers.find(item=>item.id===row.id);return <tr key={row.id}><td>{row.name}</td><td>{supplier?.phone_e164||"—"}</td><td>{supplier?.gstin||"—"}</td><td>{supplier?.city||"—"}</td><td>{money(row.days_0_30_minor,"INR")}</td><td>{money(row.days_31_60_minor,"INR")}</td><td>{money(row.days_61_90_minor,"INR")}</td><td>{money(row.days_90_plus_minor,"INR")}</td><td>{money(row.pending_minor,"INR")}</td><td><button className="inline-link" type="button" onClick={()=>loadSupplierLedger(row.id)}>Details</button></td></tr>;})}
              </tbody></table>{!supplierPayables.length&&<Empty label="No supplier balances" description="Supplier opening balances and confirmed purchases will appear here."/>}</div>
            </>
          )}
          {tab === "receivables" && (
            <>
              <div className="stats-grid"><section className="stat-card"><div className="stat-label">TOTAL RECEIVABLE</div><strong>{dashboardSummary.receivable.map(x=>money(x.amount,x.currency)).join(" · ")||money(0,"INR")}</strong></section><section className="stat-card"><div className="stat-label">OVERDUE AMOUNT</div><strong>{money(dashboardSummary.overdue_amount,"INR")}</strong></section><section className="stat-card"><div className="stat-label">DUE TODAY</div><strong>{money(dashboardSummary.due_today,"INR")}</strong></section><section className="stat-card"><div className="stat-label">COLLECTED TODAY</div><strong>{dashboardSummary.todays_collection.map(x=>money(x.amount,x.currency)).join(" · ")||money(0,"INR")}</strong></section><section className="stat-card"><div className="stat-label">COLLECTED THIS MONTH</div><strong>{money(dashboardSummary.collected_month,"INR")}</strong></section></div>
              <section className="panel"><div className="panel-heading"><div><h2>Credit control</h2><p className="muted">Invoices warn on credit limit and 90+ day overdue balances. Enable blocking to stop those invoices.</p></div></div><label className="consent-check"><input type="checkbox" checked={creditBlock} onChange={event=>void api<{block_credit_over_limit:boolean}>("/finance/credit-control","PATCH",{blockCreditOverLimit:event.target.checked}).then(result=>{setCreditBlock(result.block_credit_over_limit);setMessage("Credit control setting saved.");}).catch(error=>setMessage(error instanceof Error?error.message:"Could not update credit control."))}/>Block invoices when a customer exceeds credit control</label></section>
              <section className="panel"><div className="panel-heading"><div><h2>Customer ledger and collection</h2><p className="muted">Record invoice payments or keep the unallocated amount as a customer advance.</p></div></div><div className="form-grid"><label>Choose customer<select value={selectedCustomerId} onChange={event=>loadCustomerLedger(event.target.value)}><option value="">Select a customer</option>{parties.filter(p=>p.kind==="customer").map(p=><option key={p.id} value={p.id}>{p.name} · {p.phone_e164||"no phone"}</option>)}</select></label><label>Search customers<input value={customerSearch} onChange={event=>setCustomerSearch(event.target.value)} placeholder="Name, phone or GSTIN"/></label></div><div className="table-wrap"><table className="data-table"><thead><tr><th>CUSTOMER</th><th>PHONE</th><th>GSTIN</th><th>BILLED</th><th>RECEIVED</th><th>OUTSTANDING</th><th></th></tr></thead><tbody>{customerBalances.filter(row=>{const p=parties.find(item=>item.id===row.id);return !customerSearch||`${row.name} ${p?.phone_e164||""} ${p?.gstin||""}`.toLowerCase().includes(customerSearch.toLowerCase());}).map(row=><tr key={row.id}><td>{row.name}</td><td>{parties.find(p=>p.id===row.id)?.phone_e164||"—"}</td><td>{parties.find(p=>p.id===row.id)?.gstin||"—"}</td><td>{money(row.billed_minor,row.currency||"INR")}</td><td>{money(row.received_minor,row.currency||"INR")}</td><td>{money(row.pending_minor,row.currency||"INR")}</td><td><button className="inline-link" type="button" onClick={()=>loadCustomerLedger(row.id)}>Open ledger</button></td></tr>)}</tbody></table></div></section>
              {customerLedger&&<><div className="stats-grid"><section className="stat-card"><div className="stat-label">OPENING BALANCE</div><strong>{money(customerLedger.opening_balance_minor,"INR")}</strong></section><section className="stat-card"><div className="stat-label">INVOICED</div><strong>{money(customerLedger.invoiced_minor,"INR")}</strong></section><section className="stat-card"><div className="stat-label">COLLECTED</div><strong>{money(customerLedger.paid_minor,"INR")}</strong></section><section className="stat-card"><div className="stat-label">OUTSTANDING</div><strong>{money(customerLedger.pending_minor,"INR")}</strong></section><section className="stat-card"><div className="stat-label">CUSTOMER ADVANCE</div><strong>{money(customerLedger.advance_minor,"INR")}</strong></section></div>
                <form className="panel form-grid" onSubmit={event=>{event.preventDefault();void run(()=>updateCustomerCredit(selectedCustomerId,event.currentTarget));}}><div className="full"><h2>Credit terms · {customerLedger.customer.name}</h2></div><label>Credit days<input name="creditDays" type="number" min="0" max="365" defaultValue={customerLedger.customer.credit_days}/></label><label>Credit limit (₹)<input name="creditLimit" type="number" min="0" step="0.01" defaultValue={(Number(customerLedger.customer.credit_limit_minor)/100).toFixed(2)}/></label><button className="secondary">Save credit terms</button><button className="secondary" type="button" onClick={()=>void downloadWorkbook("customer-ledger")}>Export ledger</button></form>
                <form className="panel form-grid customer-collection-form" onSubmit={collectCustomerPayment}><input type="hidden" name="customerId" value={selectedCustomerId}/><div className="full"><h2>Record payment received</h2><p className="muted">Allocate to one or more invoices; any unallocated remainder is kept as an advance.</p></div><label>Receipt number<input name="receiptNumber" required maxLength={40} placeholder="RCPT-001"/></label><label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required/></label><label>Method<select name="paymentMode"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank</option><option value="cheque">Cheque</option><option value="card">Card</option><option value="other">Other</option></select></label><label>Reference<input name="reference" maxLength={100}/></label><label>Received date<input name="receivedAt" type="date" defaultValue={localDateKey()} required/></label><label>Notes<input name="notes" maxLength={1000}/></label><div className="full allocation-list"><strong>Allocate to pending invoices · optional</strong>{customerLedger.invoices.filter(invoice=>Number(invoice.pending_minor)>0).map(invoice=><label className="allocation-row" key={invoice.id}><input type="hidden" name="allocationInvoiceId" value={invoice.id}/><span><strong>{invoice.number}</strong><small>Due {invoiceDueLabel(invoice.due_at)} · balance {money(invoice.pending_minor,invoice.currency)}</small></span><input name="allocationAmount" type="number" min="0" step="0.01" max={(Number(invoice.pending_minor)/100).toFixed(2)} defaultValue="0.00"/></label>)}</div><button className="primary full" disabled={busy}>Save collection →</button></form>
                <div className="table-wrap"><table className="data-table"><thead><tr><th>INVOICE</th><th>STATUS</th><th>INVOICE DATE</th><th>DUE</th><th>TOTAL</th><th>PAID</th><th>PENDING</th><th></th></tr></thead><tbody>{customerLedger.invoices.map(invoice=><tr key={invoice.id}><td>{invoice.number}</td><td>{invoice.status}</td><td>{invoice.issued_at?invoiceDueLabel(invoice.issued_at):"—"}</td><td>{invoiceDueLabel(invoice.due_at)}</td><td>{money(invoice.total_minor,invoice.currency)}</td><td>{money(invoice.paid_minor,invoice.currency)}</td><td>{money(invoice.pending_minor,invoice.currency)}</td><td>{Number(invoice.pending_minor)>0&&<button className="inline-link" type="button" onClick={()=>void makeReminder(selectedCustomerId,invoice.id)}>WhatsApp reminder</button>}</td></tr>)}</tbody></table>{!customerLedger.invoices.length&&<Empty label="No issued invoices" description="Issued invoices and collections will appear here."/>}</div>
                <div className="table-wrap"><table className="data-table"><thead><tr><th>RECEIPT</th><th>DATE</th><th>MODE</th><th>AMOUNT</th><th>ALLOCATED</th><th>ADVANCE</th><th>REFERENCE</th><th>ACTIONS</th></tr></thead><tbody>{customerLedger.receipts.map(receipt=><tr key={receipt.id}><td>{receipt.receipt_number}</td><td>{invoiceDueLabel(receipt.received_at)}</td><td>{receipt.payment_mode}</td><td>{money(receipt.amount_minor,"INR")}</td><td>{money(receipt.allocated_minor,"INR")}</td><td>{money(receipt.advance_minor,"INR")}</td><td>{receipt.reference}</td><td>{Number(receipt.advance_minor)>0&&<><button className="inline-link" type="button" onClick={()=>void allocateCustomerAdvance(receipt)}>Allocate advance</button> · </>}{roleIn("owner","admin","manager")&&<><button className="inline-link" type="button" onClick={()=>void editCustomerReceipt(receipt)}>Edit amount</button> · </>}{roleIn("owner","admin")&&<button className="inline-link" type="button" onClick={()=>void deleteCustomerReceipt(receipt.id)}>Delete</button>}</td></tr>)}</tbody></table>{!customerLedger.receipts.length&&<p className="muted">No customer receipts yet.</p>}</div>
                <section className="panel receivables-print-surface"><div className="panel-heading"><h2>Running ledger</h2><div className="button-row print-actions"><button className="secondary" type="button" onClick={()=>void downloadWorkbook("customer-ledger")}>Export Excel</button><button className="secondary" type="button" onClick={()=>window.print()}>Print / PDF</button></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>ENTRY</th><th>DEBIT</th><th>CREDIT</th><th>RUNNING BALANCE</th></tr></thead><tbody>{customerLedger.entries.map((entry,index)=><tr key={`${entry.type}-${entry.id}-${index}`}><td>{invoiceDueLabel(entry.date)}</td><td>{entry.description}</td><td>{money(entry.debit_minor,"INR")}</td><td>{money(entry.credit_minor,"INR")}</td><td>{money(entry.running_balance_minor,"INR")}</td></tr>)}</tbody></table></div></section>
                <section className="panel"><h2>WhatsApp reminder history</h2>{reminderHistory.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>TIME</th><th>INVOICE</th><th>MESSAGE</th><th>LINK</th></tr></thead><tbody>{reminderHistory.map(row=><tr key={String(row.id)}><td>{new Date(String(row.created_at)).toLocaleString()}</td><td>{String(row.invoice_number)}</td><td>{String(row.message)}</td><td><a href={String(row.share_url)} target="_blank" rel="noreferrer">Open WhatsApp</a></td></tr>)}</tbody></table></div>:<p className="muted">Generated reminder links will appear here.</p>}</section>
              </>}
              <section className="panel receivables-print-surface"><div className="panel-heading"><div><h2>Outstanding report</h2><p className="muted">Invoice wise balances and ageing buckets.</p></div><div className="button-row print-actions"><button className="secondary" type="button" onClick={()=>void downloadWorkbook("outstanding")}>Export Excel</button><button className="secondary" type="button" onClick={()=>window.print()}>Print / PDF</button></div></div><div className="form-grid print-actions"><label>Customer<select value={outstandingCustomerFilter} onChange={event=>setOutstandingCustomerFilter(event.target.value)}><option value="">All customers</option>{parties.filter(p=>p.kind==="customer").map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Invoice from<input type="date" value={outstandingFrom} onChange={event=>setOutstandingFrom(event.target.value)}/></label><label>Invoice to<input type="date" value={outstandingTo} onChange={event=>setOutstandingTo(event.target.value)}/></label><label>Minimum (₹)<input type="number" min="0" step="0.01" value={outstandingMin} onChange={event=>setOutstandingMin(event.target.value)}/></label><label>Maximum (₹)<input type="number" min="0" step="0.01" value={outstandingMax} onChange={event=>setOutstandingMax(event.target.value)}/></label><label>Sort<select value={outstandingSort} onChange={event=>setOutstandingSort(event.target.value)}><option value="due">Most overdue / due date</option><option value="balance">Highest balance</option></select></label><label className="consent-check"><input type="checkbox" checked={outstandingOverdueOnly} onChange={event=>setOutstandingOverdueOnly(event.target.checked)}/>Overdue only</label></div><div className="stats-grid">{["not_due","0_30","31_60","61_90","90_plus"].map(bucket=><section className="stat-card" key={bucket}><div className="stat-label">{bucket.replace("not_due","NOT DUE").replace("0_30","0–30 DAYS").replace("31_60","31–60 DAYS").replace("61_90","61–90 DAYS").replace("90_plus","90+ DAYS")}</div><strong>{money(outstandingRows.filter(row=>row.ageing_bucket===bucket).reduce((sum,row)=>sum+Number(row.pending_minor),0),"INR")}</strong></section>)}</div><div className="table-wrap"><table className="data-table"><thead><tr><th>CUSTOMER</th><th>INVOICE</th><th>DATE</th><th>DUE DATE</th><th>AMOUNT</th><th>RECEIVED</th><th>BALANCE</th><th>DAYS OVERDUE</th><th>AGEING</th></tr></thead><tbody>{outstandingRows.filter(row=>(!outstandingCustomerFilter||row.customer_id===outstandingCustomerFilter)&&(!outstandingOverdueOnly||row.days_overdue>0)&&(!outstandingFrom||row.invoice_date>=outstandingFrom)&&(!outstandingTo||row.invoice_date<=outstandingTo)&&(!outstandingMin||Number(row.pending_minor)>=Number(outstandingMin)*100)&&(!outstandingMax||Number(row.pending_minor)<=Number(outstandingMax)*100)).sort((a,b)=>outstandingSort==="balance"?Number(b.pending_minor)-Number(a.pending_minor):b.days_overdue-a.days_overdue).map(row=><tr key={row.id}><td>{row.customer}</td><td>{row.number}</td><td>{invoiceDueLabel(row.invoice_date)}</td><td>{invoiceDueLabel(row.due_at)}</td><td>{money(row.total_minor,row.currency)}</td><td>{money(row.received_minor,row.currency)}</td><td>{money(row.pending_minor,row.currency)}</td><td>{row.days_overdue}</td><td>{row.ageing_bucket.replace("not_due","Not due").replace("0_30","0–30 days").replace("31_60","31–60 days").replace("61_90","61–90 days").replace("90_plus","90+ days")}</td></tr>)}</tbody></table>{!outstandingRows.length&&<Empty label="No outstanding invoices" description="Customer invoices with pending balances will appear here."/>}</div></section>
              <div className="two-column"><section className="panel"><div className="panel-heading"><h2>Top customers by balance</h2><button className="secondary" type="button" onClick={()=>void downloadWorkbook("outstanding")}>Export</button></div>{dashboardSummary.top_customers.map(row=><p key={`${row.id}-${row.currency}`}><button className="inline-link" type="button" onClick={()=>loadCustomerLedger(row.id)}>{row.name}</button> · {money(row.pending_minor,row.currency||"INR")}</p>)}</section><section className="panel"><h2>Recent collections</h2>{dashboardSummary.recent_payments.map(row=><p key={row.id}>{invoiceDueLabel(row.received_at)} · {row.customer_name} · {money(row.amount_minor,"INR")} · {row.payment_mode}</p>)}</section></div>
              <section className="panel"><div className="panel-heading"><h2>Collection report by date and mode</h2><div className="button-row"><button className="secondary" type="button" onClick={()=>void loadCollectionReport()}>Apply filters</button><button className="secondary" type="button" onClick={()=>void downloadWorkbook("collections")}>Export Excel</button></div></div><div className="form-grid"><label>From<input type="date" value={collectionFrom} onChange={event=>setCollectionFrom(event.target.value)}/></label><label>To<input type="date" value={collectionTo} onChange={event=>setCollectionTo(event.target.value)}/></label><label>Payment mode<select value={collectionMode} onChange={event=>setCollectionMode(event.target.value)}><option value="">All modes</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank</option><option value="cheque">Cheque</option><option value="card">Card</option><option value="other">Other</option></select></label></div><div className="two-column">{Object.entries(collectionReport.by_mode).map(([mode,total])=><p key={mode}>{mode}: {money(total,"INR")}</p>)}</div><div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>RECEIPT</th><th>CUSTOMER</th><th>MODE</th><th>AMOUNT</th><th>ADVANCE</th></tr></thead><tbody>{collectionReport.rows.map(row=><tr key={String(row.id)}><td>{invoiceDueLabel(String(row.received_at))}</td><td>{String(row.receipt_number)}</td><td>{String(row.customer_name)}</td><td>{String(row.payment_mode)}</td><td>{money(String(row.amount_minor),"INR")}</td><td>{money(String(row.advance_minor),"INR")}</td></tr>)}</tbody></table>{!collectionReport.rows.length&&<p className="muted">No customer collections for this period.</p>}</div></section>
              {!parties.some((party)=>party.kind==="customer")&&<Empty label="No customers yet" description="Add a customer before recording invoice collections."/>}
            </>
          )}
          {tab === "imports" && <>
            <section className="panel"><div className="panel-heading"><div><h2>Import your business data</h2><p className="muted">Upload an Excel workbook or CSV, map its columns, review up to 20 sample rows, then import. Each confirmed batch is saved in one database transaction.</p></div></div>
              <div className="form-grid"><label>Import type<select value={importType} onChange={event=>{setImportType(event.target.value);setImportSourceRows([]);setImportHeaders([]);setImportPreview(null);setImportResult(null);}}><option value="products">Products + opening stock</option><option value="customers">Customers</option><option value="suppliers">Suppliers</option></select></label><label>Duplicate handling<select value={duplicateMode} onChange={event=>{setDuplicateMode(event.target.value);setImportPreview(null);}}><option value="skip">Skip duplicates (recommended)</option><option value="update">Update existing records</option><option value="fail">Report duplicates as errors</option></select></label><div className="button-row"><button className="secondary" type="button" onClick={()=>void downloadTemplate(importType)}>Download Excel template</button><label className="primary file-action">Choose .xlsx / .csv<input id="import-file" type="file" accept=".xlsx,.xls,.csv" onChange={event=>{if(event.target.files?.[0])void importSpreadsheet(event.target.files[0]);}} hidden/></label></div></div>
              {importWorking&&<p className="notice">Processing {importFileName||"spreadsheet"}… Large workbooks may take a moment.</p>}
              {importSourceRows.length>0&&<><div className="import-file-summary"><strong>{importFileName}</strong><span>{importSourceRows.length.toLocaleString()} data rows · showing first {Math.min(20,importSourceRows.length)}</span></div><h3>Map columns</h3><p className="muted">Headers are detected automatically. Change any field mapping if your file uses different column names.</p><div className="import-mapping-grid">{importFields[importType].map(field=><label key={field.key}>{field.label}{field.required?" *":""}<select value={importMapping[field.key]||""} onChange={event=>{setImportMapping(current=>({...current,[field.key]:event.target.value}));setImportPreview(null);}}><option value="">Skip this field</option>{importHeaders.map((header,index)=><option key={`${index}-${header}`} value={header}>{header}</option>)}</select><small>{field.instruction}</small></label>)}</div><h3>Preview · first 20 rows</h3><div className="table-wrap"><table className="data-table"><thead><tr>{importHeaders.map((header,index)=><th key={`${index}-${header}`}>{header}</th>)}</tr></thead><tbody>{importSourceRows.slice(0,20).map((row,index)=><tr key={index}>{importHeaders.map((header,column)=><td key={`${index}-${column}`}>{String(row[header]??"")}</td>)}</tr>)}</tbody></table></div><div className="button-row import-actions"><button className="secondary" type="button" disabled={importWorking} onClick={()=>void previewSpreadsheet()}>Validate all {importSourceRows.length.toLocaleString()} rows</button></div></>}
              {importPreview&&<section className="import-validation"><h3>Validation report</h3><div className="stats-grid"><div className="stat-card"><span>Ready</span><strong>{importPreview.validCount}</strong></div><div className="stat-card"><span>Skipped</span><strong>{importPreview.skippedCount}</strong></div><div className="stat-card"><span>Errors</span><strong>{importPreview.errorCount}</strong></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>ROW</th><th>STATUS</th><th>DETAIL</th></tr></thead><tbody>{importPreview.rows.filter(row=>row.status!=="insert").slice(0,200).map(row=><tr key={row.row}><td>{row.row}</td><td>{row.status}</td><td>{row.message}</td></tr>)}</tbody></table>{!importPreview.rows.some(row=>row.status!=="insert")&&<p className="muted">All rows are valid and ready.</p>}</div><div className="button-row import-actions"><button className="primary" type="button" disabled={importWorking||importPreview.validCount+importPreview.skippedCount===0} onClick={()=>void confirmSpreadsheet()}>Confirm import · {importPreview.validCount} ready, {importPreview.skippedCount} skipped</button><button className="secondary" type="button" onClick={()=>setImportPreview(null)}>Back to mapping</button></div></section>}
              {importResult&&<section className="import-validation"><div className="notice success">Import complete: {importResult.imported} imported, {importResult.skipped} skipped, {importResult.errorCount} errors out of {importResult.total} rows.</div>{importResult.errors.length>0&&<><div className="panel-heading"><h3>Rows needing attention</h3><button className="secondary" type="button" onClick={()=>void downloadImportErrors(importResult.id,importResult.errors)}>Download error report</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>ROW</th><th>STATUS</th><th>REASON</th></tr></thead><tbody>{importResult.errors.map((error,index)=><tr key={`${error.row}-${index}`}><td>{error.row}</td><td>{error.status}</td><td>{error.message}</td></tr>)}</tbody></table></div></>}</section>}
            </section>
            <section className="panel"><div className="panel-heading"><div><h2>Import history</h2><p className="muted">Recent imports for this workspace.</p></div><button className="secondary" type="button" onClick={()=>void api<ImportHistory[]>("/imports/history").then(setImportHistory).catch(error=>setMessage(error.message))}>Refresh history</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>TYPE</th><th>FILE</th><th>ROWS</th><th>IMPORTED</th><th>SKIPPED</th><th>ERRORS</th><th>BY</th><th></th></tr></thead><tbody>{importHistory.map(batch=><tr key={batch.id}><td>{new Date(batch.created_at).toLocaleString()}</td><td>{batch.import_type}</td><td>{batch.file_name}</td><td>{batch.total_rows}</td><td>{batch.success_count}</td><td>{batch.skipped_count}</td><td>{batch.error_count}</td><td>{batch.imported_by||"—"}</td><td>{batch.error_count+batch.skipped_count>0&&<button className="inline-link" type="button" onClick={()=>void downloadImportErrors(batch.id)}>Download errors</button>}</td></tr>)}</tbody></table>{!importHistory.length&&<p className="muted">Completed imports will appear here.</p>}</div></section>
            <section className="panel"><div className="panel-heading"><div><h2>Export and workspace backup</h2><p className="muted">Exports include records in the signed-in workspace only. Backup downloads one Excel workbook with separate sheets.</p></div></div><div className="form-grid"><label>From date<input type="date" value={exportFrom} onChange={event=>setExportFrom(event.target.value)}/></label><label>To date<input type="date" value={exportTo} onChange={event=>setExportTo(event.target.value)}/></label><p className="muted">Date range applies to invoices and purchases.</p></div><div className="button-row export-actions">{[["products","Products + stock"],["customers","Customers + outstanding"],["suppliers","Suppliers + payable"],["invoices","Invoices"],["purchases","Purchases"],["stock-movements","Stock movements"],["customer-payments","Customer payments"],["supplier-payments","Supplier payments"]].map(([kind,label])=><button className="secondary" type="button" key={kind} onClick={()=>void downloadWorkbook(kind)}>Export {label}</button>)}</div><div className="backup-callout"><div><strong>Workspace backup</strong><p className="muted">Includes products, customers, suppliers, invoices, purchases, payments and stock movement history.</p><small>Last export / backup: {lastBackupAt?new Date(lastBackupAt).toLocaleString():"Not yet recorded on this device"}</small></div><button className="primary" type="button" onClick={()=>void downloadWorkbook("backup")}>Download full backup (.xlsx)</button></div></section>
          </>}
          {tab === "team" && <section className="panel">
            <div className="panel-heading"><div><h2>Users, permissions &amp; audit</h2><p className="muted">Invite staff with workspace-scoped roles. Role changes and deactivation apply to active sessions immediately.</p></div><button className="secondary" type="button" onClick={()=>void loadTeam()}>Refresh</button></div>
            <form className="form-grid" onSubmit={inviteWorkspaceUser}>
              <label>Email<input name="email" type="email" placeholder="staff@example.com"/></label>
              <label>Phone (optional)<input name="phoneE164" type="tel" placeholder="+919876543210"/></label>
              <label>Role<select name="role"><option value="cashier">Cashier / Billing Staff</option><option value="inventory_staff">Inventory Staff</option><option value="manager">Manager</option><option value="accountant">Accountant</option><option value="viewer">Viewer</option>{permissions.role==="owner"&&<option value="admin">Admin</option>}</select></label>
              <Button variant="primary" type="submit">Create invitation</Button>
            </form>
            {inviteLink&&<div className="backup-callout"><div><strong>Invitation link</strong><p className="muted">This link expires after seven days and can be accepted once.</p><code>{inviteLink}</code></div><button className="secondary" type="button" onClick={()=>void navigator.clipboard?.writeText(inviteLink).then(()=>setMessage("Invitation link copied."))}>Copy link</button></div>}
            <h3>Workspace members</h3>
            <div className="table-wrap"><table className="data-table"><thead><tr><th>MEMBER</th><th>ROLE</th><th>COST / PROFIT</th><th>INVOICE CANCEL</th><th>ACCESS</th><th></th></tr></thead><tbody>{workspaceMembers.map(m=><tr key={m.user_id}><td>{m.email}<small>{m.phone_e164||""}</small></td><td><select value={m.role} disabled={m.role==="owner"&&permissions.role!=="owner"} onChange={e=>void updateMember(m,"role",e.target.value)}><option value="owner" disabled={permissions.role!=="owner"}>Owner</option><option value="admin">Admin</option><option value="manager">Manager</option><option value="cashier">Cashier / Billing Staff</option><option value="inventory_staff">Inventory Staff</option><option value="accountant">Accountant</option><option value="viewer">Viewer</option></select></td><td><input aria-label={`Cost visibility for ${m.email}`} type="checkbox" checked={m.can_view_cost} disabled={!m.is_active} onChange={e=>void updateMember(m,"canViewCost",e.target.checked)}/></td><td><input aria-label={`Invoice cancellation for ${m.email}`} type="checkbox" checked={m.can_delete_invoices} disabled={!m.is_active} onChange={e=>void updateMember(m,"canDeleteInvoices",e.target.checked)}/></td><td>{m.is_active?"Active":"Deactivated"}</td><td><button className="secondary" type="button" onClick={()=>void updateMember(m,"isActive",!m.is_active)}>{m.is_active?"Deactivate":"Reactivate"}</button></td></tr>)}</tbody></table>{!workspaceMembers.length&&<p className="muted">No members loaded yet.</p>}</div>
            <h3>Pending and recent invitations</h3><div className="table-wrap"><table className="data-table"><thead><tr><th>INVITED TO</th><th>ROLE</th><th>STATUS</th><th>EXPIRES</th><th>CREATED</th></tr></thead><tbody>{workspaceInvites.map(invite=><tr key={invite.id}><td>{invite.email||invite.phone_e164}</td><td>{invite.role.replaceAll("_"," ")}</td><td>{invite.accepted_at?"Accepted":new Date(invite.expires_at)<new Date()?"Expired":"Pending"}</td><td>{new Date(invite.expires_at).toLocaleString()}</td><td>{new Date(invite.created_at).toLocaleString()}</td></tr>)}</tbody></table>{!workspaceInvites.length&&<p className="muted">Invitations you create appear here.</p>}</div>
            <div className="panel-heading"><div><h3>Append-only audit log</h3><p className="muted">Entries cannot be edited or removed from the application.</p></div></div>
            <div className="form-grid team-audit-filters"><label>User<select value={auditUserFilter} onChange={e=>setAuditUserFilter(e.target.value)}><option value="">All users</option>{workspaceMembers.map(m=><option key={m.user_id} value={m.user_id}>{m.email}</option>)}</select></label><label>Action<select value={auditActionFilter} onChange={e=>setAuditActionFilter(e.target.value)}><option value="">All actions</option>{[...new Set(auditEntries.map(a=>a.action))].sort().map(action=><option key={action} value={action}>{action.replaceAll("_"," ")}</option>)}</select></label><label>From<input type="date" value={auditFromFilter} onChange={e=>setAuditFromFilter(e.target.value)}/></label><label>To<input type="date" value={auditToFilter} onChange={e=>setAuditToFilter(e.target.value)}/></label><Button type="button" onClick={()=>void loadTeam()}>Apply audit filters</Button></div>
            {auditEntries.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>TIME</th><th>USER</th><th>EVENT</th><th>ENTITY</th><th>DETAILS</th></tr></thead><tbody>{auditEntries.map(a=><tr key={a.id}><td>{new Date(a.created_at).toLocaleString()}</td><td>{a.actor_email||"System"}</td><td>{a.action.replaceAll("_"," ")}</td><td>{a.entity_type}</td><td><code>{JSON.stringify(a.details)}</code></td></tr>)}</tbody></table></div>:<p className="muted">No audit events match these filters.</p>}
          </section>}
          {tab === "core-reports" && <OwnerReportsView data={reportBundle} from={reportFrom} to={reportTo} preset={reportPreset} canViewCost={permissions.canViewCost} collectedMonth={dashboardSummary.collected_month} customers={parties.filter(p=>p.kind==="customer")} suppliers={suppliers} products={inventoryProducts} customerId={reportCustomerFilter} supplierId={reportSupplierFilter} productId={reportProductFilter} movementType={reportMovementFilter} setCustomerId={setReportCustomerFilter} setSupplierId={setReportSupplierFilter} setProductId={setReportProductFilter} setMovementType={setReportMovementFilter} setFrom={(value)=>{setReportPreset("custom");setReportFrom(value);}} setTo={(value)=>{setReportPreset("custom");setReportTo(value);}} setRange={setReportRange} refresh={()=>void loadReportBundle()} exportRows={(name,rows)=>void exportReportSheet(name,rows)} />}
          {tab === "accounts" && (
            <>
              <div className="two-column">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Add account</h2>
                      <p className="muted">Build your chart of accounts</p>
                    </div>
                    <span className="panel-icon">＋</span>
                  </div>
                  <form onSubmit={createAccount} className="stack-form">
                    <label>
                      Account code
                      <input name="code" placeholder="4000" required />
                    </label>
                    <label>
                      Account name
                      <input name="name" placeholder="Sales revenue" required />
                    </label>
                    <label>
                      Account type
                      <select name="type" defaultValue="income">
                        <option value="asset">Asset</option>
                        <option value="liability">Liability</option>
                        <option value="equity">Equity</option>
                        <option value="income">Income</option>
                        <option value="expense">Expense</option>
                      </select>
                    </label>
                    <button className="primary" disabled={busy}>
                      Add account →
                    </button>
                  </form>
                </section>
                <section className="panel insight">
                  <div className="panel-heading">
                    <h2>Your chart of accounts</h2>
                  </div>
                  <p className="muted">
                    Organize billing accounts with a clear account structure.
                    Journal posting will arrive in a later milestone.
                  </p>
                  <div className="insight-number">
                    {accounts.length}
                    <span>accounts</span>
                  </div>
                </section>
              </div>
              <div className="section-heading">
                <h2>All accounts</h2>
              </div>
              <div className="panel list-panel">
                {accounts.length ? (
                  accounts.map((a) => (
                    <div className="list-row" key={a.id}>
                      <span className="account-code">{a.code}</span>
                      <div>
                        <strong>{a.name}</strong>
                        <small>Account {a.code}</small>
                      </div>
                      <span className="pill">{a.type}</span>
                    </div>
                  ))
                ) : (
                  <Empty
                    label="No accounts yet"
                    description="Create your first account to set up your chart."
                  />
                )}
              </div>
            </>
          )}
          {tab === "money" && <MoneyView api={api} role={permissions.role} canViewProfit={permissions.canViewCost} onNotice={setMessage} onOpenSource={(type,id)=>{
            if(type==="invoice"){void api<any>(`/finance/invoices/${id}`).then(setSelected).then(()=>setTab("invoices")).catch(error=>setMessage(error instanceof Error?error.message:"Invoice could not be opened."));return;}
            if(type==="supplier"){setSelectedSupplierId(id);setTab("suppliers");return;}
            if(type==="credit_note"||type==="debit_note"){setTab("returns");return;}
            if(type==="customer_receipt"){setSelectedCustomerId(id);setTab("receivables");return;}
            if(type==="expense"||type==="account_opening"||type==="cash_verification"){setTab("money");return;}
          }} />}
          {tab === "branches" && <BranchesView api={api} role={permissions.role} currentBranchId={selectedBranchId==="all"?null:selectedBranchId||branches.find(b=>b.is_default)?.id||null} onNotice={setMessage} />}
          {tab === "inventory" && (
            <>
              <div className="stats-grid inventory-stats">
                <section className="stat-card">
                  <div className="stat-label">PRODUCTS <span>▦</span></div>
                  <strong>{inventoryProducts.length}</strong>
                  <small>Items tracked in this workspace</small>
                </section>
                <section className="stat-card">
                  <div className="stat-label">UNITS ON HAND <span>▤</span></div>
                  <strong>{totalStockUnits.toLocaleString("en-IN")}</strong>
                  <small>Current available quantity</small>
                </section>
                <section className="stat-card inventory-alert-card">
                  <div className="stat-label">LOW STOCK <span>!</span></div>
                  <strong>{lowStockProducts.length}</strong>
                  <small>At or below the reorder point</small>
                </section>
              </div>

              <div className="two-column inventory-forms">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Shared product master</h2>
                      <p className="muted">Products created here are immediately available to invoice lines in Billing.</p>
                    </div>
                    <span className="panel-icon">＋</span>
                  </div>
                  <div className="inventory-shared-master-actions">
                    {roleIn("owner","admin","manager","inventory_staff")&&<button className="primary" type="button" onClick={() => { setProductEditing(null); setShowProductForm(true); }}>＋ Add a product</button>}
                    <span className="muted">One product record, one stock balance, shared across both tools.</span>
                  </div>
                </section>

                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Record stock movement</h2>
                      <p className="muted">Receive stock or record a stock out</p>
                    </div>
                    <span className="panel-icon">↕</span>
                  </div>
                  {roleIn("owner","admin","manager","inventory_staff")&&<form className="form-grid" onSubmit={recordInventoryMovement}>
                    <label className="full">
                      Product
                      <select name="productId" defaultValue="" required>
                        <option value="" disabled>Select a product</option>
                        {inventoryProducts
                          .filter((product) => product.is_active)
                          .map((product) => (
                            <option key={product.id} value={product.id}>
                              {product.sku} · {product.barcode} · {product.name} ({product.stock_on_hand} {product.unit})
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Movement
                      <select name="direction" defaultValue="in" onChange={(event) => {
                        const type = event.currentTarget.form?.elements.namedItem("movementType") as HTMLSelectElement | null;
                        if (type) type.value = event.currentTarget.value === "out" ? "correction" : "stock_in";
                      }}>
                        <option value="in">Stock in</option>
                        <option value="out">Stock out</option>
                      </select>
                    </label>
                    <label>
                      Movement type
                      <select name="movementType" defaultValue="stock_in">
                        <option value="stock_in">Stock in</option>
                        <option value="purchase">Purchase receipt</option>
                        <option value="return">Customer return</option>
                        <option value="correction">Manual correction</option>
                        <option value="damage">Damage / write-off</option>
                      </select>
                    </label>
                    <label>
                      Quantity
                      <input name="quantity" type="number" min="1" step="1" required />
                    </label>
                    <label className="full">
                      Reason
                      <input name="reason" placeholder="Purchase receipt, damage, or correction" required maxLength={200} />
                    </label>
                    <div className="inventory-form-submit">
                      <button className="primary" disabled={busy || !inventoryProducts.some((product) => product.is_active)}>
                        Record movement →
                      </button>
                    </div>
                    {!inventoryProducts.some((product) => product.is_active) && (
                      <p className="hint full">Add a product before recording stock.</p>
                    )}
                  </form>}
                </section>
              </div>

              <div className="section-heading inventory-section-heading">
                <div>
                  <h2>Products and stock</h2>
                  <p className="muted">Invoices deduct on issue; edits and cancellations write reversal movements to the stock ledger.</p>
                </div>
                <div className="inventory-list-filters">
                  <label className="inventory-search"><span className="sr-only">Search products</span><input value={productQuery} onChange={(event) => setProductQuery(event.target.value)} placeholder="Search SKU or product" /></label>
                  <label><span className="sr-only">Filter category</span><select value={inventoryCategoryFilter} onChange={(event) => setInventoryCategoryFilter(event.target.value)}><option value="">All categories</option>{inventoryCategories.map((category) => <option value={category} key={category}>{category}</option>)}</select></label>
                  <button className={lowStockOnly ? "secondary-action active-filter" : "secondary-action"} type="button" onClick={() => setLowStockOnly((value) => !value)}>Low stock {lowStockProducts.length}</button>
                </div>
              </div>
              <div className="table-wrap inventory-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>BARCODE</th>
                      <th>PRODUCT</th>
                      <th>CATEGORY</th>
                      <th>ON HAND · RESERVED · AVAILABLE</th>
                      <th>SELLING PRICE</th>
                      {permissions.canViewCost&&<th>STOCK VALUE</th>}
                      <th>STOCK STATUS</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInventoryProducts.map((product) => {
                      const lowStock = product.stock_on_hand <= product.reorder_level;
                      return (
                        <tr key={product.id} className={`${lowStock ? "inventory-low-stock-row" : ""} ${product.stock_on_hand < 0 ? "inventory-negative-stock-row" : ""}`}>
                          <td><strong>{product.sku}</strong></td>
                          <td>{product.barcode||"—"}</td>
                          <td>
                            <strong>{product.name}</strong>
                            <small>{product.unit}{product.hsn_code ? ` · HSN ${product.hsn_code}` : ""}{product.is_sample ? " · SAMPLE" : ""}</small>
                          </td>
                          <td>{product.category || "—"}</td>
                          <td><strong>{product.stock_on_hand.toLocaleString("en-IN")} {product.unit}</strong><small className="muted">{product.reserved_quantity||0} reserved · {product.available_stock??product.stock_on_hand} available</small></td>
                          <td>{money(product.sale_price_minor, "INR")}</td>
                          {permissions.canViewCost&&<td>{money(Number(product.cost_price_minor) * product.stock_on_hand, "INR")}</td>}
                          <td>
                            <span className={`badge ${product.stock_on_hand < 0 ? "overdue" : lowStock ? "overdue" : "paid"}`}>
                              {product.stock_on_hand < 0 ? "Negative stock" : lowStock ? "Low stock" : "In stock"}
                            </span>
                          </td>
                          <td>{roleIn("owner","admin","manager","inventory_staff")&&<button className="secondary-action" type="button" onClick={() => { setProductEditing(product); setShowProductForm(true); }}>Edit</button>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!filteredInventoryProducts.length && (
                  <Empty
                    label={inventoryProducts.length ? "No matching products" : "No products yet"}
                    description={inventoryProducts.length ? "Adjust the product search or category filter." : "Add a product or load clearly marked sample data to start tracking stock."}
                  />
                )}
              </div>

              {roleIn("owner","admin")&&<section className="panel inventory-workspace-settings">
                <div><h2>Workspace stock policy</h2><p className="muted">Drafts do not reserve or reduce stock. This setting is checked when an invoice is issued.</p></div>
                <label className="setting-toggle"><input type="checkbox" checked={inventorySettings.allow_negative_stock} disabled={busy} onChange={(event) => setAllowNegativeStock(event.target.checked)} /><span><strong>Allow negative stock</strong><small>When off, issuing or editing an invoice that exceeds stock is blocked.</small></span></label>
              </section>}
              {roleIn("owner","admin")&&<section className="panel inventory-demo-panel">
                <div><h2>Demo workspace data</h2><p className="muted">Load a realistic Indian trading sample with products, customers, suppliers, ledgers, invoices, purchases and expenses. Sample records are labelled and use the real stock and money ledgers. Later real activity is preserved when removing the sample.</p></div>
                <div>{inventorySettings.sample_data_loaded_at ? <><span className="badge paid">Sample data loaded</span><button className="secondary-action" type="button" disabled={busy} onClick={removeSampleData}>Remove sample data</button></> : <button className="primary" type="button" disabled={busy} onClick={loadSampleData}>Load sample data</button>}</div>
              </section>}

              {showProductForm && (
                <div className="modal-backdrop" onMouseDown={() => { setShowProductForm(false); setProductEditing(null); }}>
                  <section className="modal product-editor-modal" onMouseDown={(event) => event.stopPropagation()}>
                    <div className="modal-top"><div><p className="eyebrow">SHARED PRODUCT MASTER</p><h2>{productEditing ? "Edit product" : "Add a product"}</h2></div><button className="close" type="button" onClick={() => { setShowProductForm(false); setProductEditing(null); }}>×</button></div>
                    <form className="form-grid" key={productEditing?.id || "new-product"} onSubmit={createInventoryProduct}>
                      <label>SKU<input name="sku" defaultValue={productEditing?.sku || ""} placeholder="SKU-001" required maxLength={60} /></label>
                      <label>Barcode<input name="barcode" defaultValue={productEditing?.barcode || ""} placeholder="Auto-generated if blank" maxLength={80} /></label>
                      <label>Product name<input name="productName" defaultValue={productEditing?.name || ""} placeholder="Product name" required maxLength={160} /></label>
                      <label>Category<input name="category" defaultValue={productEditing?.category || ""} placeholder="Office supplies" maxLength={100} /></label>
                      <label>Unit<input name="unit" defaultValue={productEditing?.unit || "pcs"} placeholder="pcs, kg, box" required maxLength={20} /></label>
                      <label>Selling price (₹)<input name="salePrice" type="number" min="0" step="0.01" defaultValue={productEditing ? (Number(productEditing.sale_price_minor) / 100).toFixed(2) : ""} /></label>
                      {permissions.canViewCost&&<label>Cost price (₹)<input name="costPrice" type="number" min="0" step="0.01" defaultValue={productEditing ? (Number(productEditing.cost_price_minor) / 100).toFixed(2) : ""} /></label>}
                      <label>HSN code<input name="hsnCode" defaultValue={productEditing?.hsn_code || ""} maxLength={20} /></label>
                      <label>GST percentage<input name="gstPercent" type="number" min="0" max="100" step="0.01" defaultValue={productEditing ? String(productEditing.gst_rate_bps / 100) : "0"} /></label>
                      <label>Reorder point<input name="reorderLevel" type="number" min="0" step="1" defaultValue={productEditing?.reorder_level ?? 0} required /></label>
                      {productEditing ? <label className="consent-check"><input name="isActive" type="checkbox" defaultChecked={productEditing.is_active} /> Product is active</label> : <label>Opening stock<input name="openingStock" type="number" min="0" step="1" defaultValue="0" required /></label>}
                      <div className="inventory-form-submit full"><button className="primary" disabled={busy}>{productEditing ? "Save product changes" : "Add product"}</button><button className="secondary-action" type="button" onClick={() => { setShowProductForm(false); setProductEditing(null); }}>Cancel</button></div>
                    </form>
                  </section>
                </div>
              )}

              <div className="section-heading inventory-section-heading">
                <div>
                  <h2>Recent stock movements</h2>
                  <p className="muted">Latest receipts, removals and invoice sales</p>
                </div>
              </div>
              <div className="table-wrap inventory-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>PRODUCT</th>
                      <th>MOVEMENT</th>
                      <th>QUANTITY</th>
                      <th>STOCK AFTER</th>
                      <th>REFERENCE</th>
                      <th>CREATED BY</th>
                      <th>REASON</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventoryMovements.map((movement) => (
                      <tr key={movement.id}>
                        <td>{new Date(movement.created_at).toLocaleString()}</td>
                        <td><strong>{movement.sku}</strong><small>{movement.product_name}</small></td>
                        <td>{movement.movement_type === "sale" ? "Invoice sale" : movement.movement_type.replaceAll("_", " ")}</td>
                        <td className={movement.quantity_delta < 0 ? "inventory-quantity-out" : "inventory-quantity-in"}>
                          {movement.quantity_delta > 0 ? "+" : ""}{movement.quantity_delta}
                        </td>
                        <td>{movement.stock_before} → {movement.stock_after}</td>
                        <td>{movement.reference_type === "invoice" || movement.reference_type === "invoice_edit" ? <button className="inline-link" type="button" onClick={() => movement.invoice_id && void openInvoice(movement.invoice_id)}>{movement.reference_type} · {movement.reference_id?.slice(0, 8)}</button> : movement.reference_type || "—"}</td>
                        <td>{movement.created_by_email || "Legacy actor unavailable"}</td>
                        <td>{movement.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!inventoryMovements.length && (
                  <Empty
                    label="No stock movements yet"
                    description="Opening balances, stock receipts and invoice sales will appear here."
                  />
                )}
              </div>
            </>
          )}
          {tab === "recurring" && (
            <>
              <div className="two-column">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>New recurring invoice</h2>
                      <p className="muted">
                        Save a repeat schedule and generate invoices when each
                        period is due.
                      </p>
                    </div>
                    <span className="panel-icon">↻</span>
                  </div>
                  <form className="form-grid" onSubmit={createRecurring}>
                    <label>
                      Customer
                      <select name="customerId" required defaultValue="">
                        <option value="" disabled>
                          Select a customer
                        </option>
                        {parties
                          .filter((p) => p.kind === "customer")
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Schedule name
                      <input
                        name="name"
                        placeholder="Monthly support plan"
                        required
                      />
                    </label>
                    <label>
                      Frequency
                      <select name="frequency" defaultValue="monthly">
                        <option value="monthly">Monthly</option>
                        <option value="yearly">Yearly</option>
                      </select>
                    </label>
                    <label>
                      First invoice date
                      <input
                        name="nextInvoiceDate"
                        type="date"
                        min={dateAfterDays(0)}
                        defaultValue={dateAfterDays(1)}
                        required
                      />
                    </label>
                    <label>
                      Invoice number prefix
                      <input
                        name="prefix"
                        defaultValue="REC-"
                        maxLength={30}
                        required
                      />
                    </label>
                    <label>
                      Payment due after (days)
                      <input
                        name="dueDays"
                        type="number"
                        min="0"
                        max="365"
                        defaultValue="30"
                        required
                      />
                    </label>
                    <label>
                      Currency
                      <select name="currency" defaultValue="INR">
                        <option>INR</option>
                        <option>USD</option>
                        <option>EUR</option>
                        <option>GBP</option>
                      </select>
                    </label>
                    <label>
                      Item description
                      <input
                        name="description"
                        placeholder="Service or product"
                        required
                      />
                    </label>
                    <label>
                      Quantity
                      <input
                        name="quantity"
                        type="number"
                        min="1"
                        step="1"
                        defaultValue="1"
                        required
                      />
                    </label>
                    <label>
                      Unit price
                      <input
                        name="price"
                        type="number"
                        min="0.01"
                        step="0.01"
                        required
                      />
                    </label>
                    <label>
                      Discount
                      <input
                        name="discount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue="0"
                      />
                    </label>
                    <label>
                      CGST rate (%)
                      <input
                        name="cgstPercent"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        defaultValue="0"
                      />
                    </label>
                    <label>
                      SGST rate (%)
                      <input
                        name="sgstPercent"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        defaultValue="0"
                      />
                    </label>
                    <label>
                      IGST rate (%)
                      <input
                        name="igstPercent"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        defaultValue="0"
                      />
                      <small>Use IGST instead of CGST and SGST.</small>
                    </label>
                    <button
                      className="primary full"
                      disabled={busy || customerCount === 0}
                    >
                      Save recurring schedule →
                    </button>
                  </form>
                </section>
                <section className="panel insight">
                  <div className="panel-heading">
                    <h2>Schedule automation</h2>
                  </div>
                  <div className="steps">
                    <div>
                      <span>1</span>
                      <div>
                        <strong>Save your template</strong>
                        <p>
                          Set customer, cadence, tax and the line item to
                          repeat.
                        </p>
                      </div>
                    </div>
                    <div>
                      <span>2</span>
                      <div>
                        <strong>Generate when due</strong>
                        <p>
                          Due schedules generate on workspace sign in and
                          refresh.
                        </p>
                      </div>
                    </div>
                    <div>
                      <span>3</span>
                      <div>
                        <strong>Review and issue</strong>
                        <p>
                          Generated invoices are drafts so you can check them
                          before issuing.
                        </p>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
              <div className="section-heading">
                <div>
                  <h2>Recurring schedules</h2>
                  <p className="muted">
                    {recurringInvoices.length} saved schedules
                  </p>
                </div>
                <button
                  className="secondary-action"
                  onClick={() =>
                    void run(async () => {
                      const result = await api<{
                        created: { number: string }[];
                      }>("/finance/recurring/run-due", "POST");
                      await refresh();
                      setMessage(
                        result.created.length
                          ? `${result.created.length} recurring invoice${result.created.length === 1 ? "" : "s"} generated.`
                          : "No recurring invoices are due today.",
                      );
                    })
                  }
                >
                  Generate due invoices
                </button>
              </div>
              <div className="panel list-panel">
                {recurringInvoices.length ? (
                  recurringInvoices.map((schedule) => (
                    <div className="list-row" key={schedule.id}>
                      <span className="account-code">↻</span>
                      <div>
                        <strong>{schedule.name}</strong>
                        <small>
                          {schedule.customer} · {schedule.frequency} · next{" "}
                          {invoiceDueLabel(schedule.next_invoice_date)}
                        </small>
                      </div>
                      <span
                        className={`badge ${schedule.active ? "issued" : "draft"}`}
                      >
                        {schedule.active ? "Active" : "Paused"}
                      </span>
                      <button
                        className="secondary-action"
                        onClick={() =>
                          void run(async () => {
                            await api(
                              `/finance/recurring/${schedule.id}/toggle`,
                              "POST",
                            );
                            await refresh();
                          })
                        }
                      >
                        {schedule.active ? "Pause" : "Resume"}
                      </button>
                    </div>
                  ))
                ) : (
                  <Empty
                    label="No recurring schedules"
                    description="Create a monthly or yearly billing schedule to start."
                  />
                )}
              </div>
            </>
          )}
          {tab === "commercial-docs" && <CommercialDocumentsView api={api} role={permissions.role} customers={parties.filter(p=>p.kind==="customer")} products={inventoryProducts} exportRows={(name,rows)=>void exportReportSheet(name,rows)} />}
          {tab === "pos" && <PosView api={api} role={permissions.role} products={inventoryProducts} customers={parties.filter(p=>p.kind==="customer")} companyState={organization?.state} refresh={refresh} />}
          {tab === "returns" && <ReturnsView api={api} role={permissions.role} salesReturns={salesReturns} purchaseReturns={purchaseReturns} invoices={invoices.filter(invoice=>["issued","paid"].includes(invoice.status))} customers={parties.filter(p=>p.kind==="customer")} purchases={purchases.filter(p=>["confirmed","posted"].includes(p.status))} products={inventoryProducts} suppliers={suppliers} settings={returnSettings} from={reportFrom} to={reportTo} refresh={refresh} setSettings={setReturnSettings} exportRows={(name,rows)=>void exportReportSheet(name,rows)} />}
          {tab === "credit-notes" && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Credit note register</h2>
                  <p className="muted">
                    Credit notes reduce the remaining balance of an issued
                    invoice and appear as negative GST report lines.
                  </p>
                </div>
              </div>
              <div className="panel list-panel">
                {creditNotes.length ? (
                  creditNotes.map((credit) => (
                    <div className="list-row" key={credit.id}>
                      <span className="account-code">CN</span>
                      <div>
                        <strong>{credit.number}</strong>
                        <small>
                          {credit.customer} · against invoice{" "}
                          {credit.invoice_number} · {credit.reason}
                        </small>
                      </div>
                      <span className="pill">
                        {invoiceDueLabel(credit.issued_at)}
                      </span>
                      <strong>
                        {money(credit.total_minor, credit.currency || "INR")}
                      </strong>
                    </div>
                  ))
                ) : (
                  <Empty
                    label="No credit notes yet"
                    description="Open an issued invoice to create a credit note for an adjustment or return."
                  />
                )}
              </div>
            </>
          )}
          {tab === "reminders" && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Open invoice follow-up</h2>
                  <p className="muted">
                    Only send WhatsApp reminders to customers with a recorded
                    opt-in.
                  </p>
                </div>
              </div>
              <div className="panel list-panel">
                {invoices.filter(
                  (invoice) =>
                    invoice.status === "issued" &&
                    Number(invoice.total_minor) >
                      Number(invoice.paid_minor) +
                        Number(invoice.credited_minor || 0),
                ).length ? (
                  invoices
                    .filter(
                      (invoice) =>
                        invoice.status === "issued" &&
                        Number(invoice.total_minor) >
                          Number(invoice.paid_minor) +
                            Number(invoice.credited_minor || 0),
                    )
                    .map((invoice) => {
                      const overdue =
                        invoice.due_at.slice(0, 10) < localDateKey();
                      const customer = parties.find(
                        (p) => p.id === invoice.customer_id,
                      );
                      return (
                        <div className="list-row" key={invoice.id}>
                          <span className="account-code">
                            {overdue ? "!" : "•"}
                          </span>
                          <div>
                            <strong>
                              {invoice.number} · {invoice.customer}
                            </strong>
                            <small>
                              {overdue
                                ? `Overdue since ${invoiceDueLabel(invoice.due_at)}`
                                : `Due ${invoiceDueLabel(invoice.due_at)}`}{" "}
                              · {customer?.phone_e164 || "No WhatsApp number"}
                            </small>
                          </div>
                          <span
                            className={`badge ${overdue ? "draft" : "issued"}`}
                          >
                            {overdue ? "Overdue" : "Open"}
                          </span>
                          <strong>
                            {money(
                              Number(invoice.total_minor) -
                                Number(invoice.paid_minor) -
                                Number(invoice.credited_minor || 0),
                              invoice.currency,
                            )}
                          </strong>
                          <button
                            className="secondary-action"
                            disabled={
                              busy ||
                              whatsAppMissing.length > 0 ||
                              !customer?.phone_e164 ||
                              !customer?.whatsapp_opt_in_at
                            }
                            onClick={() => sendWhatsApp(invoice.id, "reminder")}
                          >
                            Send reminder
                          </button>
                          <button
                            className="secondary-action"
                            onClick={() => void openInvoice(invoice.id)}
                          >
                            View invoice
                          </button>
                        </div>
                      );
                    })
                ) : (
                  <Empty
                    label="No open invoices"
                    description="Issued invoices with an unpaid balance will appear here."
                  />
                )}
              </div>
            </>
          )}
          {tab === "reports" && (
            <>
              <section className="panel report-controls">
                <div>
                  <h2>GST sales register</h2>
                  <p className="muted">
                    Issued invoices and credit notes by issue date, with GSTIN,
                    taxable value, tax split and total.
                  </p>
                </div>
                <div className="form-grid">
                  <label>
                    From
                    <input
                      type="date"
                      value={reportFrom}
                      onChange={(event) => setReportFrom(event.target.value)}
                    />
                  </label>
                  <label>
                    To
                    <input
                      type="date"
                      value={reportTo}
                      onChange={(event) => setReportTo(event.target.value)}
                    />
                  </label>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void run(loadGstReport)}
                  >
                    Generate report
                  </button>
                  <button
                    className="secondary-action"
                    disabled={!gstRows.length}
                    onClick={downloadGstCsv}
                  >
                    Download CSV
                  </button>
                </div>
              </section>
              {gstRows.length > 0 && (
                <div className="panel list-panel report-list">
                  <div className="report-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Type / number</th>
                          <th>Customer</th>
                          <th>GSTIN</th>
                          <th>Date</th>
                          <th>Taxable</th>
                          <th>CGST</th>
                          <th>SGST</th>
                          <th>IGST</th>
                          <th>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {gstRows.map((row, index) => (
                          <tr
                            key={`${row.document_type}-${row.number}-${index}`}
                          >
                            <td>
                              {row.document_type === "credit_note"
                                ? "Credit note · "
                                : "Invoice · "}
                              {row.number}
                            </td>
                            <td>{row.customer}</td>
                            <td>{row.customer_gstin || "—"}</td>
                            <td>{invoiceDueLabel(row.invoice_date)}</td>
                            <td>{money(row.taxable_minor, row.currency)}</td>
                            <td>{money(row.cgst_minor, row.currency)}</td>
                            <td>{money(row.sgst_minor, row.currency)}</td>
                            <td>{money(row.igst_minor, row.currency)}</td>
                            <td>{money(row.total_minor, row.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {!gstRows.length && (
                <div className="panel report-empty">
                  <Empty
                    label="Build a GST report"
                    description="Choose a date range and generate the report to review the sales register or download CSV."
                  />
                </div>
              )}
            </>
          )}
          {tab === "whatsapp" && (
            <div className="two-column">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Company WhatsApp sender</h2>
                    <p className="muted">
                      Connect this workspace to its own WhatsApp Business
                      Account.
                    </p>
                  </div>
                  <span className="panel-icon">◉</span>
                </div>
                {whatsAppConnection?.connected ? (
                  <div className="whatsapp-connection-summary">
                    <span className="whatsapp-ready ready">Connected</span>
                    <h3>{whatsAppConnection.display_name}</h3>
                    <p>{whatsAppConnection.display_phone_number}</p>
                    <p className="muted">
                      {whatsAppConnection.display_name_verified
                        ? "Meta verified this WhatsApp display name."
                        : "The shop name is shown in Velrona while Meta approval is pending; recipients may see the current Meta-approved name."}
                    </p>
                    <p className="muted">
                      Connected{" "}
                      {whatsAppConnection.connected_at
                        ? new Date(
                            whatsAppConnection.connected_at,
                          ).toLocaleString()
                        : ""}
                    </p>
                    <button
                      className="secondary-action"
                      disabled={busy}
                      onClick={disconnectShopWhatsApp}
                    >
                      Disconnect this number
                    </button>
                  </div>
                ) : (
                  <div className="whatsapp-connection-summary">
                    <span className="whatsapp-ready not-ready">
                      {whatsAppConnection?.revocation_pending
                        ? "Disabled · Meta revocation pending"
                        : "Not connected"}
                    </span>
                    {whatsAppConnection?.revocation_error && (
                      <p className="error-text">
                        Meta could not confirm access removal:{" "}
                        {whatsAppConnection.revocation_error}
                      </p>
                    )}
                    <p className="muted">
                      Customers will see the name registered to the connected
                      WhatsApp Business number. Connect this shop’s own number
                      so its invoices use its brand.
                    </p>
                    {whatsAppConnection?.revocation_pending ? (
                      <button
                        className="secondary-action"
                        disabled={busy}
                        onClick={disconnectShopWhatsApp}
                      >
                        Retry Meta revocation
                      </button>
                    ) : (
                      <>
                        {(!whatsAppConnection?.embedded_signup_ready ||
                          !process.env.NEXT_PUBLIC_META_APP_ID ||
                          !process.env.NEXT_PUBLIC_META_CONFIG_ID) && (
                          <div className="whatsapp-note">
                            <strong>
                              Meta setup is required before connecting.
                            </strong>
                            <p>
                              Configure API environment values:{" "}
                              {[
                                ...(whatsAppConnection?.signup_missing || []),
                                ...(!process.env.NEXT_PUBLIC_META_APP_ID
                                  ? ["NEXT_PUBLIC_META_APP_ID"]
                                  : []),
                                ...(!process.env.NEXT_PUBLIC_META_CONFIG_ID
                                  ? ["NEXT_PUBLIC_META_CONFIG_ID"]
                                  : []),
                              ].join(", ") || "check Meta app configuration"}
                              .
                            </p>
                          </div>
                        )}
                        <button
                          className="primary"
                          disabled={
                            busy ||
                            !whatsAppConnection?.embedded_signup_ready ||
                            !process.env.NEXT_PUBLIC_META_APP_ID ||
                            !process.env.NEXT_PUBLIC_META_CONFIG_ID
                          }
                          onClick={connectShopWhatsApp}
                        >
                          Connect WhatsApp Business →
                        </button>
                      </>
                    )}
                  </div>
                )}
              </section>
              <section className="panel insight">
                <div className="panel-heading">
                  <h2>How shop branding works</h2>
                </div>
                <div className="steps">
                  <div>
                    <span>1</span>
                    <div>
                      <strong>Connect the shop’s Meta account</strong>
                      <p>
                        The business owner completes Meta Embedded Signup in
                        this workspace.
                      </p>
                    </div>
                  </div>
                  <div>
                    <span>2</span>
                    <div>
                      <strong>Meta approves its sender name</strong>
                      <p>
                        The connected number’s approved WhatsApp Business
                        display name is what customers see.
                      </p>
                    </div>
                  </div>
                  <div>
                    <span>3</span>
                    <div>
                      <strong>Send billing messages</strong>
                      <p>
                        Invoice, reminder and receipt messages are routed
                        through this company’s connected number.
                      </p>
                    </div>
                  </div>
                </div>
                <p className="whatsapp-note">
                  Access tokens are encrypted by the API. Never paste a Meta
                  token into a customer profile or share it in chat.
                </p>
              </section>
            </div>
          )}
          {tab === "platform" && platformAdmin && (
            <>
            <section className="panel platform-availability-panel">
              <div className="panel-heading">
                <div>
                  <h2>Platform availability</h2>
                  <p className="muted">Control the live status shown on the Velrona One tool selector.</p>
                </div>
                <span className="panel-icon">◉</span>
              </div>
              <div className="platform-availability-grid">
                {(["billing", "inventory"] as const).map((module) => {
                  const status = platformModuleStatuses.find((item) => item.module_key === module);
                  const down = status?.status === "down";
                  const label = module === "billing" ? "Billing & invoicing" : "Inventory & stock";
                  return (
                    <article className="platform-module-card" key={module}>
                      <div className="platform-module-heading">
                        <div><strong>{label}</strong><small>{module === "billing" ? "Invoices, payments and GST" : "Products and stock movements"}</small></div>
                        <span className={`whatsapp-ready ${down ? "not-ready" : "ready"}`}>{down ? "Down" : "Operational"}</span>
                      </div>
                      {down ? (
                        <p className="platform-downtime-copy">{status?.message || "Temporarily unavailable"}</p>
                      ) : (
                        <label className="platform-downtime-input">Downtime notice <span className="field-optional">Optional · up to 240 characters</span><input maxLength={240} placeholder="Scheduled maintenance, service issue…" value={platformStatusMessages[module]} onChange={(event) => setPlatformStatusMessages((current) => ({ ...current, [module]: event.target.value }))} /></label>
                      )}
                      <button className={down ? "primary platform-restore-button" : "secondary-action platform-down-button"} disabled={busy} onClick={() => updatePlatformModuleStatus(module, down ? "operational" : "down")}>
                        {down ? "Mark operational" : "Mark downtime"}
                      </button>
                      {status && <small className="platform-status-updated">Updated {new Date(status.updated_at).toLocaleString()}</small>}
                    </article>
                  );
                })}
              </div>
            </section>
            <section className="panel list-panel report-list">
              <div className="panel-heading">
                <div>
                  <h2>Company access control</h2>
                  <p className="muted">
                    Suspend a workspace to block all ERP API access and billing
                    messages. WhatsApp revocation is attempted with Meta; failed
                    attempts remain disabled in Velrona and can be retried here.
                  </p>
                </div>
                <span className="panel-icon">⌘</span>
              </div>
              <div className="report-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>License</th>
                      <th>Expires</th>
                      <th>WhatsApp</th>
                      <th>Control</th>
                    </tr>
                  </thead>
                  <tbody>
                    {platformOrganizations.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.trade_name || item.name}</strong>
                          <small className="muted">{item.name}</small>
                        </td>
                        <td>
                          <span
                            className={`whatsapp-ready ${item.license_status === "suspended" ? "not-ready" : "ready"}`}
                          >
                            {item.license_status}
                          </span>
                        </td>
                        <td>
                          {new Date(item.expires_at).toLocaleDateString()}
                        </td>
                        <td>
                          {item.display_phone_number ? (
                            <>
                              <span>{item.display_phone_number}</span>
                              <small className="muted">
                                {item.whatsapp_state}
                              </small>
                              {item.revocation_error && (
                                <small className="error-text">
                                  {item.revocation_error}
                                </small>
                              )}
                            </>
                          ) : (
                            "Not connected"
                          )}
                        </td>
                        <td>
                          <div className="platform-actions">
                            {item.license_status === "suspended" ? (
                              <>
                                <input
                                  aria-label={`License expiry for ${item.name}`}
                                  type="date"
                                  min={localDateKey()}
                                  value={licenseDates[item.id] || ""}
                                  onChange={(event) =>
                                    setLicenseDates((current) => ({
                                      ...current,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                />
                                <button
                                  className="primary"
                                  disabled={busy}
                                  onClick={() => reactivateOrganization(item)}
                                >
                                  Restore access
                                </button>
                              </>
                            ) : (
                              <button
                                className="secondary-action"
                                disabled={busy}
                                onClick={() => suspendOrganization(item)}
                              >
                                Suspend workspace
                              </button>
                            )}
                            {item.display_phone_number &&
                              item.whatsapp_state === "active" &&
                              item.license_status !== "suspended" && (
                                <button
                                  className="secondary-action"
                                  disabled={busy}
                                  onClick={() =>
                                    revokeOrganizationWhatsApp(item)
                                  }
                                >
                                  Revoke WhatsApp
                                </button>
                              )}
                            {item.display_phone_number &&
                              item.whatsapp_state !== "active" && (
                                <button
                                  className="secondary-action"
                                  disabled={busy}
                                  onClick={() =>
                                    revokeOrganizationWhatsApp(item)
                                  }
                                >
                                  Retry Meta revoke
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!platformOrganizations.length && (
                <p className="muted">No company workspaces found.</p>
              )}
            </section>
            </>
          )}
        </main>
      </div>
      <PwaInstallHint />
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {mobileNavItems.map((item) => <button key={item.key} type="button" className={tab === item.key ? "active" : ""} aria-current={tab === item.key ? "page" : undefined} onClick={() => { setTab(item.key); setSelected(null); setShowInlineCustomer(false); setMessage(""); setMobileMoreOpen(false); }}><NavIcon kind={item.key} /><span>{item.label}</span></button>)}
        <button type="button" className={mobileMoreOpen ? "active" : ""} aria-expanded={mobileMoreOpen} aria-controls="mobile-more-menu" onClick={() => setMobileMoreOpen((open) => !open)}><span className="mobile-more-dots" aria-hidden="true">•••</span><span>More</span></button>
      </nav>
      {mobileMoreOpen && <div className="mobile-more-backdrop" onMouseDown={() => setMobileMoreOpen(false)}><section id="mobile-more-menu" className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="More sections" onMouseDown={(event) => event.stopPropagation()}><div className="mobile-more-heading"><strong>All sections</strong><button type="button" aria-label="Close menu" onClick={() => setMobileMoreOpen(false)}>×</button></div>{visibleNavGroups.map((group) => { const items = group.items.filter((key) => !mobileMainTabs.has(key)); if (!items.length) return null; return <div className="mobile-more-group" key={group.label}><span>{group.label}</span>{items.map((key) => { const item = nav.find((entry) => entry.key === key); if (!item) return null; return <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => { setTab(key); setSelected(null); setShowInlineCustomer(false); setMessage(""); setMobileMoreOpen(false); }}><NavIcon kind={key} /><span>{item.label}</span></button>; })}</div>; })}<div className="mobile-more-footer"><button type="button" onClick={() => { setMessage(""); setOnboardingStep("tools"); setMobileMoreOpen(false); }}>Switch tool</button><button type="button" onClick={signOut}>Sign out</button></div></section></div>}
      {selected && (
        <div className="modal-backdrop" onMouseDown={() => setSelected(null)}>
          <section
            className="modal"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-top">
              <div>
                <p className="eyebrow">INVOICE DETAILS</p>
                <h2>{selected.number}</h2>
              </div>
              <button className="close" onClick={() => setSelected(null)}>
                ×
              </button>
            </div>
            <button
              className="print-invoice"
              type="button"
              onClick={() => window.print()}
            >
              Download / print invoice PDF
            </button>
            {selected.status !== "draft" && selected.status !== "void" && (
              <button
                className="secondary-action"
                type="button"
                onClick={() => emailInvoice(selected)}
              >
                Email invoice
              </button>
            )}
            {selected.status !== "draft" && selected.status !== "void" && (
              <button className="secondary-action" type="button" disabled={busy} onClick={() => createInvoiceShareLink(selected)}>
                Create WhatsApp share link
              </button>
            )}
            {sharedInvoiceUrl && selected.status !== "draft" && selected.status !== "void" && (
              <div className="invoice-share-link">
                <label>Secure customer link <input readOnly value={sharedInvoiceUrl} onFocus={(event) => event.currentTarget.select()} /></label>
                <a className="secondary-action" target="_blank" rel="noreferrer" href={`https://wa.me/${(selected.customer_phone_e164 || "").replace(/\D/g, "")}?text=${encodeURIComponent(`Invoice ${selected.number} from ${organization?.trade_name || organization?.name || "Velrona One"}: ${sharedInvoiceUrl}`)}`}>
                  Share on WhatsApp
                </a>
              </div>
            )}
            <article className="invoice-paper">
              <header className="invoice-paper-header">
                <div className="invoice-supplier">
                  <span className="invoice-document-kicker">SUPPLIER</span>
                  <h2>
                    {organization?.trade_name ||
                      organization?.name ||
                      "Your company"}
                  </h2>
                  {organization?.trade_name && (
                    <p>(A unit of {organization.name})</p>
                  )}
                  <p>
                    {[
                      organization?.address_line1,
                      organization?.address_line2,
                      organization?.city,
                      organization?.state,
                      organization?.postal_code,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {organization?.pan && <p>PAN: {organization.pan}</p>}
                  {organization?.gstin && <p>GSTIN: {organization.gstin}</p>}
                  {organization?.billing_email && (
                    <p>{organization.billing_email}</p>
                  )}
                  {organization?.phone_e164 && <p>{organization.phone_e164}</p>}
                </div>
                <div className="invoice-paper-title">
                  <span>
                    {organization?.gstin ? "TAX INVOICE" : "INVOICE"}
                    {Object.keys(collectedByMode).length > 1
                      ? " · CONSOLIDATED"
                      : ""}
                  </span>
                  <h2>{selected.number}</h2>
                  <span className={`badge ${selected.status}`}>
                    {selected.status}
                  </span>
                </div>
              </header>
              <div className="invoice-meta-grid">
                <div>
                  <span>Invoice date</span>
                  <strong>
                    {invoiceDueLabel(selected.issued_at || selected.created_at)}
                  </strong>
                </div>
                <div>
                  <span>Due date</span>
                  <strong>{invoiceDueLabel(selected.due_at)}</strong>
                </div>
                <div>
                  <span>Billing period</span>
                  <strong>{billingPeriodLabel(selected.billing_period)}</strong>
                </div>
                <div>
                  <span>Place of supply</span>
                  <strong>{selected.place_of_supply_state || selected.customer_state || "—"}</strong>
                </div>
                <div>
                  <span>Tax type</span>
                  <strong>{selected.supply_type === "inter_state" ? "IGST · inter-state" : "CGST + SGST · intra-state"}</strong>
                </div>
                <div>
                  <span>Reverse charge</span>
                  <strong>{selected.reverse_charge ? "Yes" : "No"}</strong>
                </div>
                <div>
                  <span>Payment mode</span>
                  <strong>
                    {Object.keys(collectedByMode).length > 1
                      ? "Consolidated"
                      : Object.keys(collectedByMode).length === 1
                        ? paymentModeLabel(Object.keys(collectedByMode)[0])
                        : "—"}
                  </strong>
                </div>
                <div>
                  <span>Transaction ref.</span>
                  <strong>
                    {selected.payments
                      .map((payment) => payment.reference)
                      .join(", ") || "—"}
                  </strong>
                </div>
              </div>
              <section className="invoice-bill-to">
                <span className="invoice-document-kicker">BILL TO</span>
                <strong>{selected.customer_name}</strong>
                {selected.customer_gstin && (
                  <span>GSTIN: {selected.customer_gstin}</span>
                )}
                {selected.customer_email && (
                  <span>{selected.customer_email}</span>
                )}
                {[
                  selected.customer_address_line1,
                  selected.customer_address_line2,
                  selected.customer_city,
                  selected.customer_state,
                  selected.customer_postal_code,
                  selected.customer_country_code,
                ].filter(Boolean).length > 0 && (
                  <span>
                    {[
                      selected.customer_address_line1,
                      selected.customer_address_line2,
                      selected.customer_city,
                      selected.customer_state,
                      selected.customer_postal_code,
                      selected.customer_country_code,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                )}
              </section>
              <div className="invoice-items-wrap">
                <table className="invoice-items-table">
                  <thead>
                    <tr>
                      <th>S No.</th>
                      <th>Description of goods / services</th>
                      <th>HSN</th>
                      <th>GST</th>
                      <th>Qty</th>
                      <th>Rate</th>
                      <th>Taxable value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.lines.map((line, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td>{line.description}</td>
                        <td>{line.hsn_code || selected.sac_code || "—"}</td>
                        <td>{percentFromBps(line.gst_rate_bps || 0)}%</td>
                        <td>{line.quantity}</td>
                        <td>
                          {money(line.unit_price_minor, selected.currency)}
                        </td>
                        <td>
                          <strong>
                            {money(
                              line.taxable_minor ?? Number(line.unit_price_minor) * line.quantity,
                              selected.currency,
                            )}
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={6}>Subtotal</th>
                      <td>
                        {money(
                          selected.lines.reduce(
                            (sum, line) =>
                              sum +
                              Number(line.unit_price_minor) * line.quantity,
                            0,
                          ),
                          selected.currency,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th colSpan={6}>Less: discount</th>
                      <td>
                        {money(selected.discount_minor || 0, selected.currency)}
                      </td>
                    </tr>
                    <tr>
                      <th colSpan={6}>
                        CGST @ {percentFromBps(selected.cgst_rate_bps || 0)}
                      </th>
                      <td>
                        {money(selected.cgst_minor || 0, selected.currency)}
                      </td>
                    </tr>
                    <tr>
                      <th colSpan={6}>
                        SGST @ {percentFromBps(selected.sgst_rate_bps || 0)}
                      </th>
                      <td>
                        {money(selected.sgst_minor || 0, selected.currency)}
                      </td>
                    </tr>
                    <tr>
                      <th colSpan={6}>
                        IGST @ {percentFromBps(selected.igst_rate_bps || 0)}
                      </th>
                      <td>
                        {money(selected.igst_minor || 0, selected.currency)}
                      </td>
                    </tr>
                    <tr className="invoice-grand-total">
                      <th colSpan={6}>Round-off</th>
                      <td>{money(selected.round_off_minor || 0, selected.currency)}</td>
                    </tr>
                    <tr className="invoice-grand-total">
                      <th colSpan={6}>TOTAL AMOUNT</th>
                      <td>{money(selected.total_minor, selected.currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="invoice-summary-grid">
                <section>
                  <h3>Collection summary</h3>
                  {Object.keys(collectedByMode).length ? (
                    Object.entries(collectedByMode).map(([mode, amount]) => (
                      <div className="invoice-summary-row" key={mode}>
                        <span>{paymentModeLabel(mode)} collected</span>
                        <strong>{money(amount, selected.currency)}</strong>
                      </div>
                    ))
                  ) : (
                    <div className="invoice-summary-row">
                      <span>No payments recorded</span>
                      <strong>{money(0, selected.currency)}</strong>
                    </div>
                  )}
                  <div className="invoice-summary-row invoice-summary-total">
                    <span>Total collection</span>
                    <strong>{money(totalCollected, selected.currency)}</strong>
                  </div>
                </section>
                <section>
                  <h3>Tax summary</h3>
                  <div className="invoice-summary-row">
                    <span>Total taxable value</span>
                    <strong>
                      {money(
                        selected.taxable_minor || selected.total_minor,
                        selected.currency,
                      )}
                    </strong>
                  </div>
                  <div className="invoice-summary-row">
                    <span>
                      Total CGST ({percentFromBps(selected.cgst_rate_bps || 0)})
                    </span>
                    <strong>
                      {money(selected.cgst_minor || 0, selected.currency)}
                    </strong>
                  </div>
                  <div className="invoice-summary-row">
                    <span>
                      Total SGST ({percentFromBps(selected.sgst_rate_bps || 0)})
                    </span>
                    <strong>
                      {money(selected.sgst_minor || 0, selected.currency)}
                    </strong>
                  </div>
                  <div className="invoice-summary-row">
                    <span>
                      Total IGST ({percentFromBps(selected.igst_rate_bps || 0)})
                    </span>
                    <strong>
                      {money(selected.igst_minor || 0, selected.currency)}
                    </strong>
                  </div>
                  <div className="invoice-summary-row invoice-summary-total">
                    <span>Total GST</span>
                    <strong>
                      {money(
                        Number(selected.cgst_minor || 0) +
                          Number(selected.sgst_minor || 0) +
                          Number(selected.igst_minor || 0),
                        selected.currency,
                      )}
                    </strong>
                  </div>
                </section>
              </div>
              <div className="invoice-balance-row">
                <span>
                  Paid {money(selected.paid_minor, selected.currency)}
                </span>
                <strong>
                  Balance due{" "}
                  {money(
                    Number(selected.total_minor) -
                      Number(selected.paid_minor) -
                      Number(selected.credited_minor || 0),
                    selected.currency,
                  )}
                </strong>
              </div>
              <p className="invoice-total-words"><strong>Amount in words:</strong> {selected.total_words || "Amount in words is available on newly issued GST invoices."}</p>
              <footer className="invoice-paper-footer">
                Generated by Velrona One · Billing ERP
              </footer>
            </article>
            {roleIn("owner","admin","manager") && (selected.status === "draft" || selected.status === "issued") && Number(selected.paid_minor) === 0 && !invoiceEditMode && (
              <button className="secondary-action" type="button" onClick={() => setInvoiceEditMode(true)}>
                Edit invoice items
              </button>
            )}
            {roleIn("owner","admin","manager") && invoiceEditMode && (selected.status === "draft" || selected.status === "issued") && (
              <form className="panel invoice-edit-panel" onSubmit={(event) => updateInvoiceLines(event, selected)}>
                <div className="panel-heading"><div><h3>Edit invoice items</h3><p className="muted">Finalized invoice edits reverse old stock and apply the new quantities in the same transaction.</p></div></div>
                {selected.lines.map((line, index) => {
                  const product = inventoryProducts.find((item) => item.id === line.product_id);
                  return (
                    <div className="invoice-line-row" key={`${line.product_id || "service"}-${index}`}>
                      <label>Description<input name="editDescription" defaultValue={line.description} required maxLength={500} /></label>
                      <label>Quantity<input name="editQuantity" type="number" min="1" step="1" defaultValue={line.quantity} required /></label>
                      <label>Unit price<input name="editPrice" type="number" min="0" step="0.01" defaultValue={(Number(line.unit_price_minor) / 100).toFixed(2)} required /></label>
                      <small>{product ? `${product.sku} · current stock ${product.stock_on_hand} ${product.unit}` : "Service line (not stock tracked)"}</small>
                    </div>
                  );
                })}
                <div className="invoice-edit-actions"><button className="primary" disabled={busy}>Save invoice changes</button><button className="secondary-action" type="button" onClick={() => setInvoiceEditMode(false)}>Discard</button></div>
              </form>
            )}
            {permissions.canDeleteInvoices && (selected.status === "draft" || selected.status === "issued") && Number(selected.paid_minor) === 0 && (
              <button className="secondary-action invoice-cancel-action" type="button" disabled={busy} onClick={() => cancelInvoice(selected.id)}>
                Cancel invoice and restore stock
              </button>
            )}
            {selected.status === "draft" && (
              <button
                className="primary wide"
                disabled={busy}
                onClick={() => issueInvoice(selected.id)}
              >
                Issue invoice →
              </button>
            )}
            {selected.status !== "draft" &&
              Number(selected.total_minor) -
                Number(selected.paid_minor) -
                Number(selected.credited_minor || 0) >
                0 && (
                <form
                  className="payment-form credit-note-form"
                  onSubmit={(event) => createCreditNote(event, selected)}
                >
                  <h3>Issue a credit note</h3>
                  <p className="muted">
                    Reduce the unpaid amount for a return, billing correction,
                    or agreed adjustment.
                  </p>
                  <div className="form-grid">
                    <label>
                      Credit note number
                      <input
                        name="creditNumber"
                        placeholder="CN-2026-001"
                        required
                      />
                    </label>
                    <label>
                      Credit amount
                      <input
                        name="creditAmount"
                        type="number"
                        min="0.01"
                        max={(
                          (Number(selected.total_minor) -
                            Number(selected.paid_minor) -
                            Number(selected.credited_minor || 0)) /
                          100
                        ).toFixed(2)}
                        step="0.01"
                        required
                      />
                    </label>
                    <label className="full">
                      Reason
                      <input
                        name="creditReason"
                        placeholder="Returned goods or invoice correction"
                        required
                      />
                    </label>
                  </div>
                  <button className="secondary-action" disabled={busy}>
                    Issue credit note
                  </button>
                  {selected.credits.length > 0 && (
                    <div className="whatsapp-history">
                      <strong>Credit notes for this invoice</strong>
                      {selected.credits.map((credit) => (
                        <div className="whatsapp-history-row" key={credit.id}>
                          <span>
                            {credit.number} · {credit.reason}
                          </span>
                          <strong>
                            {money(credit.total_minor, selected.currency)}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </form>
              )}
            <section className="whatsapp-card">
              <div className="whatsapp-card-heading">
                <div>
                  <h3>WhatsApp billing messages</h3>
                  <p className="muted">
                    {selected.customer_phone_e164 || "No WhatsApp number saved"}
                    {selected.customer_whatsapp_opt_in_at
                      ? ` · Opted in ${new Date(selected.customer_whatsapp_opt_in_at).toLocaleDateString()}`
                      : " · Customer consent not recorded"}
                  </p>
                </div>
                <span
                  className={`whatsapp-ready ${whatsAppMissing.length ? "not-ready" : "ready"}`}
                >
                  {whatsAppMissing.length ? "Setup needed" : "Ready"}
                </span>
              </div>
              {whatsAppMissing.length > 0 && (
                <p className="whatsapp-note">
                  Set these private API environment values to enable sends:{" "}
                  {whatsAppMissing.join(", ")}.
                </p>
              )}
              <p className="whatsapp-note">
                {whatsAppConnection?.connected
                  ? `Messages use this company’s connected WhatsApp Business number (${whatsAppConnection.display_phone_number}). Its sender name is ${whatsAppConnection.display_name}, based on Meta’s approval.`
                  : "This workspace is not connected to its own WhatsApp Business number. If a shared Velrona sender is configured, messages use its Meta-approved display name. Connect a shop number in WhatsApp setup to use the shop’s sender."}
              </p>
              {(!selected.customer_phone_e164 ||
                !selected.customer_whatsapp_opt_in_at) && (
                <p className="whatsapp-note">
                  Add a valid customer WhatsApp number and record their opt-in
                  before sending.
                </p>
              )}
              <div className="whatsapp-actions">
                {selected.status !== "draft" && (
                  <button
                    className="secondary-action"
                    disabled={
                      busy ||
                      whatsAppMissing.length > 0 ||
                      !selected.customer_phone_e164 ||
                      !selected.customer_whatsapp_opt_in_at
                    }
                    onClick={() => sendWhatsApp(selected.id, "invoice")}
                  >
                    Send invoice to customer on WhatsApp
                  </button>
                )}
                {selected.status !== "draft" && (
                  <button
                    className="secondary-action"
                    disabled={
                      busy ||
                      whatsAppMissing.length > 0 ||
                      !selected.customer_phone_e164 ||
                      !selected.customer_whatsapp_opt_in_at ||
                      selected.status === "paid" ||
                      selected.status === "credited"
                    }
                    onClick={() => sendWhatsApp(selected.id, "reminder")}
                  >
                    Send payment reminder
                  </button>
                )}
                {selected.payments.map((payment) => (
                  <button
                    key={`receipt-${payment.id}`}
                    className="secondary-action"
                    disabled={
                      busy ||
                      whatsAppMissing.length > 0 ||
                      !selected.customer_phone_e164 ||
                      !selected.customer_whatsapp_opt_in_at
                    }
                    onClick={() =>
                      sendWhatsApp(selected.id, "receipt", payment.id)
                    }
                  >
                    Send receipt · {payment.reference}
                  </button>
                ))}
              </div>
              <div className="whatsapp-history">
                <strong>Recent message activity</strong>
                {selected.whatsappMessages.length ? (
                  selected.whatsappMessages.map((item) => (
                    <div className="whatsapp-history-row" key={item.id}>
                      <span>
                        {item.message_type} ·{" "}
                        {new Date(item.created_at).toLocaleString()}
                      </span>
                      <span
                        className={
                          item.status === "sent"
                            ? "history-accepted"
                            : "history-failed"
                        }
                      >
                        {item.status === "sent"
                          ? "Accepted by Meta"
                          : `Failed${item.error_code ? ` · ${item.error_code}` : ""}`}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    No WhatsApp messages sent for this invoice yet.
                  </p>
                )}
              </div>
            </section>
            {roleIn("owner","admin","manager","cashier") && selected.status === "issued" && (
              <form
                className="payment-form"
                onSubmit={(event) => recordPayment(event, selected.id)}
              >
                <h3>Record a payment</h3>
                <div className="form-grid">
                  <label>
                    Amount
                    <input
                      name="amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      defaultValue={(
                        (Number(selected.total_minor) -
                          Number(selected.paid_minor) -
                          Number(selected.credited_minor || 0)) /
                        100
                      ).toFixed(2)}
                      required
                    />
                  </label>
                  <label>
                    Payment mode
                    <select name="paymentMode" defaultValue="bank_transfer">
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="card">Card</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    Reference
                    <input
                      name="reference"
                      placeholder="Bank transfer ID"
                      required
                    />
                  </label>
                </div>
                <button className="primary wide" disabled={busy}>
                  Record payment →
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Empty({ label, description }: { label: string; description: string }) {
  return (
    <div className="empty">
      <div>▤</div>
      <strong>{label}</strong>
      <p>{description}</p>
    </div>
  );
}
function InvoiceTable({
  invoices,
  onOpen,
  controls = false,
}: {
  invoices: Invoice[];
  onOpen: (id: string) => void;
  controls?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const today = localDateKey();
  const filtered = invoices.filter((invoice) => {
    const matchesQuery = `${invoice.number} ${invoice.customer}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
    const displayStatus =
      invoice.status === "issued" && invoice.due_at.slice(0, 10) < today
        ? "overdue"
        : invoice.status;
    return matchesQuery && (status === "all" || displayStatus === status);
  });
  if (!invoices.length)
    return (
      <div className="panel">
        <Empty
          label="No invoices yet"
          description="Create your first invoice to see it here."
        />
      </div>
    );
  return (
    <>
      {controls && (
        <div className="invoice-toolbar">
          <label className="invoice-search">
            <span aria-hidden="true">⌕</span>
            <input
              aria-label="Search invoices"
              placeholder="Search by invoice or customer"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="invoice-status-filter">
            <span className="sr-only">Filter invoice status</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="draft">Draft</option>
              <option value="issued">Issued</option>
              <option value="overdue">Overdue</option>
              <option value="paid">Paid</option>
              <option value="credited">Credited</option>
            </select>
          </label>
          <span className="invoice-result-count">
            {filtered.length} of {invoices.length}
          </span>
        </div>
      )}
      {filtered.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>INVOICE</th>
                <th>CUSTOMER</th>
                <th>DUE DATE</th>
                <th>AMOUNT</th>
                <th>STATUS</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((invoice) => {
                const overdue =
                  invoice.status === "issued" &&
                  invoice.due_at.slice(0, 10) < today;
                return (
                  <tr
                    key={invoice.id}
                    onClick={() => onOpen(invoice.id)}
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpen(invoice.id);
                      }
                    }}
                  >
                    <td>
                      <strong>{invoice.number}</strong>
                    </td>
                    <td>{invoice.customer}</td>
                    <td>{invoiceDueLabel(invoice.due_at)}</td>
                    <td>
                      <strong>
                        {money(invoice.total_minor, invoice.currency)}
                      </strong>
                    </td>
                    <td>
                      <span
                        className={`badge ${overdue ? "overdue" : invoice.status}`}
                      >
                        {overdue ? "Overdue" : invoice.status}
                      </span>
                    </td>
                    <td className="table-arrow">→</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel">
          <Empty
            label="No matching invoices"
            description="Try another search or status filter."
          />
        </div>
      )}
    </>
  );
}

type CommercialLineDraft={productId:string;description:string;quantity:number;unitPriceMinor:number;lineDiscountMinor:number;hsnCode:string;gstRateBps:number};
const emptyCommercialLine=():CommercialLineDraft=>({productId:"",description:"",quantity:1,unitPriceMinor:0,lineDiscountMinor:0,hsnCode:"",gstRateBps:0});
function CommercialLineEditor({lines,setLines,products}:{lines:CommercialLineDraft[];setLines:(lines:CommercialLineDraft[])=>void;products:InventoryProduct[]}){
  function change(index:number,key:keyof CommercialLineDraft,value:string){const next=[...lines],line={...next[index]};if(key==="productId"){line.productId=value;const product=products.find(item=>item.id===value);if(product){line.description=product.name;line.unitPriceMinor=Number(product.sale_price_minor);line.hsnCode=product.hsn_code||"";line.gstRateBps=product.gst_rate_bps||0;}}else if(["quantity","unitPriceMinor","lineDiscountMinor","gstRateBps"].includes(key))line[key]=Number(value) as never;else line[key]=value as never;next[index]=line;setLines(next);}
  return <div className="commercial-lines"><div className="commercial-lines-head"><span>ITEM</span><span>QUANTITY</span><span>RATE ₹</span><span>DISCOUNT ₹</span><span>GST %</span><span></span></div>{lines.map((line,index)=><div className="commercial-line" key={index}><label><select aria-label={`Item ${index+1}`} value={line.productId} onChange={event=>change(index,"productId",event.target.value)}><option value="">Custom / service item</option>{products.filter(product=>product.is_active).map(product=><option key={product.id} value={product.id}>{product.sku} · {product.barcode} · {product.name} · available {product.available_stock??product.stock_on_hand}</option>)}</select><input aria-label={`Description ${index+1}`} value={line.description} onChange={event=>change(index,"description",event.target.value)} placeholder="Item description"/></label><input aria-label={`Quantity ${index+1}`} type="number" min="1" step="1" value={line.quantity} onChange={event=>change(index,"quantity",event.target.value)}/><input aria-label={`Rate ${index+1}`} type="number" min="0" step="0.01" value={(line.unitPriceMinor/100).toFixed(2)} onChange={event=>change(index,"unitPriceMinor",String(Math.round(Number(event.target.value||0)*100)))}/><input aria-label={`Discount ${index+1}`} type="number" min="0" step="0.01" value={(line.lineDiscountMinor/100).toFixed(2)} onChange={event=>change(index,"lineDiscountMinor",String(Math.round(Number(event.target.value||0)*100)))}/><input aria-label={`GST percent ${index+1}`} type="number" min="0" max="100" step="0.01" value={(line.gstRateBps/100).toFixed(2)} onChange={event=>change(index,"gstRateBps",String(Math.round(Number(event.target.value||0)*100)))}/><button type="button" className="remove-line" disabled={lines.length===1} aria-label="Remove item" onClick={()=>setLines(lines.filter((_,i)=>i!==index))}>×</button></div>)}<button type="button" className="text-button" onClick={()=>setLines([...lines,emptyCommercialLine()])}>＋ Add item</button></div>;
}

function CommercialDocumentsView({api,role,customers,products,exportRows}:{api:<T,>(path:string,method?:string,body?:object,accessToken?:string)=>Promise<T>;role:string;customers:Party[];products:InventoryProduct[];exportRows:(name:string,rows:Record<string,unknown>[])=>void}){
  const ownerManager=["owner","admin","manager"].includes(role),canInvoice=["owner","admin","manager","cashier"].includes(role);
  const [quotes,setQuotes]=useState<any[]>([]),[orders,setOrders]=useState<any[]>([]),[summary,setSummary]=useState<any|null>(null),[pending,setPending]=useState<any[]>([]),[selectedOrder,setSelectedOrder]=useState<any|null>(null),[selectedQuote,setSelectedQuote]=useState<any|null>(null),[printDoc,setPrintDoc]=useState<any|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [quoteCustomer,setQuoteCustomer]=useState(""),[walkIn,setWalkIn]=useState(""),[validUntil,setValidUntil]=useState(()=>new Date(Date.now()+14*86400000).toISOString().slice(0,10)),[quoteTerms,setQuoteTerms]=useState("Prices valid until expiry date. Delivery subject to availability."),[quoteNotes,setQuoteNotes]=useState(""),[quoteLines,setQuoteLines]=useState<CommercialLineDraft[]>([emptyCommercialLine()]);
  const [orderCustomer,setOrderCustomer]=useState(""),[deliveryDate,setDeliveryDate]=useState(""),[customerPo,setCustomerPo]=useState(""),[orderLines,setOrderLines]=useState<CommercialLineDraft[]>([emptyCommercialLine()]),[shortfallOverride,setShortfallOverride]=useState(false);
  const [orderQty,setOrderQty]=useState<Record<string,number>>({}),[orderRates,setOrderRates]=useState<Record<string,number>>({}),[invoiceQtyOverride,setInvoiceQtyOverride]=useState(false),[advanceAmount,setAdvanceAmount]=useState(""),[advanceMode,setAdvanceMode]=useState("upi"),[advanceReference,setAdvanceReference]=useState("");
  const [queryText,setQueryText]=useState(""),[quoteStatus,setQuoteStatus]=useState(""),[orderStatus,setOrderStatus]=useState("");
  useEffect(()=>{if(printDoc)requestAnimationFrame(()=>window.print());},[printDoc]);
  async function load(){const q=encodeURIComponent(queryText.trim());const requests:[string,()=>Promise<any>,(value:any)=>void,any][]=[["quotations",()=>api<any[]>(`/quotations?${quoteStatus?`status=${quoteStatus}&`:""}${q?`q=${q}`:""}`),setQuotes,[]],["sales orders",()=>api<any[]>(`/sales-orders?${orderStatus?`status=${orderStatus}&`:""}${q?`q=${q}`:""}`),setOrders,[]],["dashboard summary",()=>api<any>("/commercial/summary"),setSummary,null],["pending orders",()=>api<any[]>("/commercial/pending-orders"),setPending,[]]];const results=await Promise.all(requests.map(async([label,run,apply,fallback])=>{try{const value=await run();apply(value);return null;}catch(error){apply(fallback);return `${label}: ${error instanceof Error?error.message:"request failed"}`;}}));const failures=results.filter((item):item is string=>Boolean(item));setMessage(failures.length?`Some sales pipeline data could not load — ${failures.join("; ")}. Use Refresh to try again.`:"");}
  useEffect(()=>{void load();},[api,quoteStatus,orderStatus,queryText]);
  async function perform(task:()=>Promise<unknown>,success?:string){setBusy(true);setMessage("");try{await task();await load();if(success)setMessage(success);}catch(error){setMessage(error instanceof Error?error.message:"The action could not be completed.");}finally{setBusy(false);}}
  const apiLines=(lines:CommercialLineDraft[])=>lines.map(line=>({productId:line.productId||null,description:line.description.trim(),quantity:Number(line.quantity),unitPriceMinor:Number(line.unitPriceMinor),lineDiscountMinor:Number(line.lineDiscountMinor),hsnCode:line.hsnCode||null,gstRateBps:Number(line.gstRateBps)}));
  function validLines(lines:CommercialLineDraft[]){return lines.length>0&&lines.every(line=>line.description.trim()&&Number.isSafeInteger(line.quantity)&&line.quantity>0&&Number.isSafeInteger(line.unitPriceMinor)&&line.unitPriceMinor>=0&&Number.isSafeInteger(line.lineDiscountMinor)&&line.lineDiscountMinor>=0&&line.lineDiscountMinor<=line.unitPriceMinor*line.quantity&&Number.isSafeInteger(line.gstRateBps)&&line.gstRateBps>=0&&line.gstRateBps<=10000);}
  async function createQuote(event:React.FormEvent<HTMLFormElement>){event.preventDefault();if(!quoteCustomer&&!walkIn.trim())throw new Error("Select a customer or enter a walk-in customer name.");if(!validLines(quoteLines))throw new Error("Check each quotation line, price, discount and GST rate.");await perform(async()=>{await api("/quotations","POST",{customerId:quoteCustomer||null,walkInName:quoteCustomer?undefined:walkIn.trim(),currency:"INR",validUntil,terms:quoteTerms,notes:quoteNotes,lines:apiLines(quoteLines)});setQuoteLines([emptyCommercialLine()]);setWalkIn("");setQuoteNotes("");},"Quotation saved. No stock, sales, tax report or receivable was changed.");}
  async function createOrder(event:React.FormEvent<HTMLFormElement>){event.preventDefault();if(!orderCustomer)throw new Error("Choose a customer for this sales order.");if(!validLines(orderLines))throw new Error("Check each order line, price, discount and GST rate.");await perform(async()=>{await api("/sales-orders","POST",{customerId:orderCustomer,currency:"INR",deliveryDate:deliveryDate||undefined,customerPo:customerPo||undefined,allowStockShortfall:shortfallOverride,lines:apiLines(orderLines)});setOrderLines([emptyCommercialLine()]);setCustomerPo("");},"Sales order confirmed; available stock has been reserved.");}
  async function openOrder(id:string){const value=await api<any>(`/sales-orders/${id}`);setSelectedOrder(value);setOrderQty(Object.fromEntries(value.lines.map((line:any)=>[line.id,Math.max(0,line.pending_quantity)])));setOrderRates({});}
  async function openQuote(id:string){setSelectedQuote(await api<any>(`/quotations/${id}`));}
  async function printQuote(id:string){const value=await api<any>(`/quotations/${id}`);setPrintDoc({kind:"quotation",...value});}
  async function printReturnDocument(kind:"sales"|"purchases",id:string){const value=await api<any>(`/returns/${kind}/${id}`);setPrintDoc({kind:kind==="sales"?"credit-note":"debit-note",...value});}
  async function shareQuote(id:string){const result=await api<{url:string;number:string}>(`/quotations/${id}/share-link`,"POST",{});const url=`https://wa.me/?text=${encodeURIComponent(`Quotation ${result.number} from Velrona One: ${result.url}`)}`;window.open(url,"_blank","noopener,noreferrer");await load();}
  async function quoteAction(id:string,action:string){await perform(()=>api(`/quotations/${id}/${action}`,"POST",{}),`Quotation ${action}ed.`);}
  async function convert(id:string){const allow=shortfallOverride;await perform(()=>api(`/quotations/${id}/convert`,"POST",{deliveryDate:deliveryDate||undefined,customerPo:customerPo||undefined,allowStockShortfall:allow}),"Accepted quotation converted; order stock is reserved.");}
  async function createOrderInvoice(){if(!selectedOrder)throw new Error("Open a sales order first.");const lines=selectedOrder.lines.filter((line:any)=>Number(orderQty[line.id]||0)>0).map((line:any)=>({orderLineId:line.id,quantity:Number(orderQty[line.id]),...(ownerManager&&orderRates[line.id]!==undefined?{unitPriceMinor:Number(orderRates[line.id])}:{})}));if(!lines.length)throw new Error("Enter an invoice quantity for at least one item.");await perform(async()=>{const created=await api<any>(`/sales-orders/${selectedOrder.id}/invoices`,"POST",{lines,allowQuantityOverride:invoiceQtyOverride,applyAdvance:true});setMessage(`Invoice ${created.number} issued for ${money(created.totalMinor,"INR")}. Order advance applied: ${money(created.advanceAppliedMinor,"INR")}.`);await openOrder(selectedOrder.id);},undefined);}
  async function addAdvance(){if(!selectedOrder)throw new Error("Open a sales order first.");const amount=Math.round(Number(advanceAmount)*100);if(!Number.isSafeInteger(amount)||amount<1||!advanceReference.trim())throw new Error("Enter a positive advance and payment reference.");await perform(async()=>{await api(`/sales-orders/${selectedOrder.id}/advance`,"POST",{amountMinor:amount,paymentMode:advanceMode,reference:advanceReference,receivedAt:new Date().toISOString().slice(0,10)});setAdvanceAmount("");setAdvanceReference("");await openOrder(selectedOrder.id);},"Order advance recorded in the customer receipts ledger.");}
  async function orderAction(action:"cancel"|"hold"|"confirm"){if(!selectedOrder)return;await perform(async()=>{await api(`/sales-orders/${selectedOrder.id}/${action}`,"POST",{allowStockShortfall:shortfallOverride});await openOrder(selectedOrder.id);},action==="cancel"?"Order cancelled; its remaining reservation was released.":`Order ${action}ed.`);}
  async function extendQuotation(id:string,old:string){const value=window.prompt("New valid-until date (YYYY-MM-DD)",old);if(!value)return;await perform(()=>api(`/quotations/${id}`,"PATCH",{validUntil:value}),"Quotation validity updated.");}
  async function reviseQuotation(id:string){await perform(()=>api(`/quotations/${id}/revise`,"POST",{}),"A new quotation revision was created. The previous version remains in history.");}
  async function saveOrderEdits(){if(!selectedOrder) return;const lines=selectedOrder.lines.map((line:any)=>({id:line.id,quantity:Number(orderQty[line.id]??line.quantity)}));await perform(async()=>{await api(`/sales-orders/${selectedOrder.id}`,"PATCH",{lines,allowStockShortfall:shortfallOverride});await openOrder(selectedOrder.id);},"Order quantities updated; stock reservation recalculated.");}
  const roleCanCreateQuote=["owner","admin","manager","cashier"].includes(role),roleCanCreateOrder=["owner","admin","manager"].includes(role),roleCanEditOrder=["owner","admin","manager"].includes(role);
  return <div className="commercial-docs-workspace">
    <div className="section-heading"><div><span className="eyebrow">SALES PIPELINE</span><h2>Quotations &amp; sales orders</h2><p className="muted">Quote first, reserve stock on confirmation, then invoice each delivery without re-entering items.</p></div><button className="secondary-action" type="button" disabled={busy} onClick={()=>void load()}>Refresh</button></div>
    {message&&<div className={`notice ${/saved|created|updated|recorded|cancelled|reserved|issued/i.test(message)?"success":"error"}`}>{message}<button type="button" onClick={()=>setMessage("")}>×</button></div>}
    <div className="stats-grid commercial-kpis"><Metric label="Quotations sent this month" value={String(summary?.quotationsSentThisMonth?.count||0)} hint={money(summary?.quotationsSentThisMonth?.total_minor||0,"INR")}/><Metric label="Pending sales orders" value={money(summary?.pendingOrderValue?.pending_minor||0,"INR")} hint="Value not yet invoiced"/><Metric label="Delivery due this week" value={String(summary?.dueThisWeek?.count||0)} hint={money(summary?.dueThisWeek?.total_minor||0,"INR")}/></div>
    <div className="commercial-forms-grid">
      {roleCanCreateQuote&&<form className="panel commercial-form" onSubmit={event=>void createQuote(event)}><div className="panel-heading"><div><span className="eyebrow">QUOTE</span><h3>New quotation</h3><p className="muted">Not a tax invoice. It does not post sales, GST, receivables or stock.</p></div><span className="panel-icon">QT</span></div><label>Customer<select value={quoteCustomer} onChange={event=>setQuoteCustomer(event.target.value)}><option value="">Walk-in customer</option>{customers.map(customer=><option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>{!quoteCustomer&&<label>Walk-in customer name<input value={walkIn} onChange={event=>setWalkIn(event.target.value)} required/></label>}<label>Valid until<input type="date" value={validUntil} onChange={event=>setValidUntil(event.target.value)} required/></label><CommercialLineEditor lines={quoteLines} setLines={setQuoteLines} products={products}/><label>Terms<input value={quoteTerms} onChange={event=>setQuoteTerms(event.target.value)}/></label><label>Notes<textarea rows={2} value={quoteNotes} onChange={event=>setQuoteNotes(event.target.value)}/></label><button className="primary" disabled={busy}>Save quotation</button></form>}
      {roleCanCreateOrder&&<form className="panel commercial-form" onSubmit={event=>void createOrder(event)}><div className="panel-heading"><div><span className="eyebrow">SALES ORDER</span><h3>New confirmed order</h3><p className="muted">Available stock is reserved immediately. On-hand stock remains unchanged until invoicing.</p></div><span className="panel-icon">SO</span></div><label>Customer<select required value={orderCustomer} onChange={event=>setOrderCustomer(event.target.value)}><option value="">Choose a customer</option>{customers.map(customer=><option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label><div className="form-grid"><label>Delivery date<input type="date" value={deliveryDate} onChange={event=>setDeliveryDate(event.target.value)}/></label><label>Customer PO / reference<input value={customerPo} onChange={event=>setCustomerPo(event.target.value)}/></label></div><CommercialLineEditor lines={orderLines} setLines={setOrderLines} products={products}/>{roleCanEditOrder&&<label className="inline-check"><input type="checkbox" checked={shortfallOverride} onChange={event=>setShortfallOverride(event.target.checked)}/> Allow confirmation with stock shortfall (manager/admin)</label>}<button className="primary" disabled={busy}>Confirm order &amp; reserve stock</button></form>}
    </div>
    <section className="panel"><div className="panel-heading"><div><h3>Quotations</h3><p className="muted">Draft, sent, accepted, expired and converted quote history.</p></div><div className="commercial-list-filters"><select value={quoteStatus} onChange={event=>setQuoteStatus(event.target.value)}><option value="">All quote statuses</option>{["draft","sent","accepted","rejected","expired","converted","revised"].map(status=><option key={status}>{status}</option>)}</select><button className="secondary-action" type="button" onClick={()=>exportRows("quotations",quotes.map(row=>({Number:row.number,Revision:row.revision,Customer:row.customer,Status:row.status,ValidUntil:row.valid_until,TotalMinor:row.total_minor,Date:row.created_at}))) }>Export quotes</button><button className="secondary-action" type="button" onClick={()=>exportRows("quotation-conversion",summary?.conversion||[])}>Conversion report</button></div></div>{quotes.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>NUMBER</th><th>CUSTOMER</th><th>VALID TO</th><th>STATUS</th><th>VALUE</th><th>ACTIONS</th></tr></thead><tbody>{quotes.map(row=><tr key={row.id}><td>{invoiceDueLabel(row.created_at)}</td><td>{row.number}<small>Revision {row.revision}</small></td><td>{row.customer}</td><td>{row.valid_until}</td><td><span className="badge">{row.status}</span></td><td>{money(row.total_minor,row.currency)}</td><td className="commercial-actions"><button className="inline-link" onClick={()=>void openQuote(row.id)}>View</button><button className="inline-link" onClick={()=>void printQuote(row.id)}>Print/PDF</button>{["draft","sent"].includes(row.status)&&<><button className="inline-link" onClick={()=>void shareQuote(row.id)}>WhatsApp</button>{row.status==="draft"&&<button className="inline-link" onClick={()=>void quoteAction(row.id,"send")}>Mark sent</button>}<button className="inline-link" onClick={()=>void quoteAction(row.id,"accept")}>Accept</button><button className="inline-link" onClick={()=>void extendQuotation(row.id,row.valid_until)}>Extend</button><button className="inline-link" onClick={()=>void reviseQuotation(row.id)}>Revise</button><button className="inline-link danger-link" onClick={()=>void quoteAction(row.id,"reject")}>Reject</button></>}{row.status==="accepted"&&roleCanEditOrder&&<button className="inline-link" onClick={()=>void convert(row.id)}>Convert to order</button>}</td></tr>)}</tbody></table></div>:<Empty label="No quotations yet" description="Create a draft quotation to start the quote-to-order flow."/>}</section>
    <section className="panel"><div className="panel-heading"><div><h3>Sales orders</h3><p className="muted">Ordered, invoiced, pending, and reserved quantities stay visible together.</p></div><div className="commercial-list-filters"><input placeholder="Search order, customer or PO" value={queryText} onChange={event=>setQueryText(event.target.value)}/><select value={orderStatus} onChange={event=>setOrderStatus(event.target.value)}><option value="">All order statuses</option>{["confirmed","partially_invoiced","fully_invoiced","on_hold","cancelled"].map(status=><option key={status}>{status.replaceAll("_"," ")}</option>)}</select><button className="secondary-action" type="button" onClick={()=>exportRows("sales-orders",orders.map(row=>({Number:row.number,Customer:row.customer,PO:row.customer_po||"",Status:row.status,OrderDate:row.order_date,DeliveryDate:row.delivery_date,PendingQuantity:row.pending_quantity,PendingValueMinor:row.pending_value_minor,Shortfall:row.stock_shortfall}))) }>Export orders</button></div></div>{orders.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>ORDER</th><th>CUSTOMER / PO</th><th>ORDER DATE</th><th>DELIVERY</th><th>STATUS</th><th>PENDING QTY</th><th>PENDING VALUE</th><th></th></tr></thead><tbody>{orders.map(row=><tr key={row.id}><td>{row.number}<small>{row.quotation_number||"Direct order"}</small></td><td>{row.customer}<small>{row.customer_po||"No customer PO"}</small></td><td>{row.order_date}</td><td>{row.delivery_date||"—"}{row.stock_shortfall>0&&<small className="danger-text">Shortfall {row.stock_shortfall}</small>}</td><td><span className="badge">{row.status.replaceAll("_"," ")}</span></td><td>{row.pending_quantity}</td><td>{money(row.pending_value_minor,row.currency)}</td><td><button className="inline-link" onClick={()=>void openOrder(row.id)}>Open</button></td></tr>)}</tbody></table></div>:<Empty label="No sales orders" description="Confirm a sales order directly or convert an accepted quotation."/>}</section>
    <section className="panel"><div className="panel-heading"><div><h3>Pending order delivery</h3><p className="muted">Open customer obligations with delivery date and shortfall visibility.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("pending-sales-orders",pending.map(row=>({Order:row.number,Customer:row.customer,PO:row.customer_po||"",OrderDate:row.order_date,DeliveryDate:row.delivery_date||"",PendingQuantity:row.pending_quantity,PendingValueMinor:row.pending_value_minor,Shortfall:row.stock_shortfall}))) }>Export pending report</button></div>{pending.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>ORDER</th><th>CUSTOMER</th><th>ORDER DATE</th><th>DELIVERY DATE</th><th>PENDING QTY</th><th>PENDING VALUE</th><th>STATUS</th></tr></thead><tbody>{pending.map(row=><tr key={row.id} className={row.delivery_date&&row.delivery_date<new Date().toISOString().slice(0,10)?"inventory-low-stock-row":""}><td>{row.number}</td><td>{row.customer}</td><td>{row.order_date}</td><td>{row.delivery_date||"Not scheduled"}{row.delivery_date&&row.delivery_date<new Date().toISOString().slice(0,10)&&<small className="danger-text">Overdue delivery</small>}</td><td>{row.pending_quantity}</td><td>{money(row.pending_value_minor,row.currency)}</td><td>{row.stock_shortfall?`Shortfall ${row.stock_shortfall}`:"Reserved / open"}</td></tr>)}</tbody></table></div>:<Empty label="No pending orders" description="New confirmed orders will appear here."/>}</section>
    {selectedQuote&&<div className="commercial-detail-backdrop" onClick={()=>setSelectedQuote(null)}><section className="panel commercial-detail" onClick={event=>event.stopPropagation()}><div className="panel-heading"><div><span className="eyebrow">QUOTATION</span><h3>{selectedQuote.number} · Revision {selectedQuote.revision}</h3><p>{selectedQuote.customer} · Valid until {selectedQuote.valid_until} · {selectedQuote.status}</p></div><button className="secondary-action" onClick={()=>setSelectedQuote(null)}>Close</button></div><CommercialLineTable lines={selectedQuote.lines} currency={selectedQuote.currency}/><div className="return-print-total">Quotation total <strong>{money(selectedQuote.total_minor,selectedQuote.currency)}</strong></div><div className="quote-not-tax">Quotation — not a tax invoice</div></section></div>}
    {selectedOrder&&<div className="commercial-detail-backdrop" onClick={()=>setSelectedOrder(null)}><section className="panel commercial-detail" onClick={event=>event.stopPropagation()}><div className="panel-heading"><div><span className="eyebrow">SALES ORDER</span><h3>{selectedOrder.number} · {selectedOrder.customer}</h3><p>{selectedOrder.status.replaceAll("_"," ")} · Delivery {selectedOrder.delivery_date||"not scheduled"} · PO {selectedOrder.customer_po||"—"}</p></div><button className="secondary-action" onClick={()=>setSelectedOrder(null)}>Close</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>ITEM</th><th>ORDERED</th><th>INVOICED</th><th>PENDING</th><th>RESERVED</th><th>INVOICE NOW</th>{ownerManager&&<th>RATE ₹</th>}</tr></thead><tbody>{selectedOrder.lines.map((line:any)=><tr key={line.id}><td>{line.description}<small>{line.product_id?`${line.quantity_shortfall} shortfall`:"Service item"}</small></td><td>{line.quantity}</td><td>{line.invoiced_quantity}</td><td>{line.pending_quantity}</td><td>{line.quantity_reserved}</td><td><input type="number" min="0" step="1" max={line.pending_quantity} value={orderQty[line.id]??0} onChange={event=>setOrderQty(current=>({...current,[line.id]:Number(event.target.value)}))}/></td>{ownerManager&&<td><input aria-label={`Rate for ${line.description}`} type="number" min="0" step="0.01" value={((orderRates[line.id]??Number(line.unit_price_minor))/100).toFixed(2)} onChange={event=>setOrderRates(current=>({...current,[line.id]:Math.round(Number(event.target.value||0)*100)}))}/></td>}</tr>)}</tbody></table></div><div className="commercial-invoices"><strong>Linked invoices</strong>{selectedOrder.invoices.length?selectedOrder.invoices.map((item:any)=><span key={item.id}>{item.number} · {item.status} · {money(item.total_minor,selectedOrder.currency)}</span>):<span>No invoices issued</span>}</div>{selectedOrder.advances?.length>0&&<div className="commercial-invoices"><strong>Order advances</strong>{selectedOrder.advances.map((item:any)=><span key={item.id}>{item.receipt_number} · {money(item.amount_minor,selectedOrder.currency)} · allocated {money(item.allocated_minor,selectedOrder.currency)}</span>)}</div>}<div className="commercial-actions-row">{roleCanEditOrder&&selectedOrder.status!=="cancelled"&&selectedOrder.status!=="fully_invoiced"&&<button className="secondary-action" onClick={()=>void saveOrderEdits()}>Save quantities</button>}{roleCanEditOrder&&<label className="inline-check"><input type="checkbox" checked={shortfallOverride} onChange={event=>setShortfallOverride(event.target.checked)}/> Override stock shortfall</label>}{canInvoice&&selectedOrder.status!=="cancelled"&&selectedOrder.status!=="fully_invoiced"&&<><label className="inline-check"><input type="checkbox" checked={invoiceQtyOverride} disabled={!roleCanEditOrder} onChange={event=>setInvoiceQtyOverride(event.target.checked)}/> Override pending quantity</label><button className="primary" disabled={busy} onClick={()=>void createOrderInvoice()}>Create invoice for selected quantities</button></>}{roleCanEditOrder&&["confirmed","partially_invoiced"].includes(selectedOrder.status)&&<button className="secondary-action" onClick={()=>void orderAction("hold")}>Put on hold</button>}{roleCanEditOrder&&selectedOrder.status==="on_hold"&&<button className="secondary-action" onClick={()=>void orderAction("confirm")}>Confirm &amp; reserve</button>}{roleCanEditOrder&&["confirmed","partially_invoiced","on_hold"].includes(selectedOrder.status)&&<button className="secondary-action danger-link" onClick={()=>void orderAction("cancel")}>Cancel order</button>}</div>{canInvoice&&selectedOrder.status!=="cancelled"&&<div className="order-advance-form"><strong>Record customer advance</strong><input aria-label="Advance amount" type="number" min="0.01" step="0.01" placeholder="Amount ₹" value={advanceAmount} onChange={event=>setAdvanceAmount(event.target.value)}/><select aria-label="Advance payment mode" value={advanceMode} onChange={event=>setAdvanceMode(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank</option><option value="cheque">Cheque</option><option value="card">Card</option></select><input aria-label="Advance reference" placeholder="Reference" value={advanceReference} onChange={event=>setAdvanceReference(event.target.value)}/><button className="secondary-action" onClick={()=>void addAdvance()}>Record advance</button></div>}</section></div>}
    {printDoc&&<div className="commercial-print-sheet"><header><div><strong>{printDoc.company_trade_name||printDoc.company_name||"Velrona One"}</strong><p>{printDoc.company_address_line1} {printDoc.company_address_line2} · {printDoc.company_city} · {printDoc.company_state} {printDoc.company_postal_code}</p><p>GSTIN {printDoc.company_gstin||"—"} · {printDoc.billing_email||""} · {printDoc.company_phone||""}</p></div><h1>{printDoc.kind==="quotation"?"QUOTATION — NOT A TAX INVOICE":printDoc.kind==="credit-note"?"CREDIT NOTE":"DEBIT NOTE"}</h1></header><hr/><h2>{printDoc.number}</h2><p>Customer / supplier: {printDoc.customer||printDoc.supplier} · Valid until {printDoc.valid_until||"—"}</p>{printDoc.terms&&<p>Terms: {printDoc.terms}</p>}<CommercialLineTable lines={printDoc.lines||[]} currency={printDoc.currency||"INR"}/><div className="return-print-total">Total <strong>{money(printDoc.total_minor||0,printDoc.currency||"INR")}</strong></div>{printDoc.kind==="quotation"&&<strong className="quote-not-tax">Quotation — not a tax invoice</strong>}<button className="secondary-action hide-print" onClick={()=>setPrintDoc(null)}>Close</button></div>}
  </div>;
}
function CommercialLineTable({lines,currency}:{lines:any[];currency:string}){return <div className="table-wrap"><table className="data-table"><thead><tr><th>ITEM</th><th>HSN</th><th>QTY</th><th>RATE</th><th>TAXABLE</th><th>CGST</th><th>SGST</th><th>IGST</th><th>TOTAL</th></tr></thead><tbody>{lines.map((line:any,index:number)=><tr key={line.id||index}><td>{line.description}</td><td>{line.hsn_code||"—"}</td><td>{line.quantity}</td><td>{money(line.unit_price_minor||0,currency)}</td><td>{money(line.taxable_minor||0,currency)}</td><td>{money(line.cgst_minor||0,currency)}</td><td>{money(line.sgst_minor||0,currency)}</td><td>{money(line.igst_minor||0,currency)}</td><td>{money(line.line_total_minor??line.total_minor??0,currency)}</td></tr>)}</tbody></table></div>}

function ReturnsView({api,role,salesReturns,purchaseReturns,invoices,customers,purchases,products,suppliers,settings,from,to,refresh,setSettings,exportRows}:{api:<T,>(path:string,method?:string,body?:object,accessToken?:string)=>Promise<T>;role:string;salesReturns:SalesReturnNote[];purchaseReturns:PurchaseReturnNote[];invoices:Invoice[];customers:Party[];purchases:Purchase[];products:InventoryProduct[];suppliers:Supplier[];settings:ReturnSettings;from:string;to:string;refresh:()=>Promise<void>;setSettings:(value:ReturnSettings)=>void;exportRows:(name:string,rows:Record<string,unknown>[])=>void}) {
  const [saleInvoiceId,setSaleInvoiceId]=useState("");const [saleDetail,setSaleDetail]=useState<Detail|null>(null);const [saleQty,setSaleQty]=useState<Record<string,number>>({});const [saleCondition,setSaleCondition]=useState<Record<string,"resaleable"|"damaged">>({});const [saleReason,setSaleReason]=useState("");
  const [purchaseId,setPurchaseId]=useState("");const [purchaseDetail,setPurchaseDetail]=useState<PurchaseDetail|null>(null);const [purchaseQty,setPurchaseQty]=useState<Record<string,number>>({});const [purchaseReason,setPurchaseReason]=useState("");const [overrideStock,setOverrideStock]=useState(false);const [document,setDocument]=useState<any>(null);const [documentKind,setDocumentKind]=useState<"sales"|"purchases">("sales");
  const ownerAdmin=["owner","admin"].includes(role),canApprove=["owner","admin","manager"].includes(role);
  useEffect(()=>{if(document)requestAnimationFrame(()=>window.print());},[document]);
  useEffect(()=>{if(!saleInvoiceId){setSaleDetail(null);return;}let active=true;void api<Detail>(`/finance/invoices/${saleInvoiceId}`).then(value=>{if(active){setSaleDetail(value);setSaleQty({});setSaleCondition({});}}).catch(()=>{if(active)setSaleDetail(null);});return()=>{active=false;};},[saleInvoiceId,api]);
  useEffect(()=>{if(!purchaseId){setPurchaseDetail(null);return;}let active=true;void api<PurchaseDetail>(`/purchases/${purchaseId}`).then(value=>{if(active){setPurchaseDetail(value);setPurchaseQty({});}}).catch(()=>{if(active)setPurchaseDetail(null);});return()=>{active=false;};},[purchaseId,api]);
  async function createSales(){if(!saleDetail||!saleReason.trim())throw new Error("Choose an invoice and enter a return reason.");const lines=saleDetail.lines.map((line,index)=>({invoiceLineId:(line as any).id,quantity:Number(saleQty[String((line as any).id)]||0),condition:saleCondition[String((line as any).id)]||"resaleable"})).filter(line=>line.quantity>0);if(!lines.length)throw new Error("Enter a return quantity for at least one invoice item.");await api("/returns/sales","POST",{invoiceId:saleDetail.id,reason:saleReason,lines});setSaleReason("");setSaleInvoiceId("");await refresh();}
  async function createPurchaseReturn(){if(!purchaseDetail||!purchaseReason.trim())throw new Error("Choose a purchase and enter a return reason.");const lines=purchaseDetail.lines.map(line=>({purchaseLineId:(line as any).id,quantity:Number(purchaseQty[String((line as any).id)]||0)})).filter(line=>line.quantity>0);if(!lines.length)throw new Error("Enter a return quantity for at least one purchase item.");await api("/returns/purchases","POST",{purchaseId,reason:purchaseReason,overrideInsufficientStock:overrideStock,lines});setPurchaseReason("");setPurchaseId("");setOverrideStock(false);await refresh();}
  async function cancel(kind:"sales"|"purchases",id:string){if(!window.confirm("Cancel this return note? Its stock and balance effects will be reversed."))return;await api(`/returns/${kind}/${id}/cancel`,"POST",{});await refresh();}
  async function approve(kind:"sales"|"purchases",id:string){await api(`/returns/${kind}/${id}/approve`,"POST",{overrideInsufficientStock:overrideStock});await refresh();}
  async function editReturn(kind:"sales"|"purchases",id:string,current:string){const note=await api<any>(`/returns/${kind}/${id}`);const reason=window.prompt("Update return reason",current);if(!reason?.trim())return;let lines:Record<string,unknown>[]|undefined;if(kind==="purchases"||note.invoice_id){lines=[];for(const line of note.lines||[]){const raw=window.prompt(`Return quantity for ${line.description}`,String(line.quantity));if(raw===null)return;const quantity=Number(raw);if(!Number.isSafeInteger(quantity)||quantity<1)throw new Error("Enter a whole return quantity above zero.");lines.push(kind==="sales"?{invoiceLineId:line.invoice_line_id,quantity,condition:line.item_condition}:{purchaseLineId:line.purchase_line_id,quantity});}}await api(`/returns/${kind}/${id}`,"PATCH",{reason:reason.trim(),...(lines?{lines}:{})});await refresh();}
  async function refund(kind:"sales"|"purchases",id:string){const amount=window.prompt("Refund amount (rupees, e.g. 250.00)");if(!amount)return;const parsed=Number(amount);if(!Number.isFinite(parsed)||parsed<=0||Math.round(parsed*100)!==parsed*100)throw new Error("Enter a positive amount with up to two decimal places.");const reference=window.prompt("Payment reference");if(!reference?.trim())throw new Error("A payment reference is required.");await api(`/returns/${kind}/${id}/refund`,"POST",{amountMinor:Math.round(parsed*100),mode:"cash",reference:reference.trim(),date:localDateKey()});await refresh();}
  async function printNote(kind:"sales"|"purchases",id:string){setDocumentKind(kind);setDocument(await api<any>(`/returns/${kind}/${id}`));}
  async function exportAll(){const report=await api<any>(`/returns/report?from=${from}&to=${to}`);exportRows("returns-summary",[...((report.byReason||[]).map((x:any)=>({Kind:"Sales return reason",Reason:x.reason,Count:x.count,AmountMinor:x.total_minor}))),...((report.byCustomer||[]).map((x:any)=>({Kind:"Sales return customer",Customer:x.customer,Count:x.count,AmountMinor:x.total_minor}))),...((report.salesByProduct||[]).map((x:any)=>({Kind:"Sales return product",Product:x.product,SKU:x.sku,Quantity:x.quantity,AmountMinor:x.total_minor}))),...((report.purchasesBySupplier||[]).map((x:any)=>({Kind:"Purchase return supplier",Supplier:x.supplier,Count:x.count,AmountMinor:x.total_minor}))),...((report.purchasesByProduct||[]).map((x:any)=>({Kind:"Purchase return product",Product:x.product,SKU:x.sku,Quantity:x.quantity,AmountMinor:x.total_minor})))]);}
  return <div className="returns-workspace">
    <div className="section-heading"><div><span className="eyebrow">RETURNS &amp; TAX ADJUSTMENTS</span><h2>Sales and purchase returns</h2><p className="muted">Issue linked credit and debit notes. Stock, tax and balances update with each confirmed return.</p></div><button className="secondary-action" type="button" onClick={()=>void runUi(exportAll)}>Export returns report to Excel</button></div>
    {ownerAdmin&&<section className="panel return-approval-setting"><div><strong>Require approval for staff returns</strong><p className="muted">Cashier return requests stay pending until a different owner, admin or manager approves them.</p></div><label className="toggle-label"><input type="checkbox" checked={settings.requireApproval} onChange={event=>void runUi(async()=>{const next=await api<ReturnSettings>("/returns/settings","PATCH",{requireApproval:event.target.checked});setSettings(next);await refresh();})}/> Require approval</label></section>}
    <div className="return-form-grid">
      <section className="panel"><div className="panel-heading"><div><h3>Customer sales return</h3><p className="muted">Return quantity is limited to the original invoice balance.</p></div><span className="panel-icon">CN</span></div><label>Invoice<select value={saleInvoiceId} onChange={event=>setSaleInvoiceId(event.target.value)}><option value="">Choose issued invoice</option>{invoices.map(item=><option key={item.id} value={item.id}>{item.number} · {item.customer} · {money(item.total_minor,item.currency)}</option>)}</select></label>{saleDetail&&<div className="return-item-list">{saleDetail.lines.map((line:any,index:number)=><div className="return-item-row" key={line.id||index}><div><strong>{line.description}</strong><small>{line.quantity} sold · {line.hsn_code||"No HSN"} · {percentFromBps(line.gst_rate_bps||0)} GST</small></div><input aria-label={`Return quantity ${line.description}`} type="number" min="0" max={line.quantity} step="1" value={saleQty[String(line.id)]||0} onChange={event=>setSaleQty(current=>({...current,[String(line.id)]:Number(event.target.value)}))}/><select aria-label={`Condition ${line.description}`} value={saleCondition[String(line.id)]||"resaleable"} onChange={event=>setSaleCondition(current=>({...current,[String(line.id)]:event.target.value as "resaleable"|"damaged"}))}><option value="resaleable">Resaleable</option><option value="damaged">Damaged</option></select></div>)}</div>}<label>Return reason<input value={saleReason} onChange={event=>setSaleReason(event.target.value)} placeholder="Damaged, wrong item, excess quantity, quality issue…" maxLength={500}/></label><Button variant="primary" type="button" disabled={!saleDetail||!saleReason.trim()} onClick={()=>void runUi(createSales)}>Create sales return</Button></section>
      <section className="panel"><div className="panel-heading"><div><h3>Supplier purchase return</h3><p className="muted">Stock must be available to return items to the supplier.</p></div><span className="panel-icon">DN</span></div><label>Purchase<select value={purchaseId} onChange={event=>setPurchaseId(event.target.value)}><option value="">Choose confirmed purchase</option>{purchases.map(item=><option key={item.id} value={item.id}>{item.number} · {item.supplier_name} · {money(item.total_minor,item.currency)}</option>)}</select></label>{purchaseDetail&&<div className="return-item-list">{purchaseDetail.lines.map((line:any,index:number)=><div className="return-item-row" key={line.id||index}><div><strong>{line.description}</strong><small>{line.quantity} purchased · {line.hsn_code||"No HSN"} · {percentFromBps(line.gst_rate_bps||0)} GST</small></div><input aria-label={`Purchase return quantity ${line.description}`} type="number" min="0" max={line.quantity} step="1" value={purchaseQty[String(line.id)]||0} onChange={event=>setPurchaseQty(current=>({...current,[String(line.id)]:Number(event.target.value)}))}/></div>)}</div>}<label>Return reason<input value={purchaseReason} onChange={event=>setPurchaseReason(event.target.value)} placeholder="Damaged, wrong item, excess quantity…" maxLength={500}/></label>{ownerAdmin&&<label className="inline-check"><input type="checkbox" checked={overrideStock} onChange={event=>setOverrideStock(event.target.checked)}/> Allow stock below zero with owner/admin override</label>}<Button variant="primary" type="button" disabled={!purchaseDetail||!purchaseReason.trim()} onClick={()=>void runUi(createPurchaseReturn)}>Create purchase return</Button></section>
    </div>
    <section className="panel"><div className="panel-heading"><div><h3>Credit notes · Sales returns</h3><p className="muted">{salesReturns.length} notes in this date range.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("sales-returns",salesReturns.map(row=>({Number:row.number,Customer:row.customer,Invoice:row.invoice_number||"No invoice reference",Reason:row.return_reason||row.reason,Status:row.status,AmountMinor:row.total_minor,RefundedMinor:row.refunded_minor,Date:row.issued_at}))) }>Export credit notes</button></div>{salesReturns.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>NOTE</th><th>CUSTOMER / INVOICE</th><th>REASON</th><th>STATUS</th><th>AMOUNT</th><th>ACTIONS</th></tr></thead><tbody>{salesReturns.map(row=><tr key={row.id}><td>{invoiceDueLabel(row.issued_at)}</td><td>{row.number}</td><td>{row.customer}<br/><small>{row.invoice_number||"No invoice reference"}</small></td><td>{row.return_reason||row.reason}</td><td>{row.status}</td><td>{money(row.total_minor,row.currency||"INR")}</td><td className="return-actions">{row.status==="pending_approval"&&canApprove&&<button className="inline-link" onClick={()=>void runUi(()=>approve("sales",row.id))}>Approve</button>}{row.status==="issued"&&<><button className="inline-link" onClick={()=>void runUi(()=>editReturn("sales",row.id,row.return_reason||row.reason))}>Edit</button><button className="inline-link" onClick={()=>void runUi(()=>printNote("sales",row.id))}>Print / PDF</button><button className="inline-link" onClick={()=>void runUi(()=>refund("sales",row.id))}>Refund</button>{canApprove&&<button className="inline-link danger-link" onClick={()=>void runUi(()=>cancel("sales",row.id))}>Cancel</button>}</>}</td></tr>)}</tbody></table></div>:<Empty label="No customer returns" description="Create a sales return against an invoice to issue a credit note."/>}</section>
    <section className="panel"><div className="panel-heading"><div><h3>Debit notes · Purchase returns</h3><p className="muted">{purchaseReturns.length} notes in this date range.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("purchase-returns",purchaseReturns.map(row=>({Number:row.number,Supplier:row.supplier,Purchase:row.purchase_number||"",SupplierInvoice:row.supplier_invoice_number||"",Reason:row.reason,Status:row.status,AmountMinor:row.total_minor,RefundedMinor:row.refunded_minor,Date:row.created_at}))) }>Export debit notes</button></div>{purchaseReturns.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>NOTE</th><th>SUPPLIER / PURCHASE</th><th>REASON</th><th>STATUS</th><th>AMOUNT</th><th>ACTIONS</th></tr></thead><tbody>{purchaseReturns.map(row=><tr key={row.id}><td>{invoiceDueLabel(row.created_at)}</td><td>{row.number}</td><td>{row.supplier}<br/><small>{row.purchase_number} · {row.supplier_invoice_number||""}</small></td><td>{row.reason}</td><td>{row.status}</td><td>{money(row.total_minor,"INR")}</td><td className="return-actions">{row.status==="pending_approval"&&canApprove&&<button className="inline-link" onClick={()=>void runUi(()=>approve("purchases",row.id))}>Approve</button>}{row.status==="issued"&&<><button className="inline-link" onClick={()=>void runUi(()=>editReturn("purchases",row.id,row.reason))}>Edit</button><button className="inline-link" onClick={()=>void runUi(()=>printNote("purchases",row.id))}>Print / PDF</button><button className="inline-link" onClick={()=>void runUi(()=>refund("purchases",row.id))}>Receive refund</button>{canApprove&&<button className="inline-link danger-link" onClick={()=>void runUi(()=>cancel("purchases",row.id))}>Cancel</button>}</>}</td></tr>)}</tbody></table></div>:<Empty label="No supplier returns" description="Create a purchase return to issue a debit note and reduce stock."/>}</section>
    {document&&<div className="return-print-sheet"><div className="return-print-heading"><div><strong>{document.company_name}</strong><p>{document.company_address_line1} {document.company_address_line2} · {document.company_city} · {document.company_state}</p><p>GSTIN: {document.company_gstin||"—"} · {document.billing_email||""} · {document.company_phone||""}</p></div><h1>{documentKind==="sales"?"CREDIT NOTE":"DEBIT NOTE"}</h1></div><hr/><h2>{document.number}</h2><p>{documentKind==="sales"?"Customer":"Supplier"}: {document.customer||document.supplier} · Original {documentKind==="sales"?"invoice":"purchase"}: {document.invoice_number||document.purchase_number||"—"}</p><p>Reason: {document.return_reason||document.reason} · Date: {invoiceDueLabel(document.issued_at||document.created_at)}</p><table className="data-table"><thead><tr><th>ITEM</th><th>HSN</th><th>QTY</th><th>TAXABLE</th><th>CGST</th><th>SGST</th><th>IGST</th><th>TOTAL</th></tr></thead><tbody>{(document.lines||[]).map((line:any,index:number)=><tr key={index}><td>{line.description} {line.item_condition==="damaged"?"(Damaged)":""}</td><td>{line.hsn_code||"—"}</td><td>{line.quantity}</td><td>{money(line.taxable_minor,"INR")}</td><td>{money(line.cgst_minor,"INR")}</td><td>{money(line.sgst_minor,"INR")}</td><td>{money(line.igst_minor,"INR")}</td><td>{money(line.total_minor,"INR")}</td></tr>)}</tbody></table><div className="return-print-total">Grand total <strong>{money(document.total_minor,"INR")}</strong></div><button className="secondary-action hide-print" onClick={()=>setDocument(null)}>Close</button></div>}
  </div>;
  function runUi(task:()=>Promise<unknown>){void task().catch(error=>window.alert(error instanceof Error?error.message:"The return action failed."));}
}

function OwnerReportsView({
  data, from, to, preset, canViewCost, collectedMonth, customers, suppliers, products, customerId, supplierId, productId, movementType, setCustomerId, setSupplierId, setProductId, setMovementType, setFrom, setTo, setRange, refresh, exportRows,
}: {
  data: ReportBundle | null;
  from: string;
  to: string;
  preset: string;
  canViewCost: boolean;
  collectedMonth: string;
  customers: Party[];
  suppliers: Supplier[];
  products: InventoryProduct[];
  customerId: string;
  supplierId: string;
  productId: string;
  movementType: string;
  setCustomerId: (value:string)=>void;
  setSupplierId: (value:string)=>void;
  setProductId: (value:string)=>void;
  setMovementType: (value:string)=>void;
  setFrom: (value: string) => void;
  setTo: (value: string) => void;
  setRange: (value: string) => void;
  refresh: () => void;
  exportRows: (name: string, rows: Record<string, unknown>[]) => void;
}) {
  const dashboard=data?.dashboard, salesRows=data?.sales?.rows||[], purchaseRows=data?.purchase?.rows||[], stockRows=data?.stock?.products||[], profitRows=data?.profit?.rows||[];
  const fmt=(value:unknown,currency="INR")=>money(String(value??0),currency);
  const currencyTotal=(rows:any[],key:string)=>rows.map(row=>fmt(row[key],row.currency||"INR")).join(" · ")||fmt(0);
  const chart=(rows:any[],label:(row:any)=>string,key:string)=>{
    const max=Math.max(1,...rows.map(row=>Number(row[key]||0)));
    return rows.length?<div className="report-bars">{rows.map((row,index)=><div className="report-bar-row" key={`${label(row)}-${index}`}><span>{label(row)}</span><div><i style={{width:`${Math.max(2,Number(row[key]||0)/max*100)}%`}} /></div><strong>{fmt(row[key],row.currency||"INR")}</strong></div>)}</div>:<p className="muted">No activity in this period.</p>;
  };
  const sum=(rows:any[],key:string)=>rows.reduce((total,row)=>total+Number(row[key]||0),0);
  const saleExport=salesRows.map((row:any)=>({Invoice:row.number,Customer:row.customer,GSTIN:row.gstin||"",Date:row.invoice_date,Taxable:Number(row.taxable_minor)/100,CGST:Number(row.cgst_minor)/100,SGST:Number(row.sgst_minor)/100,IGST:Number(row.igst_minor)/100,Total:Number(row.total_minor)/100,Paid:Number(row.paid_minor)/100,Balance:Number(row.balance_minor)/100}));
  const purchaseExport=purchaseRows.map((row:any)=>({Purchase:row.number,Supplier:row.supplier,Date:row.purchase_date,Taxable:Number(row.taxable_minor)/100,CGST:Number(row.cgst_minor)/100,SGST:Number(row.sgst_minor)/100,IGST:Number(row.igst_minor)/100,Total:Number(row.total_minor)/100,Paid:Number(row.paid_minor)/100,Balance:Number(row.balance_minor)/100}));
  const stockExport=stockRows.map((row:any)=>({SKU:row.sku,Product:row.name,Category:row.category||"",Unit:row.unit,Quantity:row.quantity_on_hand,"Reorder point":row.reorder_level,"Stock value at selling price":Number(row.stock_value_sale_minor)/100,...(canViewCost?{"Stock value at cost":Number(row.stock_value_cost_minor)/100}: {})}));
  return <>
    <section className="panel report-controls"><div className="panel-heading"><div><span className="eyebrow">OWNER DASHBOARD</span><h2>Reports &amp; business snapshot</h2><p className="muted">Aggregated from this workspace’s invoices, payments, purchases and stock ledger.</p></div><div className="report-action-row"><button className="secondary-action" type="button" onClick={()=>window.print()}>Print / save PDF</button><button className="primary" type="button" onClick={refresh}>Refresh</button></div></div><div className="form-grid"><label>Period<select value={preset} onChange={event=>setRange(event.target.value)}><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This week</option><option value="month">This month</option><option value="last-month">Last month</option><option value="custom">Custom range</option></select></label><label>From<input type="date" value={from} onChange={event=>setFrom(event.target.value)} /></label><label>To<input type="date" value={to} onChange={event=>setTo(event.target.value)} /></label><label>Customer filter<select value={customerId} onChange={event=>setCustomerId(event.target.value)}><option value="">All customers</option>{customers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Supplier filter<select value={supplierId} onChange={event=>setSupplierId(event.target.value)}><option value="">All suppliers</option>{suppliers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Stock product<select value={productId} onChange={event=>setProductId(event.target.value)}><option value="">All products</option>{products.map(p=><option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></label><label>Movement type<select value={movementType} onChange={event=>setMovementType(event.target.value)}><option value="">All movement types</option>{["opening","purchase","purchase_edit_adjustment","purchase_cancel_reversal","stock_in","sale","invoice_cancel_reversal","invoice_edit_adjustment","damage","correction","return"].map(type=><option value={type} key={type}>{type.replaceAll("_"," ")}</option>)}</select></label><span className="muted report-range-note">{data?`${data.dashboard?.from} to ${data.dashboard?.to}`:"Choose a date range to load reports."}</span></div></section>
    {!data?<section className="panel"><Empty label="Loading reports" description="The workspace reports are being summarized." /></section>:<>
      <div className="stats-grid report-stat-grid">
        <Metric label="Sales" value={currencyTotal(dashboard.sales||[],"total_minor")} hint={`${sum(dashboard.sales||[],"invoice_count")} invoices · selected period`} />
        <Metric label="Collection received" value={currencyTotal(dashboard.collections||[],"total_minor")} hint="Payments received in period" />
        <Metric label="Purchase total" value={currencyTotal(dashboard.purchases||[],"total_minor")} hint="Confirmed purchases in period" />
        <Metric label="Supplier payments" value={currencyTotal(dashboard.supplier_payments||[],"total_minor")} hint="Payments made in period" />
        <Metric label="Total receivable" value={fmt(dashboard.receivable?.total_minor)} hint="Customer balances due" />
        <Metric label="Overdue receivable" value={fmt(dashboard.receivable?.overdue_minor)} hint="Past due invoices" />
        <Metric label="Due today" value={fmt(dashboard.receivable?.due_today_minor)} hint="Customer invoices due today" />
        <Metric label="Collected this month" value={fmt(collectedMonth)} hint="Customer payments received" />
        <Metric label="Payable" value={fmt(dashboard.payable?.total_minor)} hint={`Due this week ${fmt(dashboard.payable?.due_this_week_minor)}`} />
        <Metric label="Stock value · selling" value={fmt(dashboard.stock?.stock_value_sale_minor)} hint={`${dashboard.stock?.units||0} units on hand`} />
        {canViewCost&&<Metric label="Stock value · cost" value={fmt(dashboard.stock?.stock_value_cost_minor)} hint="Current on-hand quantity × current cost" />}
        <Metric label="Low stock items" value={String(dashboard.stock?.low_stock_count||0)} hint="At or below reorder point" />
        <Metric label="Out of stock" value={String(dashboard.stock?.out_of_stock_count||0)} hint="No stock available" />
        {canViewCost&&dashboard.profit&&<Metric label="Gross profit" value={currencyTotal(dashboard.profit,"profit_minor")} hint="Taxable sales less recorded cost estimate" />}
      </div>
      <div className="two-column report-chart-grid"><section className="panel"><div className="panel-heading"><div><h2>Daily sales trend</h2><p className="muted">Invoice totals, cancelled invoices excluded</p></div></div>{chart(dashboard.daily_sales||[],(r:any)=>String(r.date).slice(0,10),"total_minor")}</section><section className="panel"><div className="panel-heading"><div><h2>Sales by category</h2><p className="muted">Taxable value</p></div></div>{chart(dashboard.sales_by_category||[],(r:any)=>r.category,"taxable_minor")}</section></div>
      <div className="two-column report-chart-grid"><section className="panel"><div className="panel-heading"><h2>Top products by quantity</h2></div>{(dashboard.top_products||[]).length?<div className="table-wrap"><table className="data-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>QTY</th><th>TAXABLE VALUE</th></tr></thead><tbody>{dashboard.top_products.map((row:any)=><tr key={row.product_id}><td>{row.name}</td><td>{row.sku}</td><td>{row.quantity}</td><td>{fmt(row.taxable_minor)}</td></tr>)}</tbody></table></div>:<Empty label="No product sales" description="Sales by product will appear here." />}</section><section className="panel"><div className="panel-heading"><h2>Top customers by sales</h2></div>{(dashboard.top_customers||[]).length?<div className="table-wrap"><table className="data-table"><thead><tr><th>CUSTOMER</th><th>INVOICES</th><th>SALES</th></tr></thead><tbody>{dashboard.top_customers.map((row:any)=><tr key={row.customer_id}><td>{row.name}</td><td>{row.invoice_count}</td><td>{fmt(row.sales_minor)}</td></tr>)}</tbody></table></div>:<Empty label="No customer sales" description="Customer sales ranking will appear here." />}</section></div>
      <div className="two-column report-chart-grid"><section className="panel"><ReportMiniTable title="Top products by value" rows={dashboard.top_products_by_value||[]} columns={[["name","Product"],["sku","SKU"],["quantity","Qty"],["taxable_minor","Taxable value"]]} fmt={fmt}/></section><section className="panel"><ReportMiniTable title="Top customers by outstanding" rows={dashboard.top_outstanding||[]} columns={[["name","Customer"],["balance_minor","Outstanding"]]} fmt={fmt}/></section></div>
      <section className="panel"><div className="panel-heading"><div><h2>Alerts</h2><p className="muted">Items needing attention in this workspace</p></div></div><div className="two-column"><AlertList title="Low stock" rows={dashboard.low_stock||[]} format={(row:any)=>`${row.name} · ${row.stock_on_hand} on hand · reorder at ${row.reorder_level}`} /><AlertList title="Overdue invoices" rows={dashboard.overdue_invoices||[]} format={(row:any)=>`${row.number} · ${row.customer} · ${fmt(row.balance_minor)} · due ${String(row.due_at).slice(0,10)}`} /><AlertList title="Invoices due today" rows={dashboard.due_today||[]} format={(row:any)=>`${row.number} · ${row.customer} · ${fmt(row.balance_minor)}`} /><AlertList title="Supplier payments due this week" rows={dashboard.supplier_due_this_week||[]} format={(row:any)=>`${row.number} · ${row.supplier} · ${fmt(row.balance_minor)} · due ${String(row.due_date).slice(0,10)}`} /></div></section>
      {canViewCost&&data.profit&&<section className="panel"><div className="panel-heading"><div><h2>Gross profit report</h2><p className="muted">{data.profit.costing_method}</p></div><button type="button" className="secondary-action" onClick={()=>exportRows("profit",profitRows.map((row:any)=>({Product:row.product,SKU:row.sku,Category:row.category,Customer:row.customer,Quantity:row.quantity,"Sales excluding GST":Number(row.sales_minor)/100,"Cost of goods":Number(row.cost_minor)/100,"Gross profit":Number(row.profit_minor)/100,"Margin %":Number(row.sales_minor)?(Number(row.profit_minor)/Number(row.sales_minor)*100).toFixed(2):"0.00"})))}>Export profit</button></div><div className="report-gst-grid">{(data.profit.totals||[]).map((row:any)=><div className="report-gst-tile" key={row.currency}><small>Overall gross profit · {row.currency}</small><strong>{fmt(row.profit_minor,row.currency)}</strong><span className="muted">Sales {fmt(row.sales_minor,row.currency)} · Cost {fmt(row.cost_minor,row.currency)}</span></div>)}</div><div className="two-column"><ReportMiniTable title="Profit by product" rows={data.profit.byProduct||[]} columns={[["label","Product"],["quantity","Qty"],["sales_minor","Sales ex GST"],["cost_minor","Cost"],["profit_minor","Profit"]]} fmt={fmt}/><ReportMiniTable title="Profit by category" rows={data.profit.byCategory||[]} columns={[["label","Category"],["sales_minor","Sales ex GST"],["cost_minor","Cost"],["profit_minor","Profit"]]} fmt={fmt}/><ReportMiniTable title="Profit by customer" rows={data.profit.byCustomer||[]} columns={[["label","Customer"],["sales_minor","Sales ex GST"],["cost_minor","Cost"],["profit_minor","Profit"]]} fmt={fmt}/></div><div className="table-wrap"><h3>Product and customer detail</h3><table className="data-table"><thead><tr><th>PRODUCT</th><th>CATEGORY</th><th>CUSTOMER</th><th>QTY</th><th>SALES EX GST</th><th>COST</th><th>PROFIT</th><th>MARGIN</th></tr></thead><tbody>{profitRows.map((row:any,index:number)=><tr key={`${row.product_id}-${row.customer_id}-${index}`}><td>{row.product}</td><td>{row.category}</td><td>{row.customer}</td><td>{row.quantity}</td><td>{fmt(row.sales_minor,row.currency)}</td><td>{fmt(row.cost_minor,row.currency)}</td><td>{fmt(row.profit_minor,row.currency)}</td><td>{Number(row.sales_minor)?`${(Number(row.profit_minor)/Number(row.sales_minor)*100).toFixed(2)}%`:"0.00%"}</td></tr>)}</tbody></table>{!profitRows.length&&<Empty label="No profit data" description="Issued invoice lines with product costs will appear here." />}</div></section>}
      <section className="panel"><div className="panel-heading"><div><h2>Sales register</h2><p className="muted">Cancelled invoices are excluded from totals and shown separately.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("sales",saleExport)}>Export sales Excel</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>INVOICE</th><th>CUSTOMER</th><th>DATE</th><th>TAXABLE</th><th>CGST</th><th>SGST</th><th>IGST</th><th>TOTAL</th><th>PAID</th><th>BALANCE</th></tr></thead><tbody>{salesRows.map((row:any)=><tr key={row.id}><td>{row.number}</td><td>{row.customer}</td><td>{String(row.invoice_date).slice(0,10)}</td><td>{fmt(row.taxable_minor,row.currency)}</td><td>{fmt(row.cgst_minor,row.currency)}</td><td>{fmt(row.sgst_minor,row.currency)}</td><td>{fmt(row.igst_minor,row.currency)}</td><td>{fmt(row.total_minor,row.currency)}</td><td>{fmt(row.paid_minor,row.currency)}</td><td>{fmt(row.balance_minor,row.currency)}</td></tr>)}</tbody></table>{!salesRows.length&&<Empty label="No invoices in this period" description="Issued and paid invoices will appear here." />}</div>{(data.sales?.cancelled||[]).length>0&&<details className="report-cancelled"><summary>Cancelled invoices ({data.sales.cancelled.length})</summary><div className="table-wrap"><table className="data-table"><thead><tr><th>INVOICE</th><th>CUSTOMER</th><th>DATE</th><th>STATUS</th></tr></thead><tbody>{data.sales.cancelled.map((row:any)=><tr key={row.id}><td>{row.number}</td><td>{row.customer}</td><td>{String(row.invoice_date).slice(0,10)}</td><td>Cancelled</td></tr>)}</tbody></table></div></details>}</section>
      <section className="panel"><div className="panel-heading"><h2>Month-wise sales summary</h2></div><ReportMiniTable title="Sales by month" rows={data.sales.monthly||[]} columns={[["month","Month"],["currency","Currency"],["invoice_count","Invoices"],["total_minor","Sales"]]} fmt={fmt}/></section>
      <section className="panel"><div className="panel-heading"><div><h2>Purchase register</h2><p className="muted">Confirmed supplier purchases and allocated payments.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("purchase-reports",purchaseExport)}>Export purchases Excel</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>PURCHASE</th><th>SUPPLIER</th><th>DATE</th><th>TAXABLE</th><th>CGST</th><th>SGST</th><th>IGST</th><th>TOTAL</th><th>PAID</th><th>BALANCE</th></tr></thead><tbody>{purchaseRows.map((row:any)=><tr key={row.id}><td>{row.number}</td><td>{row.supplier}</td><td>{String(row.purchase_date).slice(0,10)}</td><td>{fmt(row.taxable_minor,row.currency)}</td><td>{fmt(row.cgst_minor,row.currency)}</td><td>{fmt(row.sgst_minor,row.currency)}</td><td>{fmt(row.igst_minor,row.currency)}</td><td>{fmt(row.total_minor,row.currency)}</td><td>{fmt(row.paid_minor,row.currency)}</td><td>{fmt(row.balance_minor,row.currency)}</td></tr>)}</tbody></table>{!purchaseRows.length&&<Empty label="No purchases in this period" description="Confirmed purchases will appear here." />}</div></section>
      <div className="two-column"><section className="panel"><ReportMiniTable title="Purchases by supplier" rows={data.purchase.bySupplier||[]} columns={[["supplier","Supplier"],["purchase_count","Purchases"],["total_minor","Total"]]} fmt={fmt}/></section><section className="panel"><ReportMiniTable title="Purchases by product" rows={data.purchase.byProduct||[]} columns={[["name","Product"],["sku","SKU"],["quantity","Qty"],["taxable_minor","Taxable"]]} fmt={fmt}/></section></div>
      <section className="panel"><div className="panel-heading"><div><h2>Stock report</h2><p className="muted">Current stock and movement history. Dead stock has had no issued sale in 90 days.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("stock",stockExport)}>Export stock Excel</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>SKU</th><th>PRODUCT</th><th>CATEGORY</th><th>QTY</th><th>REORDER</th><th>VALUE · SELLING</th>{canViewCost&&<th>VALUE · COST</th>}<th>STATUS</th></tr></thead><tbody>{stockRows.map((row:any)=><tr key={row.id}><td>{row.sku}</td><td>{row.name}</td><td>{row.category||"—"}</td><td>{row.quantity_on_hand} {row.unit}</td><td>{row.reorder_level}</td><td>{fmt(row.stock_value_sale_minor)}</td>{canViewCost&&<td>{fmt(row.stock_value_cost_minor)}</td>}<td>{Number(row.quantity_on_hand)<=0?"Out of stock":Number(row.quantity_on_hand)<=Number(row.reorder_level)?"Low stock":"Healthy"}</td></tr>)}</tbody></table>{!stockRows.length&&<Empty label="No products yet" description="Products and current stock will appear here." />}</div>{data.stock.dead_stock?.length>0&&<p className="muted">Dead stock: {data.stock.dead_stock.map((row:any)=>row.name).join(", ")}</p>}</section>
      <section className="panel"><div className="panel-heading"><h2>Stock movement history</h2><span className="muted">Most recent 2,000 movements in selected dates</span></div>{data.stock.movements?.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>PRODUCT</th><th>TYPE</th><th>CHANGE</th><th>BEFORE</th><th>AFTER</th><th>REFERENCE</th></tr></thead><tbody>{data.stock.movements.map((row:any)=><tr key={row.id}><td>{new Date(row.created_at).toLocaleString()}</td><td>{row.sku} · {row.product}</td><td>{row.movement_type}</td><td>{row.quantity_delta}</td><td>{row.stock_before}</td><td>{row.stock_after}</td><td>{row.reference_type} · {row.reference_id}</td></tr>)}</tbody></table></div>:<Empty label="No stock movements" description="Stock ledger movements in the selected period will appear here." />}</section>
      <section className="panel"><div className="panel-heading"><div><h2>GST accountant summary</h2><p className="muted">{data.gst.notice}</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("gst",(data.gst.hsn||[]).map((row:any)=>({HSN:row.hsn_code,Quantity:row.quantity,Taxable:Number(row.taxable_minor)/100,CGST:Number(row.cgst_minor)/100,SGST:Number(row.sgst_minor)/100,IGST:Number(row.igst_minor)/100})))}>Export GST Excel</button></div><div className="report-gst-grid">{[{name:"Outward taxable",value:fmt(data.gst.outward?.taxable_minor)},{name:"CGST collected",value:fmt(data.gst.outward?.cgst_minor)},{name:"SGST collected",value:fmt(data.gst.outward?.sgst_minor)},{name:"IGST collected",value:fmt(data.gst.outward?.igst_minor)},{name:"Input tax credit",value:fmt(Number(data.gst.input_tax_credit?.cgst_minor||0)+Number(data.gst.input_tax_credit?.sgst_minor||0)+Number(data.gst.input_tax_credit?.igst_minor||0))},{name:"Net GST estimate",value:fmt(data.gst.net_gst_payable_minor)}].map(item=><div className="report-gst-tile" key={item.name}><small>{item.name}</small><strong>{item.value}</strong></div>)}</div><div className="two-column"><ReportMiniTable title="B2B / B2C" rows={data.gst.b2b_b2c||[]} columns={[["supply_class","Type"],["invoice_count","Invoices"],["taxable_minor","Taxable"]]} fmt={fmt}/><ReportMiniTable title="HSN summary" rows={data.gst.hsn||[]} columns={[["hsn_code","HSN"],["quantity","Qty"],["taxable_minor","Taxable"],["cgst_minor","CGST"],["sgst_minor","SGST"],["igst_minor","IGST"]]} fmt={fmt}/><ReportMiniTable title="Tax rate summary" rows={data.gst.tax_rates||[]} columns={[["gst_rate_bps","Rate (basis points)"],["taxable_minor","Taxable"],["cgst_minor","CGST"],["sgst_minor","SGST"],["igst_minor","IGST"]]} fmt={fmt}/></div></section>
      <div className="two-column"><section className="panel"><div className="panel-heading"><h2>Receivable ageing</h2></div><AgeingTable rows={data.money.receivables||[]} nameKey="name" fmt={fmt}/></section><section className="panel"><div className="panel-heading"><h2>Payable ageing</h2></div><AgeingTable rows={data.money.payables||[]} nameKey="name" fmt={fmt}/></section></div>
      <section className="panel"><div className="panel-heading"><div><h2>Cash flow snapshot</h2><p className="muted">Cash in and supplier cash out during the selected period.</p></div><button className="secondary-action" type="button" onClick={()=>exportRows("collections",[...(data.money.collections||[]).map((row:any)=>({Type:"Collection",Mode:row.payment_mode,Count:row.payment_count,Amount:Number(row.amount_minor)/100})),...(data.money.supplier_payments||[]).map((row:any)=>({Type:"Supplier payment",Mode:row.payment_mode,Count:row.payment_count,Amount:Number(row.amount_minor)/100}))])}>Export money report</button></div><div className="stats-grid"><Metric label="Money in" value={fmt(data.money.totals?.money_in_minor)} hint="Recorded customer collections"/><Metric label="Money out" value={fmt(data.money.totals?.money_out_minor)} hint="Recorded supplier payments"/><Metric label="Net cash movement" value={fmt(Number(data.money.totals?.money_in_minor||0)-Number(data.money.totals?.money_out_minor||0))} hint="Money in less money out"/></div><div className="two-column"><ReportMiniTable title="Collections by mode" rows={data.money.collections||[]} columns={[["payment_mode","Mode"],["payment_count","Payments"],["amount_minor","Amount"]]} fmt={fmt}/><ReportMiniTable title="Supplier payments by mode" rows={data.money.supplier_payments||[]} columns={[["payment_mode","Mode"],["payment_count","Payments"],["amount_minor","Amount"]]} fmt={fmt}/></div></section>
      <section className="panel"><div className="panel-heading"><div><h2>Recent activity</h2><p className="muted">Invoices, collections, purchases and supplier payments</p></div></div>{dashboard.recent_activity?.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>DATE</th><th>TYPE</th><th>REFERENCE</th><th>PARTY</th><th>AMOUNT</th></tr></thead><tbody>{dashboard.recent_activity.map((row:any)=><tr key={`${row.kind}-${row.id}`}><td>{new Date(row.happened_at).toLocaleString()}</td><td>{String(row.kind).replaceAll("_"," ")}</td><td>{row.reference}</td><td>{row.party}</td><td>{fmt(row.amount_minor)}</td></tr>)}</tbody></table></div>:<Empty label="No recent activity" description="New business activity will appear here." />}</section>
    </>}
  </>;
}

function Metric({label,value,hint}:{label:string;value:string;hint:string}) { return <div className="stat-card"><div className="stat-label"><span className="metric-title">{label}</span></div><strong>{value}</strong><small>{hint}</small></div>; }
function AlertList({title,rows,format}:{title:string;rows:any[];format:(row:any)=>string}) { return <div className="report-alert-list"><h3>{title} <span>{rows.length}</span></h3>{rows.length?<ul>{rows.slice(0,5).map((row:any,index:number)=><li key={row.id||row.product_id||index}>{format(row)}</li>)}</ul>:<p className="muted">Nothing needs attention.</p>}</div>; }
function ReportMiniTable({title,rows,columns,fmt}:{title:string;rows:any[];columns:[string,string][];fmt:(value:unknown,currency?:string)=>string}) { return <div><h3>{title}</h3>{rows.length?<div className="table-wrap"><table className="data-table"><thead><tr>{columns.map(([,label])=><th key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row:any,index:number)=><tr key={index}>{columns.map(([key,label])=><td key={label}>{key.endsWith("_minor")?fmt(row[key]):row[key]}</td>)}</tr>)}</tbody></table></div>:<p className="muted">No rows for this period.</p>}</div>; }
function AgeingTable({rows,nameKey,fmt}:{rows:any[];nameKey:string;fmt:(value:unknown,currency?:string)=>string}) { return rows.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>PARTY</th><th>NOT DUE</th><th>0–30</th><th>31–60</th><th>61–90</th><th>90+</th><th>TOTAL</th></tr></thead><tbody>{rows.map((row:any)=><tr key={row.customer_id||row.supplier_id}><td>{row[nameKey]}</td><td>{fmt(row.not_due_minor)}</td><td>{fmt(row.days_0_30_minor)}</td><td>{fmt(row.days_31_60_minor)}</td><td>{fmt(row.days_61_90_minor)}</td><td>{fmt(row.days_90_plus_minor)}</td><td>{fmt(row.balance_minor)}</td></tr>)}</tbody></table></div>:<p className="muted">No outstanding balance for this period.</p>; }

function NavIcon({ kind }: { kind: Tab }) {
  const paths: Partial<Record<Tab, React.ReactNode>> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    invoices: (
      <>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M9 11h6M9 15h6" />
      </>
    ),
    customers: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a6 6 0 0 1 12 0v2M17 6a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1" />
      </>
    ),
    inventory: (
      <>
        <path d="m3 7 9-4 9 4v10l-9 4-9-4z" />
        <path d="m3 7 9 4 9-4M12 11v10M7.5 5l9 4" />
      </>
    ),
    purchases: (
      <>
        <path d="M3 7h18v13H3z" />
        <path d="M7 7V4h10v3M3 11h18M9 11v2h6v-2" />
      </>
    ),
    suppliers: (
      <>
        <path d="M8 12h8M12 8v8" />
        <path d="M4 7h5l3 3 3-3h5M4 17h5l3-3 3 3h5" />
        <path d="M4 7v10M20 7v10" />
      </>
    ),
    receivables: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 10h18M7 15h4" />
      </>
    ),
    imports: (
      <>
        <path d="M12 3v12M8 7l4-4 4 4" />
        <path d="M5 14v6h14v-6M9 17h6" />
      </>
    ),
    team: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 5v1" />
      </>
    ),
    "core-reports": (
      <>
        <path d="M4 20V5M4 20h17" />
        <path d="M7 15h3v3H7zM12 10h3v8h-3zM17 6h3v12h-3z" />
      </>
    ),
    returns: (
      <>
        <path d="M9 14 5 10l4-4" />
        <path d="M5 10h9a5 5 0 0 1 0 10h-2M15 10l4-4-4-4" />
      </>
    ),
    "commercial-docs": (
      <>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M9 11h6M9 15h6M9 18h4" />
      </>
    ),
    pos: (
      <>
        <path d="M4 4h2v2H4zM9 4h2v2H9zM14 4h2v2h-2zM19 4h1v2h-1zM4 9h2v2H4zM9 9h2v2H9zM14 9h2v2h-2zM19 9h1v2h-1zM4 14h2v2H4zM9 14h2v2H9zM14 14h2v2h-2z" />
        <path d="M4 19h2M9 19h2M14 19h6" />
      </>
    ),
    accounts: (
      <>
        <rect x="3" y="5" width="18" height="15" rx="2" />
        <path d="M3 10h18M8 15h4" />
      </>
    ),
    recurring: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3" />
      </>
    ),
    "credit-notes": (
      <>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M9 12h6M12 9v6M9 18h6" />
      </>
    ),
    reminders: (
      <>
        <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        <path d="M9 12h6" />
      </>
    ),
    reports: (
      <>
        <path d="M4 20V5M4 20h17" />
        <path d="m7 15 4-4 3 2 5-6" />
      </>
    ),
    money: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M7 8h10M7 12h5M7 16h2M16 14v4M14 16h4" />
      </>
    ),
    branches: (
      <>
        <path d="M3 20V8l9-5 9 5v12M3 8l9 5 9-5M12 13v7" />
        <path d="M7 10.5v3M17 10.5v3M9 20v-4h6v4" />
      </>
    ),
    whatsapp: (
      <>
        <path d="M20 11.5a8.5 8.5 0 0 1-12.7 7.4L3 20l1.1-4A8.5 8.5 0 1 1 20 11.5Z" />
        <path d="M8 8.5c.5 2.5 2 4 4.5 5" />
      </>
    ),
    platform: (
      <>
        <path d="M12 3 20 7v5c0 5-3.4 8-8 9-4.6-1-8-4-8-9V7z" />
        <path d="M9 12h6M12 9v6" />
      </>
    ),
  };
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}
