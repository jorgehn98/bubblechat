import { describe, expect, it } from "vitest";

import { InvalidInputError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { TOOL_LIMITS } from "@/cores/tools";
import type { OutboundErrorCode } from "@/platform/outbound";

import { MAX_PROPERTIES, propertyNames } from "./_editor";
import {
  callCodeText,
  describeToolRefusal,
  echoOf,
  exampleInput,
  readToolForm,
  testViewOf,
  timeoutMsOf,
  toolTarget,
} from "./_form";

const m = dictionary("en");
const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const basics: Array<[string, string]> = [
  ["name", "check_stock"],
  ["description", "Checks the stock."],
  ["url", "https://hooks.example.com/stock"],
  ["inputSchema", "{}"],
];

describe("readToolForm", () => {
  it("reads the tool as the core takes it, with an unchecked box as false and POST by default", () => {
    const { input, context, timeoutSeconds } = readToolForm(form([...basics, ["timeoutSeconds", "2,5"], ["personalData", "on"], ["recordFields", "reference"], ["recordFields", "quantity"]]));
    expect(input).toStrictEqual({
      name: "check_stock",
      description: "Checks the stock.",
      url: "https://hooks.example.com/stock",
      method: "POST",
      headers: [],
      inputSchema: "{}",
      contextFields: {},
      timeoutMs: 2500,
      personalData: true,
      recordFields: ["reference", "quantity"],
      enabled: false,
    });
    expect(context).toStrictEqual([]);
    expect(timeoutSeconds).toBe("2,5");
  });

  it("sends a saved secret left as it is without a value, and a replaced, new or plain header with its own", () => {
    const { input } = readToolForm(
      form([
        ...basics,
        ["headers.0.name", "Authorization"],
        ["headers.0.secret", "on"],
        ["headers.0.keep", "1"],
        // Not posted by the editor in this state; ignored if it comes anyway.
        ["headers.0.value", "ignored"],
        ["headers.1.name", "X-Token"],
        ["headers.1.secret", "on"],
        ["headers.1.value", "new-secret"],
        ["headers.2.name", "X-Source"],
        ["headers.2.value", "bubblechat"],
      ]),
    );
    expect(input.headers).toStrictEqual([
      { name: "Authorization", secret: true },
      { name: "X-Token", secret: true, value: "new-secret" },
      { name: "X-Source", secret: false, value: "bubblechat" },
    ]);
  });

  it("keeps the context rows in order, drops the empty ones and takes a source the editor does not offer as the first", () => {
    const { input, context } = readToolForm(
      form([
        ...basics,
        ["method", "GET"],
        ["context.0.key", "conversation"],
        ["context.0.source", "conversation_id"],
        ["context.1.key", "  "],
        ["context.1.source", "language"],
        ["context.2.key", "lang"],
        ["context.2.source", "language"],
        ["context.3.key", "who"],
        ["context.3.source", "user_email"],
      ]),
    );
    expect(input.method).toBe("GET");
    expect(context).toStrictEqual([
      { key: "conversation", source: "conversation_id" },
      { key: "lang", source: "language" },
      { key: "who", source: "conversation_id" },
    ]);
    expect(input.contextFields).toStrictEqual({ conversation: "conversation_id", lang: "language", who: "conversation_id" });
  });
});

describe("timeoutMsOf", () => {
  it.each<[string, number | undefined]>([
    ["", undefined],
    ["10", 10_000],
    ["1.5", 1500],
    ["2,5", 2500],
    ["abc", 0],
  ])("reads %j as %j", (typed, expected) => {
    expect(timeoutMsOf(typed)).toBe(expected);
  });
});

describe("echoOf", () => {
  it("brings the form back as typed, a secret as saved or pending and never with a value", () => {
    const posted = readToolForm(
      form([
        ...basics,
        ["headers.0.name", "Authorization"],
        ["headers.0.secret", "on"],
        ["headers.0.keep", "1"],
        ["headers.1.name", "X-Token"],
        ["headers.1.secret", "on"],
        ["headers.1.value", "typed-secret"],
        ["headers.2.name", "X-Source"],
        ["headers.2.value", "bubblechat"],
      ]),
    );
    const values = echoOf(posted, new Set());
    expect(values.headers).toStrictEqual([
      { name: "Authorization", secret: true },
      { name: "X-Token", secret: true, pending: true },
      { name: "X-Source", secret: false, value: "bubblechat" },
    ]);
    expect(JSON.stringify(values)).not.toContain("typed-secret");
  });

  it("asks again for a secret the host change dropped, so its refusal has a value field to show under", () => {
    const posted = readToolForm(form([...basics, ["headers.0.name", "Authorization"], ["headers.0.secret", "on"], ["headers.0.keep", "1"]]));
    expect(echoOf(posted, new Set([0])).headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);
  });
});

describe("describeToolRefusal", () => {
  const posted = readToolForm(form([...basics, ["context.0.key", "a"], ["context.0.source", "language"], ["context.1.key", "bad key"], ["context.1.source", "language"]]));

  it("puts each refusal under the editor's field, with the wording of the field", () => {
    const refusal = describeToolRefusal(
      m,
      new InvalidInputError({
        name: "reserved",
        timeoutMs: "invalid",
        "contextFields.bad key": "invalid",
        "headers.0.name": "forbidden",
        "headers.1.value": "secrets_reentry_required",
      }),
      posted,
    );
    expect(Object.keys(refusal?.errors ?? {}).toSorted()).toStrictEqual([
      "context.1.key",
      "headers.0.name",
      "headers.1.value",
      "name",
      "timeoutSeconds",
    ]);
    expect(refusal?.errors.name).toBe(m.errors.fields.toolName.reserved);
    expect(refusal?.errors["headers.0.name"]).toBe(m.errors.fields.headerName.forbidden);
    expect(refusal?.errors["headers.1.value"]).toBe(m.errors.fields.headerValue.secrets_reentry_required);
    expect([...(refusal?.reentry ?? [])]).toStrictEqual([1]);
    expect(refusal?.form).toBeUndefined();
  });

  it("takes the schema's path as data beside the text, not as a code to translate", () => {
    const refusal = describeToolRefusal(m, new InvalidInputError({ inputSchema: "invalid_schema", "inputSchema.path": "/properties/note/pattern" }), posted);
    expect(refusal?.errors).toStrictEqual({ inputSchema: m.errors.fields.toolSchema.invalid_schema });
    expect(refusal?.schemaPath).toBe("/properties/note/pattern");
    expect(refusal?.form).toBeUndefined();
    // A text that is not JSON has an empty path: nothing to point at.
    expect(describeToolRefusal(m, new InvalidInputError({ inputSchema: "invalid_schema", "inputSchema.path": "" }), posted)?.schemaPath).toBeUndefined();
  });

  it("sends a refusal with no field to the form-level text, and is null for any other error", () => {
    expect(describeToolRefusal(m, new InvalidInputError({ headers: "too_many" }), posted)).toMatchObject({ errors: {}, form: m.errors.codes.too_many });
    expect(describeToolRefusal(m, new Error("boom"), posted)).toBeNull();
    expect(toolTarget(posted)("method")).toBeUndefined();
  });
});

/** Every code `platform/outbound` can fail with: the type makes the list exhaustive when a code is added there. */
const OUTBOUND_CODES = {
  invalid_url: true,
  invalid_request: true,
  blocked_address: true,
  dns_failed: true,
  timeout: true,
  redirect_refused: true,
  response_too_large: true,
  aborted: true,
  network: true,
} satisfies Record<OutboundErrorCode, true>;
/** The codes a call of a tool adds to those (`callTool`, TOL-D7/D8). */
const TOOL_CODES = ["not_found", "invalid_input", "secret_unreadable", "internal"];

describe("callCodeText", () => {
  it.each(["es", "en"] as const)("words every code a call can end with, in %s, and not with the fallback", (locale) => {
    const words = dictionary(locale);
    const unworded = [...Object.keys(OUTBOUND_CODES), ...TOOL_CODES].filter((code) => callCodeText(code, words) === words.leads.errors.other.replace("{code}", code));
    expect(unworded).toStrictEqual([]);
  });

  it("words a status, a named code and an unknown one", () => {
    expect(callCodeText("http_503", m)).toBe("The server answered with status 503.");
    expect(callCodeText("timeout", m)).toBe(m.leads.errors.timeout);
    expect(callCodeText("secret_unreadable", m)).toBe(m.tools.editor.codes.secret_unreadable);
    expect(callCodeText("something_new", m)).toBe("Error something_new.");
    // The two templates are not codes.
    expect(callCodeText("http", m)).toBe("Error http.");
    expect(callCodeText("constructor", m)).toBe("Error constructor.");
  });
});

describe("testViewOf", () => {
  it.each([
    ["es", ["Tiempo ahorrado: 1 minuto.", "Tiempo ahorrado: 5 minutos.", "Tiempo ahorrado: no informa.", expect.stringContaining("valor no válido")]],
    ["en", ["Time saved: 1 minute.", "Time saved: 5 minutes.", "Time saved: not reported.", expect.stringContaining("invalid value")]],
  ] as const)("says in %s the time a call saved, that it was not reported or that the value is not valid", (locale, expected) => {
    const said = ([1, 5, "absent", "invalid"] as const).map((timeSaved) => testViewOf(dictionary(locale), locale, { ok: true, status: 200, durationMs: 5, timeSaved }).timeSaved);
    expect(said).toEqual(expected);
  });

  it("words a failure, keeps the preview and maps the issues of an input that did not fit", () => {
    expect(testViewOf(m, "en", { ok: false, code: "http_500", status: 500, durationMs: 1800, preview: "boom" })).toStrictEqual({
      ok: false,
      status: 500,
      code: "http_500",
      codeText: "The server answered with status 500.",
      duration: "1.8 s",
      timeSaved: undefined,
      preview: "boom",
    });
    expect(testViewOf(m, "en", { ok: false, code: "invalid_input", durationMs: 0, issues: { reference: "required", note: "unknown", other: "weird" } })).toStrictEqual({
      ok: false,
      duration: "0 ms",
      issues: [
        { field: "reference", text: m.tools.editor.test.issueTexts.required },
        { field: "note", text: m.tools.editor.test.issueTexts.unknown },
        { field: "other", text: m.tools.editor.test.issueTexts.other },
      ],
    });
  });
});

describe("the schema text helpers", () => {
  it("offers as many properties as the core takes", () => {
    expect(MAX_PROPERTIES).toBe(TOOL_LIMITS.maxProperties);
  });

  it("lists the properties of a schema and nothing for a text that is not one", () => {
    expect(propertyNames('{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"integer"}}}')).toStrictEqual(["a", "b"]);
    expect(propertyNames("{ not json")).toStrictEqual([]);
    expect(propertyNames("[1]")).toStrictEqual([]);
    expect(propertyNames('{"properties":[1]}')).toStrictEqual([]);
  });

  it("builds a sample input from the saved schema", () => {
    const schema = JSON.stringify({
      properties: { email: { type: "string", format: "email" }, size: { type: "string", enum: ["s", "m"] }, units: { type: "integer", minimum: 3 }, gift: { type: "boolean" }, note: { type: "string" } },
    });
    expect(JSON.parse(exampleInput(schema))).toStrictEqual({ email: "user@example.com", size: "s", units: 3, gift: false, note: "example" });
    expect(exampleInput("{ not json")).toBe("{}");
  });
});
