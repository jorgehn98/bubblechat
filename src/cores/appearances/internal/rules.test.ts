import { describe, expect, it } from "vitest";

import { appearancePatchSchema, createAppearanceSchema, defaultBrandingSchema } from "./rules";

const valid = { name: " Acme ", domains: ["Acme.com"], accent: "#5B5BD6", theme: "auto", position: "right" };
// The code parseInput reports for an issue: schemas name theirs as the message, anything else is "invalid".
const code = (message: string) => (/^[a-z][a-z_]{0,63}$/.test(message) ? message : "invalid");
const issues = (schema: { safeParse(input: unknown): { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } } }, input: unknown) =>
  schema.safeParse(input).error?.issues.map((issue) => [issue.path.join("."), code(issue.message)]) ?? [];

describe("createAppearanceSchema", () => {
  it("normalizes and fills the defaults", () => {
    expect(createAppearanceSchema.parse(valid)).toEqual({
      name: "Acme",
      domains: ["acme.com"],
      accent: "#5b5bd6",
      theme: "auto",
      position: "right",
      radius: "lg",
      conversationPersistence: false,
      poweredBy: { mode: "inherit", name: null, url: null },
      proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
    });
  });

  it("validates the proactive bubble trigger and whole 0-300 seconds delay", () => {
    expect(createAppearanceSchema.parse({ ...valid, proactive: { enabled: true, trigger: "idle", delaySeconds: 0 } }).proactive).toEqual({
      enabled: true,
      trigger: "idle",
      delaySeconds: 0,
    });
    expect(issues(createAppearanceSchema, { ...valid, proactive: { enabled: true, trigger: "later", delaySeconds: 10 } })).toEqual([
      ["proactive.trigger", "invalid"],
    ]);
    for (const delay of [-1, 301, 1.5]) {
      expect(issues(createAppearanceSchema, { ...valid, proactive: { enabled: true, trigger: "idle", delaySeconds: delay } })).toEqual([
        ["proactive.delaySeconds", "invalid"],
      ]);
    }
    expect(issues(createAppearanceSchema, { ...valid, proactive: { enabled: true, trigger: "idle", delaySeconds: "10" } })).toEqual([
      ["proactive.delaySeconds", "invalid"],
    ]);
    expect(issues(createAppearanceSchema, { ...valid, proactive: { enabled: true, trigger: "idle", delaySeconds: 10, extra: 1 } })).toEqual([
      ["proactive", "invalid"],
    ]);
  });

  it.each([
    ["a name over 80", { name: "x".repeat(81) }, [["name", "too_long"]]],
    ["a blank name", { name: " " }, [["name", "required"]]],
    ["a shorthand accent", { accent: "#abc" }, [["accent", "invalid"]]],
    ["a CSS accent", { accent: "red; background:url(x)" }, [["accent", "invalid"]]],
    ["no domains", { domains: [] }, [["domains", "required"]]],
    ["an unknown theme", { theme: "sepia" }, [["theme", "invalid"]]],
    ["a non-boolean persistence", { conversationPersistence: "yes" }, [["conversationPersistence", "invalid"]]],
    ["an unknown field", { density: "compact" }, [["", "invalid"]]],
  ])("rejects %s", (_, change, expected) => {
    expect(issues(createAppearanceSchema, { ...valid, ...change })).toEqual(expected);
  });
});

const parse = (poweredBy: unknown) => createAppearanceSchema.safeParse({ ...valid, poweredBy });

describe("Powered by", () => {
  it("override needs both a name and an https link; the other modes keep neither", () => {
    expect(parse({ mode: "override", name: " Studio ", url: "https://studio.example" }).data?.poweredBy).toEqual({
      mode: "override",
      name: "Studio",
      url: "https://studio.example/",
    });
    expect(parse({ mode: "hide", name: "Ignored", url: "https://ignored.example" }).data?.poweredBy).toEqual({ mode: "hide", name: null, url: null });
    expect(parse({ mode: "inherit" }).data?.poweredBy).toEqual({ mode: "inherit", name: null, url: null });
    expect(issues({ safeParse: parse }, { mode: "override" })).toEqual([["poweredBy.name", "required"], ["poweredBy.url", "required"]]);
    expect(issues({ safeParse: parse }, { mode: "override", name: "S", url: "http://studio.example" })).toEqual([["poweredBy.url", "invalid"]]);
  });
});

describe("patches", () => {
  it("an empty patch is valid: nothing is cleared by omission", () => {
    expect(appearancePatchSchema.parse({})).toEqual({});
  });

  it("rejects fields the appearance does not have", () => {
    expect(appearancePatchSchema.safeParse({ botId: "x" }).success).toBe(false);
    expect(appearancePatchSchema.safeParse({ languages: ["fr"] }).success).toBe(false);
  });

  it("the default branding is a name and an https link together, or both null to restore", () => {
    expect(defaultBrandingSchema.parse({ name: " Studio ", url: "https://studio.example" })).toEqual({ name: "Studio", url: "https://studio.example/" });
    expect(defaultBrandingSchema.parse({ name: null, url: null })).toEqual({ name: null, url: null });
    expect(issues(defaultBrandingSchema, { name: "Studio", url: null })).toEqual([["url", "required"]]);
    expect(issues(defaultBrandingSchema, { name: null, url: "https://studio.example" })).toEqual([["name", "required"]]);
    expect(issues(defaultBrandingSchema, { name: "Studio", url: "http://studio.example" })).toEqual([["url", "invalid"]]);
    expect(issues(defaultBrandingSchema, { name: "", url: "https://studio.example" })).toEqual([["name", "required"]]);
    expect(issues(defaultBrandingSchema, { name: "Studio" })).not.toEqual([]);
  });
});
