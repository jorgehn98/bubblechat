"use server";

import { dictionaries } from "@/platform/i18n";

export async function save() {
  return dictionaries.es.title;
}
