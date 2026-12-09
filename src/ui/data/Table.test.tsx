// @vitest-environment happy-dom
// The role a column has on a phone travels with each of its cells, so a stylesheet can pick it by attribute.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { Table, type Column } from "./Table";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; date: string; email: string; delivery: string };
const columns: Column<Row>[] = [
  { key: "date", header: "Date", render: (r) => r.date },
  { key: "email", header: "Email", phone: "title", render: (r) => r.email },
  { key: "delivery", header: "Delivery", phone: "side", render: (r) => r.delivery },
  { key: "note", header: "Note", phone: "hidden", render: () => "x" },
];
const rows: Row[] = [{ id: "1", date: "Today", email: "ana@example.com", delivery: "Sent" }];

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

describe("Table", () => {
  it("marks each cell with the phone role of its column, and leaves the cells of a column without one unmarked", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Table caption="Contacts" columns={columns} rows={rows} rowKey={(r) => r.id} />);
    });
    const roles = (selector: string) => [...host!.querySelectorAll(selector)].map((cell) => cell.getAttribute("data-phone"));
    expect(roles("tbody td")).toEqual([null, "title", "side", "hidden"]);
    expect(roles("thead th")).toEqual([null, "title", "side", "hidden"]);
  });
});
