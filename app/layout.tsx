import type { Metadata } from "next";
import { ORG_NAME } from "@/lib/format";
// Self-hosted (the geist package), so builds don't need to reach Google Fonts.
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Meeting Database", template: "%s · Meeting Database" },
  description: `${ORG_NAME} meeting database`,
  robots: { index: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full`}>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
