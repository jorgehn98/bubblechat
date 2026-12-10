// Types of the MCP server screen. No server imports: the form that uses them is client code.
import type { FormAction } from "../form-action";
import type { HeadersTexts } from "../leads/LeadFormEditor";
import type { WebhookHeader, WebhookHeaderInput } from "../leads/lead-form";
import type { ToolTestAction, ToolTestState, ToolTestTexts } from "./ToolTestPanel";

type Notice = { tone: "success" | "danger"; text: string };

export type McpServerNotice = Notice;

/** The server as the form is built (and rebuilt after a save). A secret header carries its name only. */
export type McpServerValues<H = WebhookHeaderInput> = {
  prefix: string;
  url: string;
  headers: H[];
  /** As typed: the form shows what the admin wrote, even if it is not a number. */
  timeoutSeconds: string;
  enabled: boolean;
};

/** The same once its headers are safe: what reaches the browser. */
export type McpServerFormValues = McpServerValues<WebhookHeader>;

/** The result of a save: what the form is rebuilt from. */
export type McpServerFormState<H = WebhookHeader> = {
  /** By the form's field names (`prefix`, `url`, `timeoutSeconds`, `headers.0.value`, `enabled`). */
  errors?: Partial<Record<string, string>>;
  notice?: Notice;
  /** The whole form as it is rebuilt from after a save or a refusal. A result's headers have no field for a secret's value; the template makes safe any it is handed. */
  values?: McpServerValues<H>;
};

export type McpServerFormAction = (previous: McpServerFormState, formData: FormData) => Promise<McpServerFormState>;

/**
 * active: offered to the model. off: switched off. unsupported: cannot be switched on (`reason`).
 * changed: its description or schema changed since it was approved, so it was switched off until it is reviewed.
 */
export type McpToolState = "active" | "off" | "unsupported" | "changed";

export type McpToolContent = { description: string; inputSchema: string };

type McpToolBase = {
  /** The tool's name on the server: what the row's forms post as `remoteName`. */
  remoteName: string;
  /** What the model sees: `<prefix>_<name>`. */
  exposedName: string;
  /** The server's own title for it, as text: the model does not read it and the fingerprint does not cover it. */
  title?: string;
  description: string;
  /** The whole input schema as indented JSON: what the model reads, shown in full wherever the admin can switch the tool on. */
  inputSchema: string;
  /** What the admin sees of the tool right now: switching it on posts it back as `fingerprint`, so a tool that changed meanwhile is refused. */
  fingerprint: string;
  personalData: boolean;
  recordFields: string[];
  /** The names of the properties of its input schema: what the log may record the values of. */
  properties: string[];
  /** A sample input for the test, from its schema. */
  exampleInput: string;
};

/** A tool that can be off or on by the admin's choice. */
export type McpToolRow = McpToolBase &
  (
    | { state: "active" | "off" }
    // The core's code (`schema_too_large`, `name_conflict`…) and its wording.
    | { state: "unsupported"; reason: { code: string; text: string } }
    // What was approved and what the server offers now (the row's own `fingerprint` is the latter's).
    | { state: "changed"; change: { before: McpToolContent; after: McpToolContent } }
  );

/**
 * never: not listed yet. connected: the last refresh worked. failed: the last refresh failed (the cached list stays).
 * down: the circuit is open: the agent does not offer its tools for a while.
 */
export type McpConnectionStatus = "never" | "connected" | "failed" | "down";

/** What the last good refresh found. */
export type McpListed = {
  /** The negotiated protocol version, e.g. `2026-07-28` or `2025-06-18`. */
  protocol: string;
  /** Preformatted, e.g. "Inventario 2.4.1". */
  server: string;
  /** Preformatted date. */
  refreshedAt: string;
  /** Preformatted, e.g. "7 herramientas, 2 activas". */
  summary: string;
};

export type McpConnection =
  | { status: "never" }
  | { status: "connected"; listed: McpListed }
  // `listed` is what the cached list came from; absent when the very first refresh failed.
  | { status: "failed"; listed?: McpListed; error: { code: string; text: string; at: string } }
  // `downSince` is preformatted.
  | { status: "down"; listed?: McpListed; downSince: string };

export type McpServerTexts = {
  save: string;
  saving: string;
  closeLabel: string;
  server: {
    title: string;
    meta: string;
    url: string;
    urlHelp: string;
    prefix: string;
    prefixHelp: string;
    timeout: string;
    /** `{min}` and `{max}`. */
    timeoutHelp: string;
    enabled: string;
    /** `{max}`. */
    enabledHelp: string;
    reentry: string;
    /** Under the URL as soon as it differs from the saved one: the tool list is emptied on save. */
    urlChanged: string;
  };
  headers: HeadersTexts;
  connection: {
    title: string;
    connect: string;
    connecting: string;
    states: Record<McpConnectionStatus, string>;
    never: string;
    protocol: string;
    serverName: string;
    refreshed: string;
    tools: string;
    /** Under the error of a failed refresh. */
    failed: string;
    /** Why the agent does not offer the tools, and since when (`{since}`). */
    down: string;
  };
  table: {
    title: string;
    meta: string;
    caption: string;
    /** `{max}`. */
    limit: string;
    tool: string;
    description: string;
    status: string;
    actions: string;
    options: string;
    review: string;
    states: Record<McpToolState, string>;
    /** `{name}`. */
    remoteName: string;
    /** A saved server that was never listed. */
    empty: string;
    /** A server that is not saved yet. */
    emptyNew: string;
  };
  changed: {
    label: string;
    /** `{count}`, for one tool. */
    one: string;
    /** `{count}`. */
    other: string;
  };
  removed: string;
  /** `{count}`: how many more were removed than the names shown. */
  removedMore: string;
  options: {
    /** `{name}`. */
    title: string;
    enabled: string;
    /** `{max}`. */
    enabledHelp: string;
    /** The switch of an unsupported tool. */
    unsupported: string;
    /** The disclosure over the tool's input schema, and a line under it. */
    schema: string;
    schemaHelp: string;
    personalData: string;
    personalDataHelp: string;
    record: string;
    recordHelp: string;
    recordEmpty: string;
    save: string;
    saving: string;
  };
  review: {
    /** `{name}`. */
    title: string;
    intro: string;
    before: string;
    after: string;
    description: string;
    schema: string;
    approve: string;
    approving: string;
  };
  test: ToolTestTexts & { tool: string };
  remove: { title: string; help: string; trigger: string; dialogTitle: string; dialogDescription: string; confirm: string; cancel: string };
};

export type McpServerTemplateProps = {
  title: string;
  subtitle: string;
  backHref: string;
  backLabel: string;
  initial: McpServerValues;
  /** What a listing said, next to the connection's button: it went well, or why it did not. */
  connectionNotice?: McpServerNotice;
  /** What saving a tool said, over the table: it was saved, or why it was refused. */
  toolsNotice?: McpServerNotice;
  /** A page-level result: what a redirect after `optionsAction` or `refreshAction` says (a refusal, e.g. the cap of active tools), shown like the form's own. */
  notice?: McpServerNotice;
  /** The result the form opens with (a created server, or the errors of a refused save). Its secrets are made safe here. */
  initialState?: McpServerFormState<WebhookHeaderInput>;
  /**
   * The URL the saved server is stored with, for a saved server: the form warns as soon as the address differs from it
   * (the tool list is emptied on save, and the secrets go if the origin changes). Absent for a server that is not saved.
   */
  savedUrl?: string;
  /** The limits the texts quote, already formatted. */
  limits: { maxActive: string; timeoutMin: string; timeoutMax: string };
  texts: McpServerTexts;
  /** Saves the server (fields `prefix`, `url`, `timeoutSeconds`, `enabled`, `headers.<i>.{name,value,secret,keep}`). */
  action: McpServerFormAction;
  /** Only for a saved server. */
  saved?: {
    /** The prefix, for the delete dialog. */
    name: string;
    connection: McpConnection;
    tools: McpToolRow[];
    /** The names the last refresh removed, as the model knew them: the first ones. */
    removed: string[];
    /** How many more it removed than `removed` names. */
    removedMore?: number;
    /** "Conectar y listar". */
    refreshAction: FormAction;
    /**
     * Posts `remoteName` and the options of that tool: `enabled=1` when on, `personalData=1` when it asks for
     * personal data, and one `recordFields` per field whose value is recorded. An absent one is off or empty.
     * Every form also posts `fingerprint`, the one the admin saw (the row's own): the action passes it to the core,
     * which refuses to switch the tool on if the server changed it again meanwhile.
     */
    optionsAction: FormAction;
    /** Posts `remoteName` and `input`. */
    testAction: ToolTestAction;
    deleteAction: FormAction;
    /** A test result the panel opens with. */
    initialTest?: ToolTestState;
  };
};
