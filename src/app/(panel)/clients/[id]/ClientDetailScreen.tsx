"use client";

import { startTransition, useEffect, useState } from "react";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import type { AlertsTabProps } from "@/ui/templates/client/AlertsTab";
import { ClientDetailTemplate, type ClientDetailTemplateProps } from "@/ui/templates/client/ClientDetailTemplate";
import type { IngestTabProps } from "@/ui/templates/client/IngestTab";
import type { SpendTabProps } from "@/ui/templates/client/SpendTab";
import type { FormAction } from "@/ui/templates/form-action";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import type { ClientIntent, ClientState } from "./actions";
import type { AlertKeyIntent, AlertKeyState } from "./alert-actions";
import type { IngestKeyIntent, IngestKeyState } from "./ingest-actions";
import type { SpendIntent, SpendState } from "./spend-actions";

type ClientDetailScreenProps = Omit<
  ClientDetailTemplateProps,
  "actions" | "newUser" | "notice" | "oneTimePassword" | "openrouter" | "spend" | "alerts" | "ingest"
> & {
  /** The Alerts tab as read; only while it is the section. The commands and the new key come from the action. */
  alerts?: Omit<AlertsTabProps, "actions" | "newKey">;
  alertAction: (formData: FormData) => Promise<AlertKeyState>;
  /** The API tab as read; only while it is the section. The commands and the new key come from the action. */
  ingest?: Omit<IngestTabProps, "actions" | "newKey">;
  ingestAction: (formData: FormData) => Promise<IngestKeyState>;
  /** The Gasto tab as read; only while it is the section. */
  spend?: Omit<SpendTabProps, "actions">;
  spendAction: (previous: SpendState, formData: FormData) => Promise<SpendState>;
  /** The account as read; the commands and the fields to fix come from the action's state. */
  openrouter: Omit<NonNullable<ClientDetailTemplateProps["openrouter"]>, "actions" | "errors" | "workspaceId">;
  /** The one-time password intro, by what produced it; each takes `{email}`. */
  intros: { created: string; reset: string };
  renameHref: string;
  action: (previous: ClientState, formData: FormData) => Promise<ClientState>;
};

/** A result of the Gasto tab's action and the command it answers. */
type SpendResult = SpendState & { intent?: FormDataEntryValue | null };

/** What the admin chose, over what was read, after a refused price or source. */
function withTyped(spend: Omit<SpendTabProps, "actions">, state: SpendState, clientName: string): Omit<SpendTabProps, "actions"> {
  const { pricing, source } = state;
  const ticked = new Set(source?.links);
  const link = (value: string, held: { own: boolean; clientName: string } | null) =>
    ticked.has(value) ? { own: true, clientName } : held && !held.own ? held : null;
  return {
    ...spend,
    pricing: pricing
      ? {
          ...spend.pricing,
          fee: { ...spend.pricing.fee, value: pricing.fee, error: pricing.errors.monthlyFee },
          margin: { ...spend.pricing.margin, value: pricing.margin, error: pricing.errors.marginPct },
        }
      : spend.pricing,
    source: source
      ? {
          ...spend.source,
          kind: source.kind,
          manual: { amount: source.manualAmount, currency: source.manualCurrency },
          errors: source.errors,
          railway: {
            ...spend.source.railway,
            projects: spend.source.railway.projects.map((project) => ({
              ...project,
              link: link(`project:${project.id}`, project.link),
              services: project.services.map((service) => ({ ...service, link: link(`service:${project.id}:${service.id}`, service.link) })),
            })),
          },
        }
      : spend.source,
  };
}

export function ClientDetailScreen({
  action,
  intros,
  renameHref,
  texts,
  openrouter,
  spend,
  spendAction,
  alerts,
  alertAction,
  ingest,
  ingestAction,
  ...template
}: ClientDetailScreenProps) {
  const [state, dispatch] = useFormAction(action, {});
  // Which action answered last. Its notice is the one shown: Archive and Restore sit in the header of every tab, so
  // their result shows in the Spend, Alerts and API tabs too, until that tab's own action answers.
  const [latest, setLatest] = useState<"client" | "spend" | "alerts" | "ingest">("client");
  // React resets a form when its action ends: a fresh mount of the OpenRouter forms after a command shows the typed
  // workspace id again, while the key field, which is never given a value, comes back empty.
  const [attempt] = useAttempts(state, (result) => result.openrouter !== undefined);
  // A refused price or source stays in its form while the other commands answer, without its errors: they are not
  // this result's, and the focus would go to them.
  const [spendState, spendDispatch] = useFormAction<SpendResult, FormData | null>(async (previous, formData) => {
    if (formData === null) return {};
    const intent = formData.get("intent");
    const { pricing, source } = previous;
    return {
      ...(intent !== "pricing" && pricing && { pricing: { ...pricing, errors: {} } }),
      ...(intent !== "source" && source && { source: { ...source, errors: {} } }),
      ...(await spendAction(previous, formData)),
      intent,
    };
  }, {});
  // What was refused is forgotten on leaving the tab: without its error, it would come back looking like what is stored.
  const leftSpend = template.section !== "spend" && (spendState.pricing ?? spendState.source) !== undefined;
  useEffect(() => {
    if (leftSpend) startTransition(() => spendDispatch(null));
  }, [leftSpend, spendDispatch]);
  // The alerts action is not given the previous result: it can hold the new key, which must not travel back.
  // null is no request: it empties the result, the key with it.
  const [alertState, alertDispatch] = useFormAction<AlertKeyState, FormData | null>(
    (_previous, formData) => (formData === null ? {} : alertAction(formData)),
    {},
  );
  const runAlerts =
    (intent: AlertKeyIntent): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      setLatest("alerts");
      alertDispatch(formData);
    };
  // The new key is shown once: leaving the Alerts tab drops it from the client's state, so coming back (another tab,
  // or the browser's back button, which keeps React's state across `?tab=`) never shows it again.
  const leftAlerts = template.section !== "alerts" && alertState.key !== undefined;
  useEffect(() => {
    if (leftAlerts) startTransition(() => alertDispatch(null));
  }, [leftAlerts, alertDispatch]);
  const [ingestState, ingestDispatch] = useFormAction<IngestKeyState, FormData | null>(
    (_previous, formData) => (formData === null ? {} : ingestAction(formData)),
    {},
  );
  const runIngest =
    (intent: IngestKeyIntent): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      setLatest("ingest");
      ingestDispatch(formData);
    };
  const leftIngest = template.section !== "ingest" && ingestState.key !== undefined;
  useEffect(() => {
    if (leftIngest) startTransition(() => ingestDispatch(null));
  }, [leftIngest, ingestDispatch]);
  // The Gasto price and source forms are uncontrolled: each result of its own mounts a form again with what it carries or
  // what is now stored. The results of the other commands leave alone what is typed in it.
  const [pricingAttempt] = useAttempts(spendState, (result) => result.intent === "pricing");
  const [sourceAttempt] = useAttempts(spendState, (result) => result.intent === "source");
  const runSpend =
    (intent: SpendIntent, month?: string): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      if (month !== undefined) formData.set("month", month);
      setLatest("spend");
      spendDispatch(formData);
    };
  // Each form of the template submits through the one action, tagged with its intent.
  const run =
    (intent: ClientIntent, userId?: string): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      if (userId !== undefined) formData.set("userId", userId);
      setLatest("client");
      dispatch(formData);
    };
  const oneTime = state.oneTime;

  return (
    <ResultFocus result={state}>
      <ResultFocus result={spendState}>
        <ResultFocus result={alertState}>
          <ResultFocus result={ingestState}>
            <ClientDetailTemplate
              {...template}
              texts={oneTime ? { ...texts, oneTime: { ...texts.oneTime, intro: intros[oneTime.kind] } } : texts}
              actions={{
                renameHref,
                archive: run("archive"),
                restore: run("restore"),
                resetPassword: (userId) => run("reset", userId),
                deactivate: (userId) => run("deactivate", userId),
                activate: (userId) => run("activate", userId),
                createUser: run("create"),
              }}
              openrouter={{
                ...openrouter,
                actions: {
                  retry: run("or-retry"),
                  create: run("or-retry"),
                  enable: run("or-enable"),
                  useWorkspace: run("or-workspace"),
                  pasteKey: run("or-key"),
                },
                errors: state.openrouter?.errors,
                workspaceId: state.openrouter?.workspaceId,
                formKey: attempt,
              }}
              spend={
                spend && {
                  ...withTyped(spend, spendState, template.client.name),
                  formKey: { pricing: pricingAttempt, source: sourceAttempt },
                  actions: {
                    reclose: (month) => runSpend("reclose", month),
                    savePricing: runSpend("pricing"),
                    saveSource: runSpend("source"),
                    refresh: runSpend("refresh"),
                  },
                }
              }
              alerts={
                alerts && {
                  ...alerts,
                  newKey: alertState.key,
                  actions: { create: runAlerts("create"), regenerate: runAlerts("regenerate"), revoke: runAlerts("revoke") },
                }
              }
              ingest={
                ingest && {
                  ...ingest,
                  newKey: ingestState.key,
                  actions: { create: runIngest("create"), regenerate: runIngest("regenerate"), revoke: runIngest("revoke") },
                }
              }
              notice={
                latest === "spend" && template.section === "spend"
                  ? spendState.notice
                  : latest === "alerts" && template.section === "alerts"
                    ? alertState.notice
                    : latest === "ingest" && template.section === "ingest"
                      ? ingestState.notice
                      : state.notice
              }
              oneTimePassword={oneTime && { email: oneTime.email, password: oneTime.password }}
              newUser={state.newUser}
            />
          </ResultFocus>
        </ResultFocus>
      </ResultFocus>
    </ResultFocus>
  );
}