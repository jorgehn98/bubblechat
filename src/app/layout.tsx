import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { CSSProperties, ReactNode } from "react";

import { getBrand, getLocale } from "@/app/_chrome/chrome";
import { LocaleProvider } from "@/app/_chrome/locale-context";
import { getNonce } from "@/app/_security/nonce";
import { dictionary } from "@/platform/i18n";
import { themeFromCookies } from "@/ui/theme/theme";
import { ThemeController } from "@/ui/theme/ThemeController";
import { UnansweredNotice } from "@/ui/feedback/UnansweredNotice";

import "@/styles/fonts.css";
import "@/styles/tokens.css";
import "@/styles/base.css";

export async function generateMetadata(): Promise<Metadata> {
  // The tab shows the instance name (white label), read per request, never at build time.
  await connection();
  const { name } = await getBrand();
  return {
    // Each page gives its own title (its h1), which is also what the route announcer reads on navigation.
    title: { default: name, template: `%s · ${name}` },
    icons: {
      icon: [
        { url: "/brand/favicon-32.svg", type: "image/svg+xml", sizes: "32x32" },
        { url: "/brand/favicon-16.svg", type: "image/svg+xml", sizes: "16x16" },
      ],
    },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the nonce renders every page per request, so each response gets the nonce of its
  // own CSP (Next.js stamps it on its scripts). Pass it to any inline <script> or <style>.
  await getNonce();
  const [locale, store] = await Promise.all([getLocale(), cookies()]);
  // The server paints the theme the cookies remember; ThemeController keeps it in sync after.
  const theme = themeFromCookies((name) => store.get(name)?.value);
  const { unanswered } = dictionary(locale).errors;
  const secureCookies = URL.parse(process.env.BUBBLECHAT_PUBLIC_URL ?? "")?.protocol === "https:";
  return (
    // The word beside a required field's label (ui/controls/field.module.css) is text, so it comes from the dictionary.
    <html lang={locale} data-theme={theme.resolved} style={{ "--bc-word-required": `"${dictionary(locale).common.required}"` } as CSSProperties}>
      <body>
        <ThemeController preference={theme.preference} resolved={theme.resolved} secureCookies={secureCookies}>
          <LocaleProvider locale={locale}>{children}</LocaleProvider>
          <UnansweredNotice texts={unanswered} closeLabel={unanswered.close} />
        </ThemeController>
      </body>
    </html>
  );
}