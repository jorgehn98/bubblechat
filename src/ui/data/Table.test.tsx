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
    expect(roles("tbody tr > *")).toEqual([null, "title", "side", "hidden"]);
    expect(roles("thead th")).toEqual([null, "title", "side", "hidden"]);
  });

  it("renders the missing mark in total cells whose value is null or absent", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <Table
          caption="Contacts"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          total={{ date: "Total", email: null, delivery: undefined }}
          missingLabel="No data"
        />,
      );
    });
    const cells = [...host.querySelectorAll("tfoot tr > *")];
    expect(cells.map((cell) => cell.textContent)).toEqual(["Total", "—No data", "—No data", "—No data"]);
  });

  it.each<[string, Column<Row>[], string]>([
    ["the phone title, even after an emphasised column", [{ ...columns[0]!, emphasis: true }, columns[1]!], "ana@example.com"],
    ["without one, the emphasised text column", [columns[0]!, { ...columns[2]!, phone: undefined, emphasis: true }], "Sent"],
    ["without either, the first column, past an emphasised figure", [columns[0]!, { ...columns[3]!, phone: undefined, emphasis: true, numeric: true }], "Today"],
  ])("names a row and the total row with %s", async (_rule, chosen, name) => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const total = Object.fromEntries(chosen.map((column) => [column.key, `Total ${column.key}`]));
    await act(async () => {
      root!.render(<Table caption="Contacts" columns={chosen} rows={rows} rowKey={(r) => r.id} total={total} />);
    });
    const headers = (part: string) => [...host!.querySelectorAll(`${part} th[scope="row"]`)].map((cell) => cell.textContent);
    expect(headers("tbody")).toEqual([name]);
    expect(headers("tfoot")).toHaveLength(1);
    expect(host.querySelectorAll("tbody tr > *")).toHaveLength(chosen.length);
  });
});
