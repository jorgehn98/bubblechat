// @vitest-environment happy-dom
// A refused save of the columns reopens the dialog: the keyboard must land on the field to correct.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { ColumnsDialog } from "@/ui/templates/catalogue/ColumnsDialog";

import { columnsInput } from "./_form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const texts = dictionary("es").catalogue.texts.columns;
const columns = [
  { key: "ref", label: "Ref", agentVisible: true, searchable: true, inList: true },
  { key: "name", label: "Nombre", agentVisible: true, searchable: true, inList: true, role: "name" as const },
  { key: "pvp", label: "PVP", agentVisible: true, searchable: false, inList: false },
  { key: "coste", label: "Coste", agentVisible: false, searchable: false, inList: false },
];

const dialog = (openKey?: number, errors?: Record<string, string>, roles?: Record<string, string>) => (
  <ColumnsDialog columns={columns} refKey="ref" form={{ action: () => undefined, openKey, errors, roles }} texts={texts} />
);

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

describe("ColumnsDialog after a refused save", () => {
  it("opens with the focus on the first invalid field", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(dialog()));
    await act(async () => root!.render(dialog(1, { name: "Demasiado largo." })));
    expect(host.querySelector("dialog")!.open).toBe(true);
    expect(document.activeElement).toBe(host.querySelector('input[name="label.name"]'));
  });

  it("shows the roles as they were submitted, the conflict included, and keeps them as the defaults a reset goes back to", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(dialog()));
    await act(async () => root!.render(dialog(1, { name: texts.roles.duplicate }, { name: "name", price: "", category: "name" })));
    const select = (role: string) => host!.querySelector<HTMLSelectElement>(`select[name="role.${role}"]`)!;
    expect([select("name").value, select("price").value, select("category").value]).toEqual(["name", "", "name"]);
    // React resets the form after its action, and a browser then selects each select's default option (happy-dom does not).
    const defaults = (role: string) => [...select(role).options].filter((option) => option.defaultSelected).map((option) => option.value);
    expect([defaults("name"), defaults("category")]).toEqual([["name"], ["name"]]);
  });
});

describe("ColumnsDialog roles and listed columns", () => {
  it("shows which columns are listed and which hold each role, with the reference listed and never a role", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(dialog()));
    const listed = [...host.querySelectorAll<HTMLInputElement>('input[name="inList"]')].map((box) => [box.value, box.checked, box.disabled]);
    expect(listed).toEqual([
      ["ref", true, true],
      ["name", true, false],
      ["pvp", false, false],
      ["coste", false, false],
    ]);
    const select = (role: string) => host!.querySelector<HTMLSelectElement>(`select[name="role.${role}"]`)!;
    expect(select("name").value).toBe("name");
    expect(select("price").value).toBe("");
    // A column hidden from the agent is not offered: a role on it would do nothing.
    expect([...select("price").options].map((option) => option.value)).toEqual(["", "name", "pvp"]);
    // Each select has its visible label.
    expect(host.querySelector(`label[for="${select("category").id}"]`)?.textContent).toBe(texts.roles.category);
  });

  it("keeps the role of a column hidden from the agent, offered as hidden only where it is chosen", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const hidden = columns.map((column) => (column.key === "coste" ? { ...column, role: "price" as const } : column));
    await act(async () => root!.render(<ColumnsDialog columns={hidden} refKey="ref" form={{ action: () => undefined }} texts={texts} />));
    const saved = columnsInput(new FormData(host.querySelector("form")!), "ref");
    expect(saved.columns.find(({ key }) => key === "coste")).toMatchObject({ agentVisible: false, role: "price" });
    const options = (role: string) => [...host!.querySelector<HTMLSelectElement>(`select[name="role.${role}"]`)!.options].map((option) => option.text);
    expect(options("price")).toEqual(["Ninguna", "Nombre", "PVP", "Coste (oculta al agente)"]);
    expect(options("category")).toEqual(["Ninguna", "Nombre", "PVP"]);
  });
});
