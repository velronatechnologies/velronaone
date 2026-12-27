"use client";

import Script from "next/script";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, PageHeader, Select } from "../ui";

declare global { interface Window { Razorpay?: new (options: Record<string, unknown>) => { open: () => void } } }
type Plan = "starter" | "growth" | "multi_branch";
type Cycle = "monthly" | "annual";
type Quote = { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number; trialEndsAt?: string | null; configured: boolean; taxStateConfigured: boolean; founding: boolean; usage?: { branches: number; users: number }; limits?: { branches: number | null; users: number | null; pos: boolean }; message?: string };
const api = async <T,>(path: string, method = "GET", body?: unknown): Promise<T> => {
  const token = typeof window !== "undefined" ? localStorage.getItem("velrona_token") || "" : "";
  const response = await fetch(`/api${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(value.message) ? value.message.join(", ") : value.message || `Request failed (${response.status})`);
  return value as T;
};
const money = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);

export default function CheckoutPage() {
  const [plan, setPlan] = useState<Plan>("starter");
  const [cycle, setCycle] = useState<Cycle>("annual");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [selectionReady, setSelectionReady] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const requestedPlan = params.get("plan");
    if (["starter", "growth", "multi_branch"].includes(requestedPlan || "")) setPlan(requestedPlan as Plan);
    setCycle(params.get("cycle") === "monthly" ? "monthly" : "annual");
    setSignedIn(Boolean(localStorage.getItem("velrona_token")));
    setSelectionReady(true);
  }, []);
  useEffect(() => { if (!selectionReady || !signedIn) return; api<Quote>("/billing/quote", "POST", { plan, cycle }).then(setQuote).catch(error => setMessage(error.message)); }, [selectionReady, signedIn, plan, cycle]);
  const loginHref = useMemo(() => `/?billingPlan=${plan}&cycle=${cycle}`, [plan, cycle]);
  async function startCheckout() {
    setBusy(true); setMessage("");
    try {
      if (!quote?.configured) { setMessage("Payments are not configured yet. Please contact your workspace owner."); return; }
      if (!quote.taxStateConfigured) { setMessage("Subscription tax location is not configured yet. Please contact Velrona support."); return; }
      if (!window.Razorpay) throw new Error("Secure checkout is still loading. Please try again.");
      const created = await api<{ configured: boolean; scheduled?: boolean; alreadyActive?: boolean; message?: string; keyId?: string; subscriptionId?: string; quote?: Quote }>("/billing/checkout", "POST", { plan, cycle });
      if (!created.configured) { setMessage(created.message || "Payments are not configured yet."); return; }
      if (created.scheduled) { setMessage(created.message || "Plan change scheduled for the next billing cycle."); return; }
      if (created.alreadyActive) { setMessage(created.message || "This plan is already active."); return; }
      if (!created.keyId || !created.subscriptionId) throw new Error("Razorpay did not return a checkout subscription.");
      const checkout = new window.Razorpay({ key: created.keyId, subscription_id: created.subscriptionId, name: "Velrona One", description: `${plan.replace("_", " ")} workspace subscription`, prefill: {}, theme: { color: "#246bdb" }, handler: async (response: Record<string, string>) => {
        const verification = { razorpay_payment_id: response.razorpay_payment_id, razorpay_subscription_id: response.razorpay_subscription_id, razorpay_signature: response.razorpay_signature };
        try {
          if (!verification.razorpay_payment_id || !verification.razorpay_subscription_id || !verification.razorpay_signature) throw new Error("Razorpay did not return all subscription verification fields.");
          await api("/billing/verify", "POST", verification);
          location.assign("/billing?paid=1");
        } catch (error) { setMessage(error instanceof Error ? error.message : "Payment verification failed."); }
      }, modal: { ondismiss: () => setBusy(false) } });
      checkout.open();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Checkout could not start."); }
    finally { setBusy(false); }
  }
  return <main className="subscription-page"><Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" /><div className="subscription-container"><Link className="subscription-back" href="/">← Velrona One</Link><PageHeader title="Choose your plan" subtitle="Your 14-day free trial does not need a card. Subscription checkout is secured by Razorpay." /><Card className="subscription-checkout-card"><div className="subscription-controls"><label>Plan<Select value={plan} onChange={event => setPlan(event.target.value as Plan)}><option value="starter">Starter · ₹499/month</option><option value="growth">Growth · ₹999/month</option><option value="multi_branch">Multi-Branch · ₹1,999/month</option></Select></label><label>Billing cycle<Select value={cycle} onChange={event => setCycle(event.target.value as Cycle)}><option value="annual" disabled={quote?.founding}>Annual billing</option><option value="monthly">Monthly billing (+20%)</option></Select></label></div>{quote && <div className="subscription-breakdown"><div><span>Taxable subscription</span><strong>{money(quote.taxablePaise)}</strong></div><div><span>CGST</span><strong>{money(quote.cgstPaise)}</strong></div><div><span>SGST</span><strong>{money(quote.sgstPaise)}</strong></div><div><span>IGST</span><strong>{money(quote.igstPaise)}</strong></div><div className="subscription-total"><span>Subscription total (GST included)</span><strong>{money(quote.totalPaise)}</strong></div>{quote.trialEndsAt && <p>Billing starts after your free trial ends on {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(quote.trialEndsAt))}. You are not charged today.</p>}{!quote.taxStateConfigured && <p>Tax location setup is incomplete. Checkout will stay disabled until it is configured.</p>}{quote.usage && quote.limits && ((quote.limits.branches !== null && quote.usage.branches > quote.limits.branches) || (quote.limits.users !== null && quote.usage.users > quote.limits.users)) && <p className="subscription-limit-warning">This workspace currently has {quote.usage.branches} branches and {quote.usage.users} users, above this plan limit. Existing data stays readable; creating more branches or users will be blocked until you are within the plan limit.</p>}{quote.founding && <Badge tone="success">Founding Growth pricing locked at ₹499/month</Badge>}</div>}{!signedIn ? <div className="subscription-message"><p>Sign in to a workspace as its owner to manage billing or start checkout.</p><Link className="primary subscription-link-button" href={loginHref}>Sign in to continue</Link></div> : <Button variant="primary" disabled={!quote?.configured || !quote?.taxStateConfigured || busy} onClick={startCheckout}>{busy ? "Opening secure checkout…" : quote?.configured ? "Continue to Razorpay" : "Payments not configured"}</Button>}{message && <p role="status" className="subscription-feedback">{message}</p>}<p className="subscription-legal">By continuing, you agree to our <Link href="/terms">Terms</Link>, <Link href="/privacy">Privacy Policy</Link>, and <Link href="/refund-policy">Refund Policy</Link>.</p></Card></div></main>;
}
