import { getLocale } from "@/app/_chrome/chrome";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { createClientAction } from "../actions";
import { ClientFormScreen } from "../ClientFormScreen";

export default async function NewClientPage() {
  const signed = await requireAdmin("/clients/new");
  const f = dictionary(await getLocale()).clients.form;
  return (
    <PanelShell signed={signed} section="clients" path="/clients/new">
      <ClientFormScreen
        texts={{ ...f, after: [f.after.users, f.after.bots, f.after.archive] }}
        action={createClientAction}
        cancelHref="/clients"
      />
    </PanelShell>
  );
}