import type { Metadata } from "next";
import type { ReactNode } from "react";

import { getNonce } from "@/app/_security/nonce";

import "@/styles/fonts.css";
import "@/styles/tokens.css";
import "@/styles/base.css";

export const metadata: Metadata = {
  title: "BubbleChat",
  icons: {
    icon: [
      { url: "/brand/favicon-32.svg", type: "image/svg+xml", sizes: "32x32" },
      { url: "/brand/favicon-16.svg", type: "image/svg+xml", sizes: "16x16" },
    ],
  },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the nonce renders every page per request, so each response gets the nonce of its
  // own CSP (Next.js stamps it on its scripts). Pass it to any inline <script> or <style>.
  await getNonce();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}