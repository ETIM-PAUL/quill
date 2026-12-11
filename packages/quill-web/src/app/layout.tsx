import type { Metadata } from "next";
import { Libre_Caslon_Text, Public_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { Header } from "../components/Header";
import { deployment, EXPLORER } from "../lib/config";
import "./globals.css";
import { Providers } from "./providers";

const caslon = Libre_Caslon_Text({ subsets: ["latin"], weight: ["400", "700"], style: ["normal", "italic"], variable: "--font-caslon" });
const publicSans = Public_Sans({ subsets: ["latin"], variable: "--font-public" });

export const metadata: Metadata = {
  title: "Quill",
  description: "Encrypted, verifiable invoices that people and AI agents settle in tUSD8 on QDay Aevum testnet.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${caslon.variable} ${publicSans.variable}`}>
      <body>
        <Providers>
          <Header />
          <main id="main">{children}</main>
          <footer className="site-footer">
            <p>
              QDay Aevum testnet. Test tokens have no value.{" "}
              <a href={`${EXPLORER}/address/${deployment.InvoiceRegistry}`} target="_blank" rel="noreferrer">
                Invoice contract
              </a>
            </p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
