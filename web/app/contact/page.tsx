import type { Metadata } from "next";
import { businessDetails, LegalFooter, legalLastUpdated } from "../legal-layout";

export const metadata: Metadata = {
  title: "Contact Us | Velrona One",
  description: "Contact Velrona One support by email, phone, or WhatsApp.",
};

export default function ContactPage() {
  const business = businessDetails();
  return (
    <main className="contact-page legal-page">
      <header className="contact-header">
        <a className="contact-brand" href="/" aria-label="Velrona One home">
          <img src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </a>
        <a className="contact-home-link" href="/">Back to Velrona One <span aria-hidden="true">→</span></a>
      </header>
      <section className="contact-content contact-details-content" aria-labelledby="contact-title">
        <p className="contact-eyebrow"><span /> CONTACT</p>
        <h1 id="contact-title">How can we help?</h1>
        <p className="contact-intro">Contact Velrona Technologies Private Limited for Velrona One support, billing, or privacy questions.</p>
        <p className="legal-updated">Last updated: {legalLastUpdated}</p>

        <div className="contact-options contact-options-three">
          <a className="contact-option" href="mailto:support@velrona.com">
            <span className="contact-option-icon" aria-hidden="true">@</span>
            <span className="contact-option-copy"><small>EMAIL</small><strong>support@velrona.com</strong><span>Send us an email</span></span>
            <span className="contact-option-arrow" aria-hidden="true">↗</span>
          </a>
          <a className="contact-option" href="tel:+914224802421">
            <span className="contact-option-icon" aria-hidden="true">☎</span>
            <span className="contact-option-copy"><small>PHONE</small><strong>+91 422-4802421</strong><span>Call our support team</span></span>
            <span className="contact-option-arrow" aria-hidden="true">↗</span>
          </a>
          <a className="contact-option" href="https://wa.me/917708850564" target="_blank" rel="noreferrer">
            <span className="contact-option-icon" aria-hidden="true">W</span>
            <span className="contact-option-copy"><small>WHATSAPP</small><strong>+91 7708850564</strong><span>Message our support team</span></span>
            <span className="contact-option-arrow" aria-hidden="true">↗</span>
          </a>
        </div>

        <section className="contact-business-details" aria-label="Business details">
          <h2>Business details</h2>
          <dl>
            <div><dt>Legal entity</dt><dd>Velrona Technologies Private Limited</dd></div>
            <div><dt>Product</dt><dd>Velrona One · <a href="https://velronaone.velrona.com">velronaone.velrona.com</a></dd></div>
            <div><dt>Support hours</dt><dd>Monday–Saturday, 10:00 am–7:00 pm IST</dd></div>
            <div><dt>Registered address</dt><dd>{business.address}</dd></div>
            <div><dt>GSTIN</dt><dd>{business.gstin}</dd></div>
          </dl>
          <p className="contact-response-note">We aim to respond during the support hours listed above.</p>
        </section>
      </section>
      <LegalFooter />
    </main>
  );
}
