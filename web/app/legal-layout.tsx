import type { ReactNode } from "react";

export const legalLastUpdated = new Date().toLocaleDateString("en-IN", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

export function businessDetails() {
  return {
    address: process.env.NEXT_PUBLIC_BUSINESS_ADDRESS?.trim() || "[Business registered address not configured — set NEXT_PUBLIC_BUSINESS_ADDRESS]",
    gstin: process.env.NEXT_PUBLIC_GSTIN?.trim() || "[GSTIN not configured — set NEXT_PUBLIC_GSTIN]",
  };
}

export function LegalFooter() {
  return (
    <footer className="contact-footer legal-footer">
      <span>Velrona One</span>
      <nav aria-label="Legal and support links">
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <a href="/refund-policy">Refunds</a>
        <a href="/contact">Contact</a>
      </nav>
      <span>© {new Date().getFullYear()} Velrona Technologies Private Limited</span>
    </footer>
  );
}

export function LegalPage({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow: string;
  children: ReactNode;
}) {
  return (
    <main className="contact-page legal-page">
      <header className="contact-header">
        <a className="contact-brand" href="/" aria-label="Velrona One home">
          <img src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </a>
        <a className="contact-home-link" href="/">Back to Velrona One <span aria-hidden="true">→</span></a>
      </header>
      <article className="legal-content">
        <p className="contact-eyebrow"><span /> {eyebrow}</p>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated: {legalLastUpdated}</p>
        <div className="legal-copy">{children}</div>
      </article>
      <LegalFooter />
    </main>
  );
}
