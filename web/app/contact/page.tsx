import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact | Velrona One",
  description: "Contact the Velrona One support team by email or phone.",
};

export default function ContactPage() {
  return (
    <main className="contact-page">
      <header className="contact-header">
        <a className="contact-brand" href="/" aria-label="Velrona One home">
          <img src="/velrona-one-logo.png" alt="Velrona One ERP & Enterprise Software" />
        </a>
        <a className="contact-home-link" href="/">Back to Velrona One <span aria-hidden="true">→</span></a>
      </header>

      <section className="contact-content" aria-labelledby="contact-title">
        <p className="contact-eyebrow"><span /> CONTACT</p>
        <h1 id="contact-title">How can we help?</h1>
        <p className="contact-intro">Get in touch with the Velrona One team by email or phone.</p>

        <div className="contact-options">
          <a className="contact-option" href="mailto:support@velrona.com">
            <span className="contact-option-icon" aria-hidden="true">@</span>
            <span className="contact-option-copy">
              <small>EMAIL</small>
              <strong>support@velrona.com</strong>
              <span>Send us an email</span>
            </span>
            <span className="contact-option-arrow" aria-hidden="true">↗</span>
          </a>
          <a className="contact-option" href="tel:+914224802421">
            <span className="contact-option-icon" aria-hidden="true">⌕</span>
            <span className="contact-option-copy">
              <small>PHONE</small>
              <strong>+914224802421</strong>
              <span>Call our team</span>
            </span>
            <span className="contact-option-arrow" aria-hidden="true">↗</span>
          </a>
        </div>
      </section>

      <footer className="contact-footer">
        <span>Velrona One</span>
        <span>© {new Date().getFullYear()} Velrona Technologies Private Limited</span>
      </footer>
    </main>
  );
}
