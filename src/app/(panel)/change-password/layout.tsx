import type { Metadata } from "next";
import type { ReactNode } from "react";

import { getLocale } from "@/app/_chrome/chrome";
import { dictionary } from "@/platform/i18n";

/**
 * Only the page's title (the same text as its h1). Here and not in the page: the page also serves a session that may only change its password, so it has no scope check for a
 * `generateMetadata` of its own to open with, and this one reads no data.
 */
export async function generateMetadata(): Promise<Metadata> {
  return { title: dictionary(await getLocale()).password.voluntary.title };
}

export default function ChangePasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
