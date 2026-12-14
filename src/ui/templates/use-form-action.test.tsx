// @vitest-environment happy-dom
// A form action with no answer (the network, a restart, an upgrade of the panel): the form stays with what was typed,
// and a notice says what is known of the change.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

import { UnansweredNotice } from "../feedback/UnansweredNotice";
import { ActionForm } from "./ActionForm";
import { useAttempts } from "./attempts";
import { unanswered, unansweredReason, useFormAction } from "./use-form-action";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const installed = (path: string) => readFileSync(createRequire(import.meta.url).resolve(`next/dist/${path}`), "utf8");

const texts = { connection: "Connection lost.", outdated: "Panel upgraded." };
type State = { saved?: string };

let root: Root;
let host: HTMLElement;
let answer: (typed: string) => Promise<State>;

// happy-dom's form.reset() does not fire the cancelable `reset` event, as browsers do.
const resetOfHappyDom = HTMLFormElement.prototype.reset;
function resetLikeABrowser(this: HTMLFormElement): void {
  if (this.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }))) resetOfHappyDom.call(this);
}

// As the panel's dialogs: opened by a button, closed when their form is sent.
const openModal = (dialog: HTMLDialogElement | null) => {
  if (dialog !== null && !dialog.open) dialog.showModal();
};

function Screen({ modal = false }: { modal?: boolean }) {
  const [state, dispatch] = useFormAction<State, FormData>((_previous, data) => answer(String(data.get("prompt"))), {});
  // As the panel's screens do: a result mounts the fields again with what it carries.
  const [attempt] = useAttempts(state);
  const form = (
    <form action={dispatch}>
      <textarea key={attempt} name="prompt" defaultValue={state.saved ?? "stored"} />
      <button type="submit">Save</button>
    </form>
  );
  return (
    <>
      {modal ? (
        <dialog ref={openModal} onSubmit={(event) => event.currentTarget.close()}>
          {form}
        </dialog>
      ) : (
        form
      )}
      <UnansweredNotice texts={texts} closeLabel="Close" />
    </>
  );
}

const field = () => host.querySelector("textarea")!;
const alert = () => host.querySelector("[role=alert]")!;
const submit = () =>
  act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const send = (id: string) => act(async () => void host.querySelector(`#${id}`)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const type = (value: string) => {
  field().value = value;
};

beforeEach(() => {
  HTMLFormElement.prototype.reset = resetLikeABrowser;
  vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  HTMLFormElement.prototype.reset = resetOfHappyDom;
  act(() => {
    unanswered.dismiss();
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
});

describe("useFormAction", () => {
  it("keeps what was typed when the network fails, says so, and saves it on the next try", async () => {
    await act(async () => root.render(<Screen />));
    expect(alert().textContent).toBe("");
    type("a long prompt");
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    await submit();
    expect(field().value).toBe("a long prompt");
    expect(alert().textContent).toContain("Connection lost.");

    answer = async (typed) => ({ saved: `${typed}, saved` });
    await submit();
    expect(field().value).toBe("a long prompt, saved");
    expect(alert().textContent).toBe("");
  });

  it("lets React reset the form again after that: only the reset of the failed try is cancelled", async () => {
    await act(async () => root.render(<Screen />));
    type("typed");
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    await submit();
    act(() => host.querySelector("form")!.reset());
    expect(field().value).toBe("stored");
  });

  it("says that nothing was done when the server has another version", async () => {
    await act(async () => root.render(<Screen />));
    type("typed");
    answer = () => Promise.reject(new UnrecognizedActionError("not found"));
    await submit();
    expect(field().value).toBe("typed");
    expect(alert().textContent).toContain("Panel upgraded.");
  });

  it("opens again the dialog that its form closed, with what was typed and the notice inside, as what is outside cannot be reached", async () => {
    await act(async () => root.render(<Screen modal />));
    type("typed");
    answer = () => Promise.reject(new TypeError("Load failed"));
    await submit();
    expect(host.querySelector("dialog")!.open).toBe(true);
    expect(field().value).toBe("typed");
    expect(host.querySelector("dialog [role=alert]")?.textContent).toContain("Connection lost.");
    await act(async () => host.querySelector<HTMLButtonElement>("[role=alert] button")!.click());
    expect(alert().textContent).toBe("");

    // An answer leaves it closed, as ever.
    answer = async () => ({ saved: "done" });
    await submit();
    expect(host.querySelector("dialog")!.open).toBe(false);
  });
  it("does not tell the form of a reset that did not happen: some clear state of their own in onReset", async () => {
    const onReset = vi.fn<() => void>();
    function Listening() {
      const [, dispatch] = useFormAction<State, FormData>(() => answer(""), {});
      return <form action={dispatch} onReset={onReset} />;
    }
    await act(async () => root.render(<Listening />));
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    await submit();
    expect(onReset).not.toHaveBeenCalled();
    answer = async () => ({});
    await submit();
    expect(onReset).toHaveBeenCalled();
  });

  it("knows the form of an action that waited for the one before it", async () => {
    let finishFirst!: () => void;
    const answers = [() => new Promise<State>((resolve) => (finishFirst = () => resolve({}))), () => Promise.reject(new TypeError("Failed to fetch"))];
    function TwoForms() {
      // Not mounted again by the first result, as the panel's screens with several forms do not.
      const [, dispatch] = useFormAction<State, FormData>(() => answers.shift()!(), {});
      return (
        <>
          <form id="pause" action={dispatch} />
          <form id="save" action={dispatch}>
            <textarea name="prompt" defaultValue="stored" />
          </form>
        </>
      );
    }
    await act(async () => root.render(<TwoForms />));
    await send("pause");
    type("typed");
    await send("save");
    // Long enough for the note of the form being sent to be gone.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    await act(async () => finishFirst());
    expect(field().value).toBe("typed");
  });

  it("covers an action with no state of its own, through ActionForm", async () => {
    await act(async () =>
      root.render(
        <>
          <ActionForm action={() => Promise.reject(new TypeError("Failed to fetch"))}>
            <textarea name="prompt" defaultValue="stored" />
          </ActionForm>
          <UnansweredNotice texts={texts} closeLabel="Close" />
        </>,
      ),
    );
    type("typed");
    await submit();
    expect(field().value).toBe("typed");
    expect(alert().textContent).toContain("Connection lost.");
  });
});

describe("unansweredReason", () => {
  it("leaves to the error screen what the action threw, redirects included, and bugs", () => {
    expect(unansweredReason(Object.assign(new Error("An error occurred in the Server Components render."), { digest: "123" }))).toBeNull();
    expect(unansweredReason(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/bots;307;" }))).toBeNull();
    expect(unansweredReason(new Error("boom"))).toBeNull();
    expect(unansweredReason("boom")).toBeNull();
  });

  it("knows how the installed Next.js and React word a lost answer", () => {
    expect(installed("client/components/router-reducer/reducers/server-action-reducer.js")).toContain("'An unexpected response was received from the server.'");
    const client = "compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-client.browser";
    expect(installed(`${client}.production.js`)).toMatch(/reportGlobalError\(\w+, Error\(formatProdErrorMessage\(412\)\)\)/);
    expect(installed(`${client}.production.js`)).toContain('"Minified React error #" +');
    expect(installed(`${client}.development.js`)).toContain('Error("Connection closed.")');
    for (const message of ["An unexpected response was received from the server.", "Connection closed.", "Minified React error #412; visit https://react.dev/errors/412"]) {
      expect(unansweredReason(new Error(message))).toBe("connection");
    }
    expect(unansweredReason(new Error("Minified React error #418; visit https://react.dev/errors/418"))).toBeNull();
  });
});
