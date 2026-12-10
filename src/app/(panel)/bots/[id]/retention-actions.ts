"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { retentionFor, retentionImpact as conversationsImpact, setRetention as setConversationRetention } from "@/cores/conversations";
import { getForm, retentionImpact as contactsImpact, setRetention as setContactRetention } from "@/cores/leads";
import { InvalidInputError } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import type { RetentionKind, RetentionResult } from "@/ui/templates/bot/RetentionCard";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../_auth/access";
import { describeError, errorText } from "../../_errors";

export type RetentionState = RetentionResult;

/** The months a request typed: only digits count, anything else is NaN, which the core refuses as `invalid`. */
const monthsOf = (raw: string): number => (/^\d{1,4}$/.test(raw) ? Number(raw) : Number.NaN);

/**
 * The retention card's one action: saves the months of conversations or of contacts (`kind`), or
 * drops a pending question (`intent=cancel`). Lowering a period that would delete something does not
 * save at first: it answers with the number of rows the next daily purge would delete with it, and saves
 * only when the same months come back confirmed. Raising or keeping a period, or lowering it with
 * nothing to delete, saves at once. `botId` is bound by the page
 * and is only an id: the cores answer an unknown or malformed one with NotFoundError.
 */
export async function retentionAction(botId: unknown, _previous: RetentionState, formData: FormData): Promise<RetentionState> {
  const { scope } = await requireAdmin();
  const requested = formData.get("kind");
  const kind: RetentionKind | null = requested === "conversations" || requested === "contacts" ? requested : null;
  if (kind === null) return {};
  if (formData.get("intent") === "cancel") return {};
  const locale = await getLocale();
  const m = dictionary(locale);
  const t = m.bots.settings.retention;
  const id = String(botId);
  const raw = String(formData.get("months") ?? "").trim();
  const months = monthsOf(raw);
  if (raw === "") return { kind, typed: raw, error: m.errors.codes.required };

  try {
    const current = kind === "conversations" ? await retentionFor(scope, id) : (await getForm(scope, id)).retentionMonths;
    if (months < current && formData.get("confirmed") !== String(months)) {
      const impact = await (kind === "conversations" ? conversationsImpact : contactsImpact)(scope, id, months);
      if (impact > 0) {
        return {
          kind,
          typed: raw,
          confirm: {
            months,
            text: fill(t.confirm, { period: plural(locale, t.months, months), impact: plural(locale, t.impact[kind], impact) }),
          },
        };
      }
    }
    await (kind === "conversations" ? setConversationRetention : setContactRetention)(scope, id, months);
  } catch (error) {
    // The core validates a bare number, so its refusal has no field name: it is about the months.
    if (error instanceof InvalidInputError) return { kind, typed: raw, error: errorText(m, Object.values(error.fields)[0] ?? "invalid", "months") };
    const described = describeError(m, error);
    // A store error is not the admin's to fix: the panel's error screen shows it, with no value in its text.
    if (described === null) throw error;
    return { kind, typed: raw, notice: { tone: "danger", text: described.form ?? m.errors.generic } };
  }
  // Re-renders the page with the stored period in this same response.
  refresh();
  return { kind, notice: { tone: "success", text: t.saved[kind] } };
}
