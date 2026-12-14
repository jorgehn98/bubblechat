import { TOOL_LIMITS, type HeaderInput, type HeaderView, type HttpToolConfig, type HttpToolInput, type TestToolResult } from "@/cores/tools";
import { InvalidInputError } from "@/platform/domain";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { MAX_HEADERS, type TimeSaved } from "@/platform/outbound";
import { errorCodeText, type CodeTexts } from "@/ui/templates/leads/delivery";
import type { WebhookHeader } from "@/ui/templates/leads/LeadFormTemplate";
import type { ToolTestResult } from "@/ui/templates/tools/ToolTestPanel";

import { describePathErrors, type ErrorTarget } from "../../../_errors";
import { CONTEXT_SOURCES, EXAMPLE_SCHEMA, type ContextRow, type ToolEditorValues } from "./_editor";

/** The editor's post, as the core takes it and as the editor takes it back. */
export type PostedTool = { input: Omit<HttpToolInput, "id">; context: ContextRow[]; timeoutSeconds: string };

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};
const on = (formData: FormData, name: string): boolean => formData.get(name) === "on";

/**
 * The headers the editor posted. A saved secret left as it is posts `keep=1` and no value, and goes on
 * without one so the core keeps the stored secret; a replaced or new one posts its value. One more than
 * the limit is read so the core answers `too_many` without a request making us loop over thousands.
 */
export function readHeaders(formData: FormData): HeaderInput[] {
  const headers: HeaderInput[] = [];
  for (let i = 0; i <= MAX_HEADERS && formData.has(`headers.${i}.name`); i++) {
    const at = `headers.${i}`;
    const secret = on(formData, `${at}.secret`);
    const name = text(formData, `${at}.name`) ?? "";
    headers.push(secret && formData.get(`${at}.keep`) === "1" ? { name, secret } : { name, secret, value: text(formData, `${at}.value`) ?? "" });
  }
  return headers;
}

/** The context rows in the editor's order, without the ones left empty; a source the editor does not offer counts as the first. */
function readContext(formData: FormData): ContextRow[] {
  const rows: ContextRow[] = [];
  for (let i = 0; i <= TOOL_LIMITS.maxContextFields && formData.has(`context.${i}.key`); i++) {
    const key = (text(formData, `context.${i}.key`) ?? "").trim();
    const source = text(formData, `context.${i}.source`);
    if (key !== "") rows.push({ key, source: CONTEXT_SOURCES.find((s) => s === source) ?? CONTEXT_SOURCES[0] });
  }
  return rows;
}

/** Seconds as typed to the core's milliseconds: empty is the default, and what is not a number is a value the core refuses. */
export function timeoutMsOf(seconds: string): number | undefined {
  const typed = seconds.trim();
  if (typed === "") return undefined;
  const value = Number(typed.replace(",", "."));
  return Number.isFinite(value) ? Math.round(value * 1000) : 0;
}

/** What the editor posted, as `upsertHttpTool` takes it (without the id, which the action binds). */
export function readToolForm(formData: FormData): PostedTool {
  const context = readContext(formData);
  const timeoutSeconds = text(formData, "timeoutSeconds") ?? "";
  return {
    input: {
      name: text(formData, "name") ?? "",
      description: text(formData, "description") ?? "",
      url: text(formData, "url") ?? "",
      method: text(formData, "method") === "GET" ? "GET" : "POST",
      headers: readHeaders(formData),
      inputSchema: text(formData, "inputSchema") ?? "",
      contextFields: Object.fromEntries(context.map((row) => [row.key, row.source])),
      timeoutMs: timeoutMsOf(timeoutSeconds),
      personalData: on(formData, "personalData"),
      // The editor offers the properties of the schema it holds; one more than the core takes lets it say `too_many`.
      recordFields: formData
        .getAll("recordFields")
        .filter((value): value is string => typeof value === "string")
        .slice(0, TOOL_LIMITS.maxProperties + 1),
      enabled: on(formData, "enabled"),
    },
    context,
    timeoutSeconds,
  };
}

export const seconds = (ms: number) => String(ms / 1000);

/** The editor's header rows from stored ones: a secret is only `configured`, so it comes as a saved one with no value. */
export function headerValues(headers: readonly HeaderView[]): WebhookHeader[] {
  return headers.map((h): WebhookHeader => (h.secret ? { name: h.name, secret: true } : { name: h.name, secret: false, value: h.value }));
}

/**
 * The header rows from what was posted, after a refusal: secrets' values never come back. A secret left as it is stays
 * a saved one; one with a typed value was not stored, and one the host change dropped (`reentry`) has to be typed again:
 * both come back as pending, still secrets.
 */
export function echoHeaders(headers: readonly HeaderInput[], reentry: ReadonlySet<number>): WebhookHeader[] {
  return headers.map((h, i): WebhookHeader => {
    if (!h.secret) return { name: h.name, secret: false, value: h.value ?? "" };
    return h.value === undefined && !reentry.has(i) ? { name: h.name, secret: true } : { name: h.name, secret: true, pending: true };
  });
}

/** The header rows whose stored secret the host change dropped, from a core refusal's `headers.<i>.value` codes. */
export function reentryRows(codes: Readonly<Record<string, string>>): Set<number> {
  const rows = new Set<number>();
  for (const [field, code] of Object.entries(codes)) {
    const index = /^headers\.(\d+)\.value$/.exec(field)?.[1];
    if (code === "secrets_reentry_required" && index !== undefined) rows.add(Number(index));
  }
  return rows;
}

/** The editor from a stored tool; its secrets are only `configured`, so they come as saved ones with no value. */
export function valuesOf(tool: HttpToolConfig): ToolEditorValues {
  return {
    name: tool.name,
    description: tool.description,
    method: tool.method,
    url: tool.url,
    headers: headerValues(tool.headers),
    inputSchema: tool.inputSchema,
    context: Object.entries(tool.contextFields).map(([key, source]) => ({ key, source })),
    timeoutSeconds: seconds(tool.timeoutMs),
    personalData: tool.personalData,
    recordFields: tool.recordFields,
    enabled: tool.enabled,
  };
}

/** The editor from what was posted, after a refusal: everything as typed except the secrets' values (see `echoHeaders`). */
export function echoOf(posted: PostedTool, reentry: ReadonlySet<number>): ToolEditorValues {
  const { input } = posted;
  return {
    name: input.name,
    description: input.description,
    method: input.method,
    url: input.url,
    headers: echoHeaders(input.headers, reentry),
    inputSchema: input.inputSchema,
    context: posted.context,
    timeoutSeconds: posted.timeoutSeconds,
    personalData: input.personalData,
    recordFields: input.recordFields,
    enabled: input.enabled,
  };
}

/** Where a path of the core's refusal shows in the editor, and the wording of `errors.fields` that applies. */
export function toolTarget(posted: PostedTool): (path: string) => ErrorTarget | undefined {
  const keys = posted.context.map((row) => row.key);
  return (path) => {
    const [head, second, third] = path.split(".");
    switch (head) {
      case "name":
        return { key: "name", wording: "toolName" };
      case "description":
        return { key: "description", wording: "toolDescription" };
      case "url":
        return { key: "url", wording: "toolUrl" };
      case "timeoutMs":
        return { key: "timeoutSeconds", wording: "toolTimeout" };
      case "inputSchema":
        return { key: "inputSchema", wording: "toolSchema" };
      case "recordFields":
        return { key: "recordFields", wording: "toolRecord" };
      case "contextFields": {
        const row = second === undefined ? -1 : keys.indexOf(second);
        return row === -1 ? { key: "contextFields", wording: "toolContext" } : { key: `context.${row}.key`, wording: "toolContext" };
      }
      case "headers":
        if (second === undefined || third === undefined) return undefined;
        return third === "name" ? { key: `headers.${second}.name`, wording: "headerName" } : { key: `headers.${second}.value`, wording: "headerValue" };
      default:
        return undefined;
    }
  };
}

export type ToolRefusal = {
  errors: Partial<Record<string, string>>;
  /** A refusal with no field to mark. */
  form?: string;
  /** The JSON Pointer the schema's refusal names: data to show beside the text, not a code. */
  schemaPath?: string;
  /** The headers whose secret the host change dropped, by row. */
  reentry: Set<number>;
};

/** A core refusal in the editor's terms; null when it is not one (the caller rethrows). */
export function describeToolRefusal(m: Messages, error: unknown, posted: PostedTool): ToolRefusal | null {
  if (!(error instanceof InvalidInputError)) return null;
  const { "inputSchema.path": path, ...codes } = error.fields;
  const reentry = reentryRows(codes);
  const described = describePathErrors(m, new InvalidInputError(codes), toolTarget(posted));
  if (described === null) return null;
  return { errors: described.fields, form: described.form, schemaPath: path === undefined || path === "" ? undefined : path, reentry };
}

/** The words of every code a call can end with: the outbound ones leads already words, and the tools' own. */
export const callCodes = (m: Messages): CodeTexts => ({ ...m.leads.errors, ...m.tools.editor.codes });

/** One sentence for the code of a call (`http_<n>`, `timeout`…); the code itself is shown beside it. */
export const callCodeText = (code: string, m: Messages): string => errorCodeText(code, callCodes(m));

/** "312 ms", or seconds with one decimal from a second up. */
export function durationText(locale: Locale, ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}

/** What a test's response said of the time it saved, in a sentence: the admin checks with it that the flow sends the header. */
export function timeSavedText(m: Messages, locale: Locale, timeSaved: TimeSaved): string {
  const t = m.tools.editor.test.timeSaved;
  return typeof timeSaved === "number" ? plural(locale, t.minutes, timeSaved) : t[timeSaved];
}

/** A test's answer as the editor shows it, already worded. */
export type ToolTestView = ToolTestResult;

export function testViewOf(m: Messages, locale: Locale, result: TestToolResult): ToolTestView {
  const e = m.tools.editor;
  const duration = durationText(locale, result.durationMs);
  if ("issues" in result) {
    const texts = e.test.issueTexts as Record<string, string>;
    return {
      ok: false,
      duration,
      issues: Object.entries(result.issues).map(([field, code]) => ({ field, text: Object.hasOwn(texts, code) ? (texts[code] ?? texts.other ?? "") : (texts.other ?? "") })),
    };
  }
  return {
    ok: result.ok,
    status: result.status,
    code: result.code,
    codeText: result.code === undefined ? undefined : callCodeText(result.code, m),
    duration,
    timeSaved: result.timeSaved === undefined ? undefined : timeSavedText(m, locale, result.timeSaved),
    preview: result.preview,
  };
}

/** A sample input for the test: every property of the saved schema with a plausible value. Empty when it cannot be read. */
export function exampleInput(schemaText: string): string {
  try {
    const parsed = JSON.parse(schemaText) as { properties?: Record<string, { type?: string; enum?: unknown[]; format?: string; minimum?: number }> };
    const sample = Object.fromEntries(
      Object.entries(parsed.properties ?? {}).map(([name, property]) => {
        if (property.enum?.[0] !== undefined) return [name, property.enum[0]];
        if (property.type === "boolean") return [name, false];
        if (property.type === "number" || property.type === "integer") return [name, property.minimum ?? 0];
        return [name, property.format === "email" ? "user@example.com" : "example"];
      }),
    );
    return JSON.stringify(sample, null, 2);
  } catch {
    return "{}";
  }
}

/** The limits the editor's texts and controls quote, from the constants the core enforces. */
export function editorLimits() {
  return {
    reserved: TOOL_LIMITS.reservedNames.join(", "),
    maxProperties: String(TOOL_LIMITS.maxProperties),
    maxContext: String(TOOL_LIMITS.maxContextFields),
    timeoutMin: String(TOOL_LIMITS.timeoutMs.min / 1000),
    timeoutMax: String(TOOL_LIMITS.timeoutMs.max / 1000),
  };
}

/** The editor of a tool that does not exist yet: off until it has been tested, with the example schema to edit. */
export const NEW_TOOL: ToolEditorValues = {
  name: "",
  description: "",
  method: "POST",
  url: "",
  headers: [],
  inputSchema: EXAMPLE_SCHEMA,
  context: [],
  timeoutSeconds: String(TOOL_LIMITS.timeoutMs.default / 1000),
  personalData: false,
  recordFields: [],
  enabled: false,
};
