"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { recloseMonth, setClientPricing } from "@/cores/billing";
import { getClient } from "@/cores/clients";
import { connection, linkClient, setClientSource, sources, syncNow } from "@/cores/infra";
import { reconcileNow } from "@/cores/models";
import type { AdminScope } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../_auth/access";
import { capitalize, decimalInput, monthYear } from "../../_billing/format";
import { describeError } from "../../_errors";
import { linksFrom } from "./_spend";

export type SpendIntent = "reclose" | "pricing" | "source" | "refresh";

export type SpendState = {
  notice?: { tone: "success" | "danger"; text: string };
  /** After a refused price: what was typed and the fields to fix. */
  pricing?: { fee: string; margin: string; errors: { monthlyFee?: string; marginPct?: string } };
  /** After a refused source: what was chosen and the fields to fix. */
  source?: {
    kind: "none" | "railway" | "manual";
    manualAmount: string;
    manualCurrency: "EUR" | "USD";
    links: string[];
    errors: { manualAmount?: string; links?: string; confirm?: string };
  };
};

const success = (text: string): SpendState => ({ notice: { tone: "success", text } });
const danger = (text: string): SpendState => ({ notice: { tone: "danger", text } });

const KINDS = ["none", "railway", "manual"] as const;

async function saveSource(scope: AdminScope, clientId: string, m: Messages, formData: FormData): Promise<SpendState> {
  // Never guessed: a missing kind read as "none" would delete the links.
  const kind = KINDS.find((known) => known === formData.get("kind"));
  if (kind === undefined) return danger(m.errors.invalidInput);
  const typed = {
    kind,
    manualAmount: String(formData.get("manualAmount") ?? ""),
    manualCurrency: formData.get("manualCurrency") === "USD" ? ("USD" as const) : ("EUR" as const),
    links: formData.getAll("links").map(String),
  } as const;
  const refused = (errors: NonNullable<SpendState["source"]>["errors"], text?: string): SpendState => ({
    ...(text === undefined ? {} : danger(text)),
    source: { ...typed, errors },
  });
  const current = (await sources(scope)).find((source) => source.clientId === clientId);
  const linked = (current?.links.length ?? 0) > 0;
  if (kind !== "railway" && linked && formData.get("confirmUnlink") !== "yes") return refused({ confirm: m.errors.codes.confirm_delete });
  // Boxes ticked on a client with no links, with another source chosen: saving would drop them without a word.
  if (kind === "none" && !linked && typed.links.length > 0) return refused({ links: m.errors.fields.links.kind_not_railway });

  try {
    if (kind === "manual") {
      await setClientSource(scope, { clientId, kind, manualAmount: decimalInput(typed.manualAmount), manualCurrency: typed.manualCurrency });
    } else if (kind === "none") {
      // There is no command to remove a source: Railway with nothing linked is what `billing` reads as none.
      if (current !== undefined) {
        await setClientSource(scope, { clientId, kind: "railway" });
        await linkClient(scope, { clientId, links: [] });
      }
    } else {
      const { connected } = await connection(scope);
      const links = linksFrom(typed.links);
      // Nothing ticked would drop the manual amount or the links and leave no source: that is "none", with its confirmation.
      if (connected && links.length === 0) return refused({ links: m.errors.fields.links.none_ticked });
      await setClientSource(scope, { clientId, kind });
      // Without a connection the boxes are not on the screen: an empty list would delete the links.
      if (connected) {
        try {
          await linkClient(scope, { clientId, links });
        } catch (error) {
          // The links were refused: the client keeps the manual amount it had.
          if (current?.kind === "manual" && current.manualAmount !== null && current.manualCurrency !== null) {
            await setClientSource(scope, { clientId, kind: "manual", manualAmount: current.manualAmount, manualCurrency: current.manualCurrency });
          }
          throw error;
        }
      }
    }
  } catch (error) {
    const described = describeError(m, error, ["manualAmount", "links"]);
    if (described === null) throw error;
    return refused({ manualAmount: described.fields.manualAmount, links: described.fields.links }, described.form);
  }
  return success(m.spend.notices.sourceSaved);
}

/**
 * The commands of the client's Gasto tab. `clientId` is bound by the page and is only an id: the cores check it
 * against the admin scope, and everything after the check uses the id the client is stored with.
 */
export async function spendAction(clientId: unknown, _previous: SpendState, formData: FormData): Promise<SpendState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  const m = dictionary(locale);
  const intent = formData.get("intent");
  const client = await getClient(scope, String(clientId));
  if (client === null) return danger(m.errors.notFound);
  // The stored form of the id: compared as text with the sources, an upper-case one would match nothing.
  const { id } = client;

  let state: SpendState;
  try {
    switch (intent) {
      // Also the first close of a month the job could not close: the core gives it revision 1.
      case "reclose": {
        // The core rejects anything that is not the first day of an ended month.
        const month = `${String(formData.get("month") ?? "")}-01`;
        const result = await recloseMonth(scope, { clientId: id, month });
        const name = monthYear(locale, month);
        if (result.status !== "closed") {
          state = danger(fill(m.spend.notices.recloseNoRate, { month: name }));
        } else {
          const text = result.revision === 1 ? m.spend.notices.closed : m.spend.notices.reclosed;
          // The sentence starts with the month's name, which Spanish writes in lower case.
          state = success(capitalize(locale, fill(text, { month: name, revision: String(result.revision) })));
        }
        break;
      }
      case "pricing": {
        const fee = String(formData.get("monthlyFee") ?? "");
        const margin = String(formData.get("marginPct") ?? "");
        try {
          // An empty field is the instance default.
          await setClientPricing(scope, { clientId: id, monthlyFee: decimalInput(fee) || null, marginPct: decimalInput(margin) || null });
        } catch (error) {
          const described = describeError(m, error, ["monthlyFee", "marginPct"]);
          if (described === null) throw error;
          return {
            ...(described.form === undefined ? {} : danger(described.form)),
            pricing: { fee, margin, errors: { monthlyFee: described.fields.monthlyFee, marginPct: described.fields.marginPct } },
          };
        }
        state = success(m.spend.notices.priceSaved);
        break;
      }
      case "source": {
        state = await saveSource(scope, id, m, formData);
        // A refusal changed nothing: no need to read the page again.
        if (state.source !== undefined) return state;
        break;
      }
      case "refresh": {
        const { connected } = await connection(scope);
        if (connected) await syncNow(scope);
        const { queued } = await reconcileNow(scope, { clientId: id });
        state = success(connected || queued ? m.spend.notices.refreshQueued : m.spend.notices.refreshNothing);
        break;
      }
      default:
        return {};
    }
  } catch (error) {
    const described = describeError(m, error);
    if (described === null) throw error;
    return danger(described.form ?? m.errors.generic);
  }
  refresh();
  return state;
}
