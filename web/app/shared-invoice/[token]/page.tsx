"use client";

import { useEffect, useState } from "react";

type SharedInvoice = {
  number: string;
  currency: string;
  status: string;
  issued_at: string;
  due_at: string;
  total_minor: string;
  paid_minor: string;
  taxable_minor: string;
  cgst_minor: string;
  sgst_minor: string;
  igst_minor: string;
  round_off_minor: number;
  total_words: string | null;
  supply_type: string;
  place_of_supply_state: string | null;
  organization_name: string;
  organization_trade_name: string | null;
  organization_branch_name: string | null;
  organization_gstin: string | null;
  organization_email: string | null;
  organization_phone: string | null;
  organization_address_line1: string | null;
  organization_address_line2: string | null;
  organization_city: string | null;
  organization_state: string | null;
  organization_postal_code: string | null;
  customer_name: string;
  customer_gstin: string | null;
  customer_email: string | null;
  customer_address_line1: string | null;
  customer_address_line2: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_postal_code: string | null;
  lines: { description: string; quantity: number; unit_price_minor: string; hsn_code: string | null; gst_rate_bps: number; taxable_minor: string; cgst_minor: string; sgst_minor: string; igst_minor: string; line_total_minor: string }[];
};

const money = (minor: string | number, currency: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(minor) / 100);
const date = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function SharedInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const [token, setToken] = useState("");
  const [invoice, setInvoice] = useState<SharedInvoice | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void params.then((value) => setToken(value.token)); }, [params]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    fetch(`/api/public/invoices/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "This invoice link has expired.");
        if (active) setInvoice(data);
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load this invoice."); });
    return () => { active = false; };
  }, [token]);
  if (error) return <main className="shared-invoice-page"><section className="panel"><h1>Invoice link unavailable</h1><p>{error}</p></section></main>;
  if (!invoice) return <main className="shared-invoice-page"><section className="panel"><p>Loading invoice…</p></section></main>;
  const address = [invoice.organization_address_line1, invoice.organization_address_line2, invoice.organization_city, invoice.organization_state, invoice.organization_postal_code].filter(Boolean).join(", ");
  const billTo = [invoice.customer_address_line1, invoice.customer_address_line2, invoice.customer_city, invoice.customer_state, invoice.customer_postal_code].filter(Boolean).join(", ");
  return <main className="shared-invoice-page">
    <div className="shared-invoice-actions"><span>Secure invoice · Link expires in 30 days</span><button className="primary" onClick={() => window.print()}>Print / save as PDF</button></div>
    <article className="invoice-paper">
      <header className="invoice-paper-header"><div className="invoice-supplier"><span className="invoice-document-kicker">FROM</span><h1>{invoice.organization_trade_name || invoice.organization_name}</h1>{invoice.organization_branch_name && <p>{invoice.organization_branch_name}</p>}{address && <p>{address}</p>}{invoice.organization_gstin && <p>GSTIN: {invoice.organization_gstin}</p>}{invoice.organization_email && <p>{invoice.organization_email}</p>}{invoice.organization_phone && <p>{invoice.organization_phone}</p>}</div><div className="invoice-paper-title"><span className="invoice-document-kicker">TAX INVOICE</span><h2>{invoice.number}</h2><span className={`badge ${invoice.status}`}>{invoice.status}</span></div></header>
      <div className="invoice-meta-grid"><div><span>Invoice date</span><strong>{date(invoice.issued_at)}</strong></div><div><span>Due date</span><strong>{date(invoice.due_at)}</strong></div><div><span>Place of supply</span><strong>{invoice.place_of_supply_state || "—"}</strong></div><div><span>GST method</span><strong>{invoice.supply_type === "inter_state" ? "IGST · inter-state" : "CGST + SGST · intra-state"}</strong></div></div>
      <section className="invoice-bill-to"><span className="invoice-document-kicker">BILL TO</span><strong>{invoice.customer_name}</strong>{invoice.customer_gstin && <span>GSTIN: {invoice.customer_gstin}</span>}{invoice.customer_email && <span>{invoice.customer_email}</span>}{billTo && <span>{billTo}</span>}</section>
      <div className="invoice-items-wrap"><table className="invoice-items-table"><thead><tr><th>#</th><th>Description</th><th>HSN</th><th>GST</th><th>Qty</th><th>Rate</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Total</th></tr></thead><tbody>{invoice.lines.map((line, index) => <tr key={index}><td>{index + 1}</td><td>{line.description}</td><td>{line.hsn_code || "—"}</td><td>{(line.gst_rate_bps / 100).toFixed(2)}%</td><td>{line.quantity}</td><td>{money(line.unit_price_minor, invoice.currency)}</td><td>{money(line.taxable_minor, invoice.currency)}</td><td>{money(line.cgst_minor, invoice.currency)}</td><td>{money(line.sgst_minor, invoice.currency)}</td><td>{money(line.igst_minor, invoice.currency)}</td><td>{money(line.line_total_minor, invoice.currency)}</td></tr>)}</tbody></table></div>
      <div className="invoice-summary-grid"><section><h3>GST summary</h3><div className="invoice-summary-row"><span>Taxable value</span><strong>{money(invoice.taxable_minor, invoice.currency)}</strong></div><div className="invoice-summary-row"><span>CGST</span><strong>{money(invoice.cgst_minor, invoice.currency)}</strong></div><div className="invoice-summary-row"><span>SGST</span><strong>{money(invoice.sgst_minor, invoice.currency)}</strong></div><div className="invoice-summary-row"><span>IGST</span><strong>{money(invoice.igst_minor, invoice.currency)}</strong></div><div className="invoice-summary-row"><span>Round-off</span><strong>{money(invoice.round_off_minor || 0, invoice.currency)}</strong></div><div className="invoice-summary-row invoice-summary-total"><span>Invoice total</span><strong>{money(invoice.total_minor, invoice.currency)}</strong></div></section><section><h3>Amount in words</h3><p>{invoice.total_words || "—"}</p><div className="invoice-summary-row"><span>Paid</span><strong>{money(invoice.paid_minor, invoice.currency)}</strong></div><div className="invoice-summary-row invoice-summary-total"><span>Balance due</span><strong>{money(Number(invoice.total_minor) - Number(invoice.paid_minor), invoice.currency)}</strong></div></section></div>
      <footer className="invoice-paper-footer">Generated by Velrona One · Billing ERP</footer>
    </article>
  </main>;
}
