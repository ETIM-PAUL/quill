import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Header } from "../components/Header";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "Quill",
  description: "Encrypted, verifiable invoices that humans and AI agents settle in tUSD8 on QDay Aevum testnet.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <Header />
          <main>{children}</main>
          <footer>Testnet only. Test tokens have no value.</footer>
        </Providers>
      </body>
    </html>
  );
}
