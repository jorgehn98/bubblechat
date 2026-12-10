// @vitest-environment happy-dom
// What was done in the dialog can remove its own trigger (an approved tool loses "Review"): focus must not fall to the body.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { ResultFocus } from "../a11y/ResultFocus";
import { Dialog } from "./Dialog";
import { StatusSlot } from "./StatusSlot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

/** Approving removes the dialog and its trigger; with `notice` the result also says what happened. */
function Review({ notice }: { notice: boolean }) {
  const [approved, setApproved] = useState(false);
  return (
    <main id="main" tabIndex={-1}>
      <ResultFocus result={approved}>
        <section>
          <h2>Tools</h2>
          <StatusSlot>{notice && approved ? "Saved." : undefined}</StatusSlot>
          {!approved && (
            <Dialog trigger={{ label: "Review" }} title="Review the tool" closeLabel="Close">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setApproved(true);
                }}
              >
                <button type="submit">Approve</button>
              </form>
            </Dialog>
          )}
        </section>
      </ResultFocus>
    </main>
  );
}

async function approve(notice: boolean) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Review notice={notice} />));
  const button = (name: string) => [...host!.querySelectorAll("button")].find((b) => b.textContent === name)!;
  button("Review").focus();
  await act(async () => button("Review").click());
  await act(async () => button("Approve").click());
  expect(button("Review")).toBeUndefined();
}

describe("Dialog after its trigger is removed", () => {
  it("moves focus to the heading of the block", async () => {
    await approve(false);
    expect(document.activeElement).toBe(host!.querySelector("section > h2"));
  });

  it("leaves the focus to the message of the result when there is one", async () => {
    await approve(true);
    expect(document.activeElement).toBe(host!.querySelector("[data-result-focus]"));
  });
});
