import { ScrollMotion } from "@/components/scroll-motion";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Saira_Condensed } from "next/font/google";
import "./globals.css";
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";
import { FooterGate } from "@/components/footer-gate";
import { WalletProvider } from "@/components/wallet";
import { site, title, xHandle } from "@/lib/config";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });
const saira = Saira_Condensed({ subsets: ["latin"], weight: ["300", "400", "500"], variable: "--font-saira", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: title(), template: `%s · ${site.name}` },
  description: site.description,
  alternates: { canonical: "./" },
  openGraph: { title: title(), description: site.description, siteName: site.name, type: "website", url: "./" },
  twitter: { card: "summary_large_image", title: title(), description: site.description, ...(xHandle && { site: `@${xHandle}` }) },
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#f4f5f7", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${mono.variable} ${saira.variable}`}>
      <body className="min-h-dvh">
        <WalletProvider>
          <Nav xUrl={site.xUrl} githubUrl={site.githubUrl} />
          <main id="main">{children}</main>
          <ScrollMotion />
          <FooterGate>
            <Footer />
          </FooterGate>
        </WalletProvider>
      </body>
    </html>
  );
}
