import { getLocale } from "@/app/_chrome/chrome";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../_auth/access";
import { PanelShell } from "../_shell/PanelShell";
import { privacyAction } from "./actions";
import { PrivacyScreen } from "./PrivacyScreen";

/** Search, export and erase a person's data. Admin only: a client user asking for it gets a 404. */
export default async function PrivacyPage() {
  const signed = await requireAdmin();
  const locale = await getLocale();
  const t = dictionary(locale).privacy;
  return (
    <PanelShell signed={signed} section="privacy" path="/privacy">
      <PrivacyScreen
        action={privacyAction}
        exportAction="/privacy/export"
        confirmWord={t.actions.erase.word}
        locale={locale}
        texts={t}
      />
    </PanelShell>
  );
}
