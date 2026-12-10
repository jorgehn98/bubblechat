import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import type { McpServerFormState, McpServerValues } from "@/ui/templates/tools/McpServerTemplate";
import { McpServerTemplate } from "@/ui/templates/tools/McpServerTemplate";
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
import { connection, host, limits, newServer, preview, savedServer, serverUrl, tools } from "./_sample";

/** The screen is admin only: there is no client view. */
const ROLE = "admin";
const STATES = ["new", "never", "listed", "changed", "removed", "failed", "down", "legacy", "reentry", "errors", "test-ok", "test-error", "cap"] as const;

/**
 * McpServerTemplate (admin only): ?state=new (unsaved: no connection, tools, test or delete) | never (saved, not
 * listed yet) | listed (2026-07-28; two active tools, one unsupported for size and one for a name clash) | changed
 * (a tool changed and was switched off: its before and after) | removed (tools the last refresh removed) | failed
 * (the last refresh failed: its code) | down (the circuit is open) | legacy (2025-06-18, through `initialize`) |
 * reentry (the host changed after a secret was saved) | errors (field errors) | test-ok | test-error |
 * cap (a page-level refusal after a redirect: the cap of active tools).
 */
export default async function McpServerGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/mcp-server`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const isNew = state === "new";
  const m = dictionary(ctx.lang);
  const t = { ...m.tools.mcp.editor.screen, headers: m.tools.editor.headers };

  let initial: McpServerValues = isNew ? newServer : savedServer;
  let initialState: McpServerFormState | undefined;
  let savedUrl: string | undefined;
  let initialTest: ToolTestState | undefined;
  if (state === "test-ok") initialTest = { result: { ok: true, duration: c.test.duration, preview } };
  if (state === "test-error") initialTest = { result: { ok: false, code: "http_502", codeText: c.test.failedCode, duration: c.test.failedDuration } };
  if (state === "reentry") {
    // The admin has typed a new host over a saved one: the secret is dropped on save, and the form says so before.
    initial = { ...savedServer, url: "https://mcp.faro.example/inventory" };
    savedUrl = serverUrl;
  }
  if (state === "errors") {
    initial = {
      prefix: "Alameda-1",
      url: serverUrl.replace("https:", "http:"),
      headers: [
        { name: "Authorization", secret: true, pending: true },
        { name: "X Source", secret: false, value: "bubblechat" },
      ],
      timeoutSeconds: "45",
      enabled: true,
    };
    initialState = {
      errors: {
        prefix: c.errors.prefix,
        url: c.errors.url,
        timeoutSeconds: c.errors.timeout,
        "headers.0.value": c.errors.reentry,
        "headers.1.name": c.errors.headerName,
      },
      notice: { tone: "danger", text: c.notices.formError },
    };
  }

  const kind = state === "failed" || state === "down" || state === "legacy" ? state : state === "never" ? "never" : "connected";

  return (
    <ShellB
      ctx={ctx}
      role={ROLE}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <McpServerTemplate
        // A new state remounts the form with its own initial values.
        key={state}
        title={isNew ? c.newTitle : host}
        subtitle={isNew ? fill(c.newSubtitle, { bot: sample.bot }) : c.subtitle}
        backHref={stateHref(ctx, "agent", `${T}/bot`)}
        backLabel={sample.bot}
        initial={initial}
        notice={state === "cap" ? { tone: "danger", text: c.notices.cap } : undefined}
        initialState={initialState}
        savedUrl={savedUrl}
        limits={limits}
        texts={t}
        action={keepState}
        saved={
          isNew
            ? undefined
            : {
                name: savedServer.prefix,
                connection: connection(ctx.lang, kind),
                tools: state === "never" ? [] : tools(ctx.lang, state === "changed" ? "changed" : "listed"),
                removed: state === "removed" ? ["alameda_old_stock", "alameda_ping"] : [],
                refreshAction: noop,
                optionsAction: noop,
                testAction: keepState,
                deleteAction: noop,
                initialTest,
              }
        }
      />
    </ShellB>
  );
}
