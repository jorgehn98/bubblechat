import type { AdminScope } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";
import { ActionFinding } from "@/ui/templates/home/ActionFinding";

import { uncappedFinding } from "./findings";

/** The uncapped-bots finding as a Server Component, so a screen can stream it inside `<Suspense>`. */
export async function UncappedFinding({
  scope,
  ...input
}: {
  scope: AdminScope;
  locale: Locale;
  m: Messages;
  activeClientIds: () => Promise<string[]>;
}) {
  const finding = await uncappedFinding(scope, input);
  return finding === null ? null : <ActionFinding {...finding} />;
}
