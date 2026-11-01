import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Navbar } from "@/components/navbar";
import { OnboardingModal } from "@/components/onboarding-modal";

export const metadata: Metadata = {
  title: "Wine Shop Retail Ledger System",
  description: "High-integrity retail ledger platform for inventory, counter cash, and cloud sync.",
  icons: {
    icon: "/icon.svg",
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-stone-950 text-stone-100 min-h-screen flex flex-col antialiased">
        <Providers>
          <Navbar />
          <OnboardingModal />
          <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
            {children}
          </main>
          <footer className="border-t border-stone-800 bg-stone-900/60 py-4 text-center text-xs text-stone-500">
            <span>Wine Shop Retail Ledger • Phase 1 (Shop Operations &amp; Ledger)</span>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
