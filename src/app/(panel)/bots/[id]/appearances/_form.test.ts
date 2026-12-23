import { describe, expect, it } from "vitest";

import { appearancePatch, appearanceTarget, createInput, readImage, readTexts } from "./_form";

function form(entries: Array<[string, string | Blob]>): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

const texts: Array<[string, string]> = [
  ["texts.es.welcome", "Hola"],
  ["texts.es.aiNotice", "Eres hablando con una IA."],
  ["texts.es.privacy", "Privacidad"],
  ["texts.es.privacyUrl", ""],
  ["texts.es.proactiveMessage", "Hola, ¿ayuda?"],
];
const style: Array<[string, string]> = [
  ["name", "Ciclos Alameda"],
  ["domains", "ciclosalameda.example"],
  ["domains", "tienda.ciclosalameda.example"],
  ["coat", "#6b21a8"],
  ["theme", "visitor"],
  ["position", "left"],
  ["radius", "md"],
  ["conversationPersistence.present", "1"],
  ["conversationPersistence", "on"],
  ["poweredBy.mode", "override"],
  ["poweredBy.name", "Agencia"],
  ["poweredBy.url", "https://agencia.example"],
  ["proactive.enabled", "on"],
  ["proactive.trigger", "after_delay"],
  ["proactive.delaySeconds", "15"],
];

describe("appearancePatch", () => {
  it("never carries a style key for a client user, even when the request posts them", () => {
    const patch = appearancePatch("client", form([...style, ...texts]));
    expect(Object.keys(patch)).toEqual(["texts"]);
  });

  it("leaves style out when the form did not post it, so the core keeps it instead of clearing it", () => {
    const patch = appearancePatch("admin", form(texts));
    expect(Object.keys(patch)).toEqual(["texts"]);
  });

  it("maps the editor's fields to the core's for the admin", () => {
    expect(appearancePatch("admin", form(style))).toEqual({
      name: "Ciclos Alameda",
      domains: ["ciclosalameda.example", "tienda.ciclosalameda.example"],
      accent: "#6b21a8",
      theme: "auto",
      position: "left",
      radius: "md",
      conversationPersistence: true,
      poweredBy: { mode: "override", name: "Agencia", url: "https://agencia.example" },
      proactive: { enabled: true, trigger: "after_delay", delaySeconds: 15 },
    });
  });

  it("reads the persistence checkbox from its hidden marker: off by default, on when ticked, absent for an older cached editor and never carried for a client user", () => {
    expect(appearancePatch("admin", form(style.filter(([name]) => name !== "conversationPersistence")))).toMatchObject({ conversationPersistence: false });
    expect(appearancePatch("admin", form(style.filter(([name]) => !name.startsWith("conversationPersistence"))))).not.toHaveProperty(
      "conversationPersistence",
    );
    expect(appearancePatch("client", form([...style, ...texts]))).not.toHaveProperty("conversationPersistence");
  });

  it("reads the proactive switch, trigger and integer delay, and treats empty or malformed values as invalid instead of 0", () => {
    const base = style.filter(([name]) => !name.startsWith("proactive."));
    const patch = (entries: Array<[string, string]>) => appearancePatch("admin", form([...base, ...entries])).proactive;
    expect(patch([["proactive.trigger", "idle"], ["proactive.delaySeconds", " 30 "], ["proactive.enabled", "on"]])).toEqual({
      enabled: true,
      trigger: "idle",
      delaySeconds: 30,
    });
    expect(patch([["proactive.trigger", "after_delay"], ["proactive.delaySeconds", "0"]])).toEqual({
      enabled: false,
      trigger: "after_delay",
      delaySeconds: 0,
    });
    for (const delay of ["", "   ", "1.5", "-2", "soon"]) {
      expect(Number.isNaN(patch([["proactive.trigger", "after_delay"], ["proactive.delaySeconds", delay]])?.delaySeconds)).toBe(true);
    }
    expect(patch([["proactive.trigger", "later"], ["proactive.delaySeconds", "10"]])?.trigger).toBe("invalid");
    expect(Number.isNaN(patch([["proactive.delaySeconds", "301"]])?.delaySeconds)).toBe(false);
  });

  it("leaves proactive out when an older cached editor posts no proactive fields, so the stored value is kept", () => {
    const older = style.filter(([name]) => !name.startsWith("proactive."));
    expect(appearancePatch("admin", form(older))).not.toHaveProperty("proactive");
  });

  it("sends an emptied domain list as empty, because an admin form always posts its name", () => {
    expect(appearancePatch("admin", form([["name", "Alameda"], ["coat", "#6b21a8"]]))).toMatchObject({ domains: [] });
  });

  it("drops a choice that is not one of the options instead of guessing", () => {
    const patch = appearancePatch("admin", form([["name", "x"], ["theme", "neon"], ["position", "up"], ["radius", "xl"], ["poweredBy.mode", "steal"]]));
    expect(patch).not.toHaveProperty("theme");
    expect(patch).not.toHaveProperty("position");
    expect(patch).not.toHaveProperty("radius");
    expect(patch).not.toHaveProperty("poweredBy");
  });
});

describe("readTexts", () => {
  it("takes the posted fields of each language and the buttons as a whole list", () => {
    const patch = readTexts(
      form([
        ...texts,
        ["texts.es.buttons.0.label", "Stock"],
        ["texts.es.buttons.0.kind", "message"],
        ["texts.es.buttons.0.value", "¿Tenéis stock?"],
        ["texts.es.buttons.1.label", "Hablar"],
        ["texts.es.buttons.1.kind", "link"],
        ["texts.es.buttons.1.value", "https://ciclosalameda.example/contacto"],
      ]),
    );
    expect(patch?.es?.buttons).toEqual([
      { label: "Stock", kind: "message", value: "¿Tenéis stock?" },
      { label: "Hablar", kind: "link", value: "https://ciclosalameda.example/contacto" },
    ]);
    expect(patch?.es?.welcome).toBe("Hola");
    expect(patch?.es?.privacyUrl).toBe("");
    expect(patch).not.toHaveProperty("en");
  });

  it("reads the launcher label and the input placeholder, empty ones included (empty means the default)", () => {
    const patch = readTexts(form([...texts, ["texts.es.launcherLabel", "Abrir el chat"], ["texts.es.inputPlaceholder", ""]]));
    expect(patch?.es).toMatchObject({ launcherLabel: "Abrir el chat", inputPlaceholder: "" });
  });

  it("reads one button more than the core allows, so the core answers too_many, and no more", () => {
    const many = Array.from({ length: 50 }, (_, i): Array<[string, string]> => [[`texts.es.buttons.${i}.label`, "B"]]).flat();
    expect(readTexts(form([...texts, ...many]))?.es?.buttons).toHaveLength(7);
  });

  it("reads every language of the catalogue the editor posted, and none outside it", () => {
    const patch = readTexts(
      form([
        ...texts,
        ["texts.fr.welcome", "Bonjour"],
        ["texts.fr.aiNotice", "Vous parlez avec une IA."],
        ["texts.it.aiNotice", "Stai parlando con una IA."],
        ["texts.ja.aiNotice", "AI"],
        ["texts.constructor.aiNotice", "x"],
      ]),
    );
    expect(Object.keys(patch ?? {})).toEqual(["es", "fr", "it"]);
    expect(patch?.fr).toEqual({ welcome: "Bonjour", aiNotice: "Vous parlez avec une IA.", buttons: [] });
  });

  it("clears the buttons of a language that posted none, and nothing of one that was not on the form", () => {
    expect(readTexts(form(texts))?.es?.buttons).toEqual([]);
    expect(readTexts(form([["texts.es.welcome", "Hola"]]))).toBeUndefined();
  });
});

describe("createInput", () => {
  it("builds the identity, style and texts of a new appearance", () => {
    expect(createInput(form([...style, ...texts]))).toEqual({
      name: "Ciclos Alameda",
      domains: ["ciclosalameda.example", "tienda.ciclosalameda.example"],
      accent: "#6b21a8",
      theme: "auto",
      position: "left",
      radius: "md",
      conversationPersistence: true,
      poweredBy: { mode: "override", name: "Agencia", url: "https://agencia.example" },
      proactive: { enabled: true, trigger: "after_delay", delaySeconds: 15 },
      texts: {
        es: {
          welcome: "Hola",
          aiNotice: "Eres hablando con una IA.",
          privacy: "Privacidad",
          privacyUrl: "",
          proactiveMessage: "Hola, ¿ayuda?",
          buttons: [],
        },
      },
    });
  });

  it("leaves texts out when the form posted none", () => {
    expect(createInput(form(style))).not.toHaveProperty("texts");
  });
});

describe("readImage", () => {
  const png = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" });
  const none = new File([], "", { type: "application/octet-stream" });

  it("stores a chosen file, and the file wins over its remove checkbox", async () => {
    const image = await readImage(form([["logo", png], ["logo.remove", "on"]]), "logo");
    expect(image).toEqual({ bytes: new Uint8Array([137, 80, 78, 71]), type: "image/png" });
  });

  it("keeps the image when no file was chosen, and removes it only when asked", async () => {
    expect(await readImage(form([["avatar", none]]), "avatar")).toBeUndefined();
    expect(await readImage(form([["avatar", none], ["avatar.remove", "on"]]), "avatar")).toBeNull();
    expect(await readImage(form([]), "logo")).toBeUndefined();
  });
});

describe("appearanceTarget", () => {
  it.each([
    ["name", { key: "name", wording: "appearanceName" }],
    ["accent", { key: "coat", wording: "accent" }],
    ["domains", { key: "domains" }],
    ["domains.1", { key: "domains" }],
    ["poweredBy.url", { key: "poweredBy.url", wording: "brandUrl" }],
    ["proactive.enabled", { key: "proactive.enabled" }],
    ["proactive.trigger", { key: "proactive.trigger", wording: "proactiveTrigger" }],
    ["proactive.delaySeconds", { key: "proactive.delaySeconds", wording: "proactiveDelaySeconds" }],
    ["logo", { key: "logo" }],
    ["texts.es.aiNotice", { key: "texts.es.aiNotice", wording: undefined }],
    ["texts.en.privacyUrl", { key: "texts.en.privacyUrl", wording: "httpsUrl" }],
    ["texts.es.buttons.2.value", { key: "texts.es.buttons.2.value", wording: "httpsUrl" }],
    ["texts.fr.aiNotice", { key: "texts.fr.aiNotice", wording: undefined }],
    ["texts.de.legalUrl", { key: "texts.de.legalUrl", wording: "httpsUrl" }],
    ["texts.pt.buttons.0.value", { key: "texts.pt.buttons.0.value", wording: "httpsUrl" }],
    ["texts.fr.launcherLabel", { key: "texts.fr.launcherLabel", wording: undefined }],
    ["texts.it.inputPlaceholder", { key: "texts.it.inputPlaceholder", wording: undefined }],
  ])("shows %s where the editor reads it", (path, target) => {
    expect(appearanceTarget(path)).toEqual(target);
  });

  it.each(["theme", "texts.es.buttons.0.label", "texts.ja.aiNotice", "texts.es.buttons", "radius"])(
    "leaves %s to the form-level notice",
    (path) => {
      expect(appearanceTarget(path)).toBeUndefined();
    },
  );
});
