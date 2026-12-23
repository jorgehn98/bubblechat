// @vitest-environment happy-dom
// The Idiomas card as the browser runs it: the default is chosen among the ticked languages, unticking it leaves the
// choice empty (the browser will not send the form until another is chosen), and a refusal keeps what was ticked.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import type { LanguagesState } from "./languages-actions";
import { LanguagesScreen } from "./LanguagesScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = dictionary("es");
const catalogue = (["es", "en", "fr", "pt", "de", "it"] as const).map((code) => ({ code, label: m.common.visitorLanguages[code] }));

let root: Root;
let host: HTMLElement;
let posted: Array<{ languages: string[]; defaultLanguage: string }>;

async function refuse(_previous: LanguagesState, data: FormData): Promise<LanguagesState> {
  const typed = { languages: data.getAll("languages").map(String), defaultLanguage: String(data.get("defaultLanguage")) };
  posted.push(typed);
  return { typed, errors: { defaultLanguage: "Elige otro." } };
}

beforeEach(async () => {
  posted = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<LanguagesScreen catalogue={catalogue} values={{ languages: ["es", "en"], defaultLanguage: "es" }} texts={m.bots.settings.languages} action={refuse} />);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const box = (code: string) => host.querySelector<HTMLInputElement>(`input[name=languages][value=${code}]`)!;
const select = () => host.querySelector<HTMLSelectElement>("select[name=defaultLanguage]")!;
const options = () => [...select().options].map((option) => option.value);
const click = (input: HTMLInputElement) => act(async () => input.click());

describe("the Idiomas card", () => {
  it("offers as default only the ticked languages, and follows the boxes", async () => {
    expect(options()).toEqual(["es", "en"]);
    expect(select().value).toBe("es");
    await click(box("fr"));
    expect(options()).toEqual(["es", "en", "fr"]);
  });

  it("leaves the default empty and required when its box is unticked", async () => {
    await click(box("es"));
    expect(select().value).toBe("");
    expect(select().required).toBe(true);
    expect(options()).toEqual(["", "en"]);
    expect(select().checkValidity()).toBe(false);
  });

  it("keeps what was ticked and shows the error after a refusal", async () => {
    await click(box("de"));
    await act(async () => {
      box("de").closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(posted).toEqual([{ languages: ["es", "en", "de"], defaultLanguage: "es" }]);
    expect(["es", "en", "fr", "pt", "de", "it"].filter((code) => box(code).checked)).toEqual(["es", "en", "de"]);
    expect(host.textContent).toContain("Elige otro.");
    expect(select().getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps what is ticked and not saved yet when the page brings the same stored languages again", async () => {
    await click(box("fr"));
    // Another card of the tab was saved: the page is rendered again, with equal values in a new object.
    await act(async () => {
      root.render(<LanguagesScreen catalogue={catalogue} values={{ languages: ["es", "en"], defaultLanguage: "es" }} texts={m.bots.settings.languages} action={refuse} />);
    });
    expect(box("fr").checked).toBe(true);
    // A stored choice that did change is shown.
    await act(async () => {
      root.render(<LanguagesScreen catalogue={catalogue} values={{ languages: ["es", "de"], defaultLanguage: "de" }} texts={m.bots.settings.languages} action={refuse} />);
    });
    expect(["es", "en", "fr", "de"].filter((code) => box(code).checked)).toEqual(["es", "de"]);
    expect(select().value).toBe("de");
  });
});
