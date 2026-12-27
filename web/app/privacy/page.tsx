import type { Metadata } from "next";
import { LegalPage } from "../legal-layout";

export const metadata: Metadata = {
  title: "Privacy Policy | Velrona One",
  description: "How Velrona One collects and protects personal and business information.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" eyebrow="LEGAL · PRIVACY">
      <p>This policy describes how Velrona Technologies Private Limited (“Velrona”, “we”, “us”) handles information when you use Velrona One at <a href="https://velronaone.velrona.com">velronaone.velrona.com</a>. We aim to follow the principles of India’s Digital Personal Data Protection Act, 2023 and applicable rules.</p>

      <h2>1. Information we collect</h2>
      <ul>
        <li><strong>Account information:</strong> name, email, phone number, password credentials, invitation details, and account security events.</li>
        <li><strong>Workspace and business information:</strong> company profile, branch details, products, customers, suppliers, invoices, purchases, stock, collections, expenses, and other records that workspace users enter or import.</li>
        <li><strong>Service and device information:</strong> request logs, browser and device details, approximate timestamps, and technical diagnostics used to provide and secure the service.</li>
        <li><strong>Subscription and payment information:</strong> plan, payment status, transaction reference, and billing records. Razorpay processes card payments. Full card numbers and card security codes are not stored by Velrona.</li>
        <li><strong>Support communications:</strong> information you provide when contacting support or requesting a demo.</li>
      </ul>

      <h2>2. How we use information</h2>
      <p>We use information to create and manage accounts and workspaces; provide invoicing, inventory, reporting, and other requested features; process subscriptions and refunds; respond to support requests; protect accounts and prevent misuse; maintain and improve reliability; and meet legal obligations. We do not sell personal or business data.</p>

      <h2>3. Workspace business data</h2>
      <p>The workspace owner and their authorized users control the business records they enter. They are responsible for deciding what personal information to store, ensuring they have a lawful basis to use it, and managing access for their team. We process this data to provide Velrona One, keep it available to authorized workspace users, support exports, and maintain security.</p>

      <h2>4. Service providers and disclosures</h2>
      <p>We use service providers for hosting and infrastructure, email delivery, and payment processing through Razorpay. They may process information on our behalf to provide those services and are expected to protect it. We may disclose limited information where required by law, to respond to valid legal requests, or to protect users, the service, and our rights. We do not share data for third-party advertising.</p>

      <h2>5. Security</h2>
      <p>We use reasonable technical and organizational safeguards, including access controls, role-based workspace permissions, secure credential handling, and encrypted transport, to help protect information. No online service can guarantee absolute security. Workspace owners should use strong passwords, invite only trusted users, and promptly deactivate access that is no longer needed.</p>

      <h2>6. Cookies and browser storage</h2>
      <p>Velrona One uses browser storage and essential session mechanisms to keep users signed in, remember workspace choices, and support security. The app may store preferences locally on your device. We do not use these mechanisms to sell or target advertising. Your browser settings can clear or restrict local storage, though some sign-in and workspace functions may then require setup again.</p>

      <h2>7. Retention and deletion</h2>
      <p>We retain account and workspace information while it is needed to provide the service, maintain records, resolve disputes, protect the service, or comply with law. You may ask us to delete an account or workspace by contacting support. We will handle the request after verifying authority and will explain if certain information must be retained for legal, tax, security, or payment-record purposes. Deleting a workspace is separate from subscription expiry; expiry alone does not automatically delete business data.</p>

      <h2>8. Your choices and rights</h2>
      <p>Subject to applicable law, you may request access to or correction of your account information, ask about processing, withdraw consent where consent is the basis for processing, or request erasure when retention is no longer required. Workspace users should first contact their workspace owner for business records managed inside a workspace. You may also contact us directly about a privacy request or grievance at <a href="mailto:support@velrona.com">support@velrona.com</a>.</p>

      <h2>9. Children and international processing</h2>
      <p>Velrona One is intended for business users and is not designed for children. Our service providers may process information in locations where they operate, subject to appropriate safeguards and applicable law.</p>

      <h2>10. Changes and privacy contact</h2>
      <p>We may update this policy as our service or legal requirements change. Material changes will be communicated through the service or by email where practical. For privacy questions or requests, contact <a href="mailto:support@velrona.com">support@velrona.com</a> or see <a href="/contact">Contact Us</a>.</p>
    </LegalPage>
  );
}
