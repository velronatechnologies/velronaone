"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Button, Card, PageHeader } from "../ui";

type BillingData = { subscription: any; payments: any[]; organization: any; business?: { name: string; gstin: string | null; address: string | null }; hasRazorpaySubscription: boolean; paymentsConfigured: boolean };
async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = localStorage.getItem("velrona_token") || "";
  const response = await fetch(`/api${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || `Request failed (${response.status})`);
  return data as T;
}
const money = (paise: number | string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(paise) / 100);
const date = (value?: string) => value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value)) : "—";

export default function BillingPage() {
  const [data, setData] = useState<BillingData | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<any>(null);
  useEffect(() => { request<BillingData>("/billing").then(setData).catch(error => setMessage(error.message)); }, []);
  async function action(path: string, body?: unknown) {
    setBusy(true); setMessage("");
    try { const response = await request<any>(path, "POST", body); setMessage(response.message || "Billing settings updated."); setData(await request<BillingData>("/billing")); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not update billing."); }
    finally { setBusy(false); }
  }
  const sub = data?.subscription;
  return <main className="subscription-page"><div className="subscription-container"><Link className="subscription-back" href="/">← Velrona One workspace</Link><PageHeader title="Plan & billing" subtitle="Manage your workspace plan, trial, renewal, and payment receipts." action={<Link className="primary subscription-link-button" href={`/checkout?plan=${sub?.plan || "starter"}&cycle=${sub?.billing_cycle || "annual"}`}>Change plan</Link>} />{message && <p className="subscription-feedback" role="status">{message}</p>}{!data ? <Card><p>{message || "Loading billing details…"}</p></Card> : <><Card className="subscription-current-card"><div><p className="subscription-eyebrow">CURRENT WORKSPACE PLAN</p><h2>{sub?.plan === "multi_branch" ? "Multi-Branch" : sub?.plan ? sub.plan[0].toUpperCase() + sub.plan.slice(1) : "Starter"}</h2><p>Status: <Badge tone={sub?.status === "active" ? "success" : sub?.status === "past_due" ? "warning" : "neutral"}>{sub?.status || "trialing"}</Badge></p>{sub?.founding && <p>Founding workspace · Growth at ₹499/month</p>}<p>Trial ends {date(sub?.trial_ends_at)} · Period ends {date(sub?.period_end)}</p>{sub?.cancel_at_period_end && <p>Auto-renew is cancelled; access continues through the current period.</p>}</div><div className="subscription-billing-actions"><Button variant="secondary" disabled={busy} onClick={() => { if (data?.payments[0]) { setSelectedReceipt(data.payments[0]); setTimeout(() => window.print(), 120); } }}>Print latest receipt</Button>{data.hasRazorpaySubscription && !sub.cancel_at_period_end && <Button variant="danger-ghost" disabled={busy} onClick={() => action("/billing/cancel")}>Cancel auto-renew</Button>}</div></Card>{!data.paymentsConfigured && <Card><strong>Payments not configured</strong><p>Razorpay credentials are not available in the API environment. Your workspace remains available; checkout is disabled until configured.</p></Card>}<Card><h2>Owner controls</h2><p>Use these controls for pilot support. Changes are written to the workspace audit log.</p><div className="subscription-billing-actions"><Button disabled={busy} onClick={() => action("/billing/founding", { enabled: true })}>Enable founding plan</Button><Button variant="secondary" disabled={busy} onClick={() => action("/billing/trial-extension", { days: 14 })}>Extend trial 14 days</Button><Button variant="danger-ghost" disabled={busy} onClick={() => action("/billing/founding", { enabled: false })}>Remove founding plan</Button></div></Card><Card className="subscription-payments"><h2>Payment history</h2>{data.payments.length ? <div className="subscription-table-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Plan</th><th>Status</th><th>Taxable</th><th>GST</th><th>Total</th><th>Action</th></tr></thead><tbody>{data.payments.map(payment => <tr key={payment.id}><td>{payment.receipt_number}</td><td>{date(payment.paid_at || payment.created_at)}</td><td>{payment.plan} · {payment.billing_cycle}</td><td><Badge tone={payment.status === "captured" ? "success" : payment.status === "failed" ? "danger" : "neutral"}>{payment.status}</Badge></td><td>{money(payment.taxable_paise)}</td><td>{money(Number(payment.cgst_paise) + Number(payment.sgst_paise) + Number(payment.igst_paise))}</td><td>{money(payment.total_paise)}</td><td><Button size="small" variant="secondary" onClick={() => { setSelectedReceipt(payment); setTimeout(() => window.print(), 120); }}>Print / PDF</Button></td></tr>)}</tbody></table></div> : <p>No subscription payments recorded yet.</p>}</Card></>}
      {selectedReceipt && data && <section className="billing-receipt-print" aria-label="Subscription payment tax receipt"><p className="subscription-eyebrow">TAX RECEIPT</p><h1>{data.business?.name || "Velrona Technologies Private Limited"}</h1><p>{data.business?.address || "Registered address: configure BUSINESS_ADDRESS in the API environment."}</p><p>GSTIN: {data.business?.gstin || "Configure BUSINESS_GSTIN in the API environment."}</p><hr/><p>Receipt: <strong>{selectedReceipt.receipt_number}</strong></p><p>Workspace: {data.organization?.trade_name || data.organization?.name}</p><p>Plan: {selectedReceipt.plan} · {selectedReceipt.billing_cycle}</p><p>Date: {date(selectedReceipt.paid_at || selectedReceipt.created_at)}</p><p>Taxable value: {money(selectedReceipt.taxable_paise)}</p><p>CGST: {money(selectedReceipt.cgst_paise)} · SGST: {money(selectedReceipt.sgst_paise)} · IGST: {money(selectedReceipt.igst_paise)}</p><h2>Total: {money(selectedReceipt.total_paise)}</h2></section>}
    </div></main>;
}
