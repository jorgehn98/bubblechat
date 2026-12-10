// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FileInput } from "../../controls/FileInput";
import { UploadForm } from "./UploadForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

async function mount(onOuterSubmit: () => void) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      // Stands for the dialog, which closes on any submit that reaches it.
      <div onSubmit={onOuterSubmit}>
        <UploadForm url="/api/up?bot=b1" submitLabel="Añadir" pendingLabel="Extrayendo el texto…">
          {/* The real field of the dialog: it has an <output> of its own, which is not the upload's status. */}
          <FileInput id="file" name="file" texts={{ choose: "Elegir archivo", none: "Ningún archivo elegido" }} />
        </UploadForm>
      </div>,
    );
  });
  return host;
}

/** The upload's status line: the last <output> of the form, after the field's own. */
const wait = (host: HTMLElement) => [...host.querySelectorAll("output")].at(-1)?.textContent;

describe("UploadForm", () => {
  it("shows the wait and keeps the dialog open when sent, without cancelling the native post", async () => {
    const dialogSubmit = vi.fn<() => void>();
    const host = await mount(dialogSubmit);
    expect(wait(host)).toBe("");
    expect(host.querySelector("button")?.getAttribute("aria-busy")).toBeNull();

    const submit = new Event("submit", { bubbles: true, cancelable: true });
    await act(async () => {
      host.querySelector("form")?.dispatchEvent(submit);
    });

    expect(submit.defaultPrevented).toBe(false);
    expect(dialogSubmit).not.toHaveBeenCalled();
    expect(wait(host)).toBe("Extrayendo el texto…");
    expect(host.querySelector("button")?.getAttribute("aria-busy")).toBe("true");
  });

  it("is ready again when the page comes back from the browser's cache", async () => {
    const host = await mount(() => {});
    await act(async () => {
      host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(wait(host)).toBe("Extrayendo el texto…");

    await act(async () => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });
    expect(wait(host)).toBe("");
    expect(host.querySelector("button")?.getAttribute("aria-busy")).toBeNull();
  });
});
