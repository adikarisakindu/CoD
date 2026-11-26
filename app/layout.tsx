import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "COD Master",
  description: "Evidence-led COD order and reconciliation platform"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
