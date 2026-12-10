import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { listClients } from "@/cores/clients";
import { MODELS_CATALOGUE_URL } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { createBotAction } from "../actions";
import { BotFormScreen } from "../BotFormScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.bots.form.title };
}

export default async function NewBotPage() {
  const signed = await requireAdmin();
  const [clients, locale] = await Promise.all([listClients(signed.scope, { status: "active", limit: 100 }), getLocale()]);
  const b = dictionary(locale).bots;
  return (
    <PanelShell signed={signed} section="bots" path="/bots/new">
      <BotFormScreen
        action={createBotAction}
        backHref="/bots"
        clients={clients.items.map((c) => ({ id: c.id, label: c.name }))}
        modelsUrl={MODELS_CATALOGUE_URL}
        texts={{ ...b.form, ...b.fields }}
      />
    </PanelShell>
  );
}
