// @vitest-environment happy-dom
// Confirming usually removes the trigger's own row: focus must land near it, not on the body.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

/** Two rows in a titled block (or none): confirming removes its row, as a revalidated page would. */
function Rows({ titled }: { titled: boolean }) {
  const [rows, setRows] = useState(["ana", "bea"]);
  return (
    <main id="main" tabIndex={-1}>
      <section>
        {titled && <h2>People</h2>}
        <ul>
          {rows.map((row) => (
            <li key={row}>
              <ConfirmDialog
                trigger={{ label: `Delete ${row}` }}
                title="Delete this person?"
                description="It cannot be undone."
                confirmLabel="Delete"
                cancelLabel="Cancel"
                onConfirm={() => setRows((all) => all.filter((other) => other !== row))}
              />
            </li>
          ))}
        </ul>
      </section>
      <button type="button">Elsewhere</button>
    </main>
  );
}

async function confirmFirstRow(titled: boolean) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Rows titled={titled} />));
  const button = (name: string) => [...host!.querySelectorAll("button")].find((b) => b.textContent === name)!;
  await act(async () => button("Delete ana").click());
  await act(async () => button("Delete").click());
  expect(button("Delete ana")).toBeUndefined();
}

describe("ConfirmDialog after its row is removed", () => {
  it("moves focus to the heading of the block, not to the title of another row's dialog", async () => {
    await confirmFirstRow(true);
    expect(document.activeElement).toBe(host!.querySelector("section > h2"));
  });

  it("moves focus to the main region when the block has no heading", async () => {
    await confirmFirstRow(false);
    expect(document.activeElement).toBe(host!.querySelector("main"));
  });
});
