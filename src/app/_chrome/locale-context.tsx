"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";

import { defaultLocale, type Locale } from "@/platform/i18n/locale";

const LocaleContext = createContext<Locale>(defaultLocale);

/** The request's locale for client components that render without server props (the error boundary). */
export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return use(LocaleContext);
}