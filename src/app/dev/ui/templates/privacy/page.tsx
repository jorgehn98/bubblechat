import { dictionary } from "@/platform/i18n";
import { PrivacyTemplate } from "@/ui/templates/privacy/PrivacyTemplate";
import type { ErasureView, PrivacyTemplateProps } from "@/ui/templates/privacy/PrivacyTemplate";

import { noop } from "../../_actions";
import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import type { PrivacyState } from "./_copy";
import { results, searched } from "./_sample";

const STATES: readonly PrivacyState[] = ["empty", "email", "phone", "truncated", "invalid", "report"];

/**
 * PrivacyTemplate as the /privacy screen shows it, with the product's own texts (admin only):
 * ?state=empty | email | phone | truncated (results cut) | invalid (field error) | report (erasure report).
 * The results states are selectable: tick candidates to get the export and the `Borrar…` dialog with its written
 * confirmation. Actions are the gallery's no-op.
 */
export default async function PrivacyGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/privacy`);
  const { lang } = ctx;
  const c = copy[lang];
  const state = pickState(ctx, STATES);
  const t = dictionary(lang).privacy;
  const role = "admin";

  const base = { kind: "email" as const, value: "" };
  const view: Pick<PrivacyTemplateProps, "values" | "errors" | "results" | "report"> = (() => {
    switch (state) {
      case "empty":
        return { values: base };
      case "email":
      case "truncated":
        return { values: { kind: "email", value: searched.email }, results: results(lang, state, t.results.reasons) };
      case "phone":
        return { values: { kind: "phone", value: searched.phone }, results: results(lang, "phone", t.results.reasons) };
      case "invalid":
        return {
          values: { kind: "email", value: searched.invalid },
          errors: { value: dictionary(lang).errors.fields.subjectEmail.invalid },
        };
      case "report": {
        const report: ErasureView = { erased: { leads: 2, conversations: 3 }, ...c.report };
        return { values: { kind: "email", value: searched.email }, report };
      }
    }
  })();

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current="privacy"
      states={{ label: c.statesLabel, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <PrivacyTemplate
        {...view}
        resultsKey={0}
        formKey={0}
        action={noop}
        exportAction="/privacy/export"
        confirmWord={t.actions.erase.word}
        locale={lang}
        texts={t}
      />
    </ShellB>
  );
}
