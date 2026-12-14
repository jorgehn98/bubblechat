import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import type { WebhookFormState } from "@/ui/templates/tools/WebhookEditorTemplate";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";
import type { ToolTestState } from "@/ui/templates/tools/ToolTestPanel";

import { noop } from "../../_actions";
import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { T } from "../_sample-b";
import { pickState, stateHref } from "../_state";
import { keepState } from "../tools/_actions";
import { copy } from "./_copy";
import { badTestInput, limits, nestedSchema, newTool, preview, savedTool, testInput, webhookUrl } from "./_sample";

/** The editor is admin only: there is no client view. */
const ROLE = "admin";
const STATES = ["new", "saved", "test-ok", "test-error", "test-issues", "schema-error", "reentry", "errors"] as const;

/**
 * WebhookEditorTemplate (admin only): ?state=new (unsaved: no test, no delete) | saved (a configured secret) |
 * test-ok | test-error | test-issues (the input does not fit the schema) | schema-error (with its path) |
 * reentry (the host changed after a secret was saved) | errors (several field errors).
 */
export default async function WebhookGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/webhook`);
  const c = copy[ctx.lang];
  const m = dictionary(ctx.lang);
  const t = m.tools.editor;
  const state = pickState(ctx, STATES);
  const isNew = state === "new";
  const duration = state === "test-error" ? c.duration.failed : c.duration.ok;

  let initial = isNew ? newTool : savedTool;
  let initialState: WebhookFormState | undefined;
  let savedUrl: string | undefined;
  let initialTest: ToolTestState | undefined;

  if (state === "test-ok") initialTest = { result: { ok: true, status: 200, duration, timeSaved: plural(ctx.lang, t.test.timeSaved.minutes, 5), preview } };
  if (state === "test-error") initialTest = { result: { ok: false, code: "http_502", codeText: c.failedCode, duration } };
  if (state === "test-issues") {
    initialTest = {
      result: {
        ok: false,
        duration: c.duration.issues,
        issues: [
          { field: "reference", text: c.issues.reference },
          { field: "quantity", text: c.issues.quantity },
        ],
      },
    };
  }
  if (state === "schema-error") {
    initial = { ...savedTool, inputSchema: nestedSchema };
    initialState = {
      errors: { inputSchema: c.errors.schema },
      schemaPath: "/properties/address/type",
      notice: { tone: "danger", text: t.saveError },
    };
  }
  if (state === "reentry") {
    // The admin has typed a new host over a saved one: the secret is dropped on save, and the editor says so before.
    initial = { ...savedTool, url: "https://hooks.faro.example/stock" };
    savedUrl = webhookUrl;
  }
  if (state === "errors") {
    initial = {
      ...savedTool,
      name: "Check Stock",
      description: "",
      url: webhookUrl.replace("https:", "http:"),
      timeoutSeconds: "45",
      headers: [{ name: "Authorization", secret: true, pending: true }, { name: "X Source", secret: false, value: "bubblechat" }],
      context: [{ key: "Visitor", source: "conversation_id" }],
    };
    initialState = {
      errors: {
        name: c.errors.name,
        description: c.errors.description,
        url: c.errors.url,
        timeoutSeconds: c.errors.timeout,
        "headers.0.value": c.errors.reentry,
        "headers.1.name": c.errors.headerName,
        "context.0.key": c.errors.contextKey,
      },
      notice: { tone: "danger", text: t.saveError },
    };
  }

  return (
    <ShellB
      ctx={ctx}
      role={ROLE}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <WebhookEditorTemplate
        // A new state remounts the editor with its own initial values.
        key={state}
        title={isNew ? t.newTitle : initial.name}
        subtitle={fill(isNew ? t.newSubtitle : t.subtitle, { bot: sample.bot })}
        backHref={stateHref(ctx, "agent", `${T}/bot`)}
        backLabel={sample.bot}
        initial={initial}
        initialState={initialState}
        savedUrl={savedUrl}
        limits={limits}
        texts={t}
        action={keepState}
        saved={
          isNew
            ? undefined
            : { name: savedTool.name, exampleInput: state === "test-issues" ? badTestInput : testInput, testAction: keepState, deleteAction: noop, initialTest }
        }
      />
    </ShellB>
  );
}
