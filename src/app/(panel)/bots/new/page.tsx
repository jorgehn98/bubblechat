import { getLocale } from "@/app/_chrome/chrome";
import { listClients } from "@/cores/clients";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { createBotAction } from "../actions";
import { BotFormScreen } from "../BotFormScreen";
import { modelOptions } from "../_models";

export default async function NewBotPage() {
  const signed = await requireAdmin();
  const [clients, locale] = await Promise.all([listClients(signed.scope, { status: "active", limit: 100 }), getLocale()]);
  const b = dictionary(locale).bots;
  const models = modelOptions();
  return (
    <PanelShell signed={signed} section="bots" path="/bots/new">
      <BotFormScreen
        action={createBotAction}
        backHref="/bots"
        clients={clients.items.map((c) => ({ id: c.id, label: c.name }))}
        models={models}
        values={{ model: models[0]?.id }}
        texts={{ ...b.form, ...b.fields }}
      />
    </PanelShell>
  );
}
