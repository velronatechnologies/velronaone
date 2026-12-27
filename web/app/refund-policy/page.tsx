import type { Metadata } from "next";
import { LegalPage } from "../legal-layout";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy | Velrona One",
  description: "Cancellation, subscription refund, and refund processing information for Velrona One.",
};

export default function RefundPolicyPage() {
  return (
    <LegalPage title="Refund & Cancellation Policy" eyebrow="LEGAL · SUBSCRIPTIONS">
      <p>This policy applies to Velrona One subscriptions provided by Velrona Technologies Private Limited. It covers cancellation of a paid plan and requests for refunds of subscription charges.</p>

      <h2>Free trial</h2>
      <p>Velrona One includes a 14-day free trial with no card required. Since the trial is free, there is no trial charge to refund. You may stop using the service during the trial.</p>

      <h2>Cancellation</h2>
      <p>You may request cancellation at any time by contacting <a href="mailto:support@velrona.com">support@velrona.com</a>. Cancellation stops the next renewal. Unless a refund is approved below, your paid access remains available until the end of the current billing period. Subscription expiry may place a workspace in read-only mode; business data is not automatically deleted because a subscription expires.</p>

      <h2>When a refund may be considered</h2>
      <ul>
        <li>A duplicate or clearly erroneous charge will be refunded in full after verification.</li>
        <li>If the service could not be activated due to a fault on our side, we will review the issue and refund the affected payment if activation cannot be completed.</li>
        <li>A refund request made within 7 days of the first payment for a subscription will be considered case by case. Approval is not automatic and depends on the circumstances and service usage.</li>
      </ul>
      <p>We do not provide partial refunds for an unused portion of a billing period except where required by law or where we approve an exception under the cases above.</p>

      <h2>How to request a refund</h2>
      <p>Email <a href="mailto:support@velrona.com">support@velrona.com</a> with the account email, workspace name, payment date, Razorpay payment or order reference if available, and a short explanation. Do not send full card numbers or card security codes. We may ask for reasonable information to verify the transaction and your authority to request the refund.</p>

      <h2>Processing time</h2>
      <p>We will review the request and notify you of the outcome. Approved refunds are sent to the original payment method through Razorpay within 7–10 business days. The time taken for the credit to appear may also depend on your bank or payment provider.</p>

      <h2>Contact</h2>
      <p>For cancellation or refund help, email <a href="mailto:support@velrona.com">support@velrona.com</a>, call <a href="tel:+914224802421">+91 422-4802421</a>, or use the contact details on our <a href="/contact">Contact Us</a> page.</p>
    </LegalPage>
  );
}
