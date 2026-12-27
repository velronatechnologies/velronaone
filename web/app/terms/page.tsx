import type { Metadata } from "next";
import { LegalPage } from "../legal-layout";

export const metadata: Metadata = {
  title: "Terms of Service | Velrona One",
  description: "Terms governing access to and use of Velrona One.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" eyebrow="LEGAL · TERMS">
      <p>These Terms of Service apply to Velrona One, the business operations software provided at <a href="https://velronaone.velrona.com">velronaone.velrona.com</a> by Velrona Technologies Private Limited (“Velrona”, “we”, “us”). By creating an account or using the service, you agree to these terms on behalf of yourself and, where applicable, the business you represent.</p>

      <h2>1. Accounts and workspaces</h2>
      <p>You must provide accurate account and business details, keep login credentials secure, and promptly remove access for people who no longer need it. You are responsible for activity performed by users you invite and for assigning workspace roles and branch access appropriately. You must have authority to accept these terms for your business.</p>

      <h2>2. Acceptable use</h2>
      <p>Use Velrona One lawfully and only for your business operations. Do not attempt to access another workspace, interfere with the service, upload unlawful or malicious material, misuse customer information, or use the service to violate tax, privacy, consumer-protection, or other applicable laws. You remain responsible for checking the accuracy of invoices, GST treatment, reports, and filings produced from your entries.</p>

      <h2>3. Plans, trial, subscription and renewal</h2>
      <p>Velrona One currently offers a 14-day free trial with no card required. The listed plans are Starter at ₹499/month, Growth at ₹999/month, and Multi-Branch at ₹1,999/month, billed annually plus applicable GST. Monthly billing is available at 20% above the listed rate. The features and usage limits for a plan are those presented at purchase or in your workspace at the time.</p>
      <p>After the trial, continued use requires an active paid plan. Subscription period, amount, taxes, payment method, and renewal date are shown in the applicable order or payment confirmation. If recurring billing is enabled for your subscription, Razorpay may process renewal payments using the payment authorization you gave it. Keep your billing details current. We may update plan pricing for a future renewal after giving reasonable notice; the new amount will apply from the next subscription period.</p>

      <h2>4. Cancellation and expiry</h2>
      <p>You may request cancellation at any time. Unless a refund is approved under our <a href="/refund-policy">Refund &amp; Cancellation Policy</a>, access continues until the end of the paid period. When a trial or paid period expires, the workspace may become read-only. We do not automatically delete business data solely because a subscription expires. You should export data you need before requesting workspace deletion.</p>

      <h2>5. Your business data</h2>
      <p>You retain ownership of the business, customer, supplier, product, invoice, and other content you submit to your workspace. You authorize us to host and process it only as needed to provide, secure, support, and improve the service as described in our <a href="/privacy">Privacy Policy</a>. You are responsible for having the rights and lawful basis needed to enter personal data into the workspace. Export tools are provided for supported data; you remain responsible for keeping your own copies and meeting your record-retention obligations.</p>

      <h2>6. Availability and maintenance</h2>
      <p>We aim to keep Velrona One available, but provide it on a best-effort basis. Service may be interrupted by maintenance, upgrades, network or hosting issues, security events, or circumstances outside our reasonable control. We will try to give notice of planned maintenance where practical. We do not promise uninterrupted or error-free operation.</p>

      <h2>7. Payments and third-party services</h2>
      <p>Subscription payments are processed through Razorpay when offered for your account. Razorpay’s terms and privacy practices also apply to payment processing. We do not store full card numbers or card security codes. Hosting, email delivery, and other service providers may process limited information to operate Velrona One, as described in the Privacy Policy.</p>

      <h2>8. Suspension and termination</h2>
      <p>We may restrict or suspend access where reasonably necessary to protect the service or users, respond to a security concern, comply with law, address non-payment, or stop a material breach of these terms. Where practical, we will notify the workspace owner and allow an opportunity to resolve the issue. You may stop using the service and request account or workspace deletion by contacting support, subject to legal retention requirements.</p>

      <h2>9. Disclaimers and limitation of liability</h2>
      <p>Velrona One is an operational software tool and does not replace professional accounting, tax, legal, or business advice. You are responsible for reviewing entries and obtaining advice for your circumstances. To the extent permitted by law, Velrona is not liable for indirect, incidental, special, punitive, or consequential loss, loss of profits, or loss of data arising from use of the service. To the extent permitted by law, our total liability relating to the service is limited to the subscription fees paid by you for the three months before the event giving rise to the claim. Nothing in these terms excludes liability that cannot legally be excluded.</p>

      <h2>10. Changes to these terms</h2>
      <p>We may update these terms to reflect changes in the service, law, or business practices. We will update the date on this page and provide notice in the service or by email for material changes. Continued use after the effective date of a change means the updated terms apply.</p>

      <h2>11. Governing law and contact</h2>
      <p>These terms are governed by the laws of India. Courts with jurisdiction in Tamil Nadu, India will have jurisdiction, subject to applicable law. Questions about these terms can be sent to <a href="mailto:support@velrona.com">support@velrona.com</a> or raised through our <a href="/contact">Contact Us</a> page.</p>
    </LegalPage>
  );
}
