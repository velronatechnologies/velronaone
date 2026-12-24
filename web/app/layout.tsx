import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Velrona One | Billing",
  description: "Velrona One ERP billing workspace",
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
