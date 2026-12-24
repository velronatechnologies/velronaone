import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Velrona One | Billing ERP",
  description: "Velrona One billing and invoicing workspace",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
