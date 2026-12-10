"use client";

import type { Messages } from "@/platform/i18n";
import { defaultLocale } from "@/platform/i18n/locale";

import { save } from "./actions";

export const props: { texts?: Messages; locale: string; save: typeof save } = { locale: defaultLocale, save };
