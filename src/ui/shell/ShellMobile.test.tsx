// @vitest-environment happy-dom
// The phone menu covers the sheet: focus moves into it, the sheet is inert meanwhile and everything is undone on
// close, whichever way it closes. The user menu inside it closes on its own.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { UserMenu } from "../navigation/UserMenu";
import { ShellMobile } from "./ShellMobile";

vi.mock("next/navigation", () => ({ usePathname: () => "/bots" }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement;

const setWidth = (width: number) =>
  (window as unknown as { happyDOM: { setViewport: (size: { width: number }) => void } }).happyDOM.setViewport({ width });

beforeEach(async () => {
  setWidth(390);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ShellMobile
        top={null}
        menu={
          <>
            <a href="#bots" aria-current="page">
              Bots
            </a>
            {/* The person's role, not an ARIA one. */}
            {/* oxlint-disable-next-line jsx-a11y/aria-role */}
            <UserMenu name="Ana" role="Admin">
              <a href="#password">Password</a>
            </UserMenu>
          </>
        }
        tabs={null}
        menuLabel="Menu"
        tabsLabel="Quick links"
        moreLabel="More"
      >
        <main id="main" tabIndex={-1}>
          Sheet
        </main>
      </ShellMobile>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
});

/** The tab bar and a field of the sheet, at the given positions: the bar starts at 784 px, as on a 844 px phone. */
function placeFocusable(options: { fieldBottom: number; inDialog?: boolean }) {
  const bar = host.querySelector("nav")!;
  vi.spyOn(bar, "getBoundingClientRect").mockReturnValue({ top: 784, bottom: 844 } as DOMRect);
  const field = document.createElement("textarea");
  const parent = options.inDialog ? host.appendChild(document.createElement("dialog")) : host.querySelector("main")!;
  parent.append(field);
  vi.spyOn(field, "getBoundingClientRect").mockReturnValue({ top: options.fieldBottom - 110, bottom: options.fieldBottom } as DOMRect);
  const scroll = vi.spyOn(field, "scrollIntoView").mockImplementation(() => {});
  return { field, scroll };
}

it("scrolls a focused field the tab bar covers clear of it, which the browser does not do for one inside the viewport", async () => {
  const { field, scroll } = placeFocusable({ fieldBottom: 824 });
  await act(async () => field.focus());
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});

it("also scrolls a field that ends just above the bar when its focus ring would go under it", async () => {
  const { field, scroll } = placeFocusable({ fieldBottom: 784 });
  field.style.outline = "2px solid";
  field.style.outlineOffset = "2px";
  await act(async () => field.focus());
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});

it("leaves alone a field above the bar, one inside a dialog and every field above the phone width", async () => {
  const above = placeFocusable({ fieldBottom: 700 });
  await act(async () => above.field.focus());
  const dialog = placeFocusable({ fieldBottom: 824, inDialog: true });
  await act(async () => dialog.field.focus());
  setWidth(1024);
  const wide = placeFocusable({ fieldBottom: 824 });
  await act(async () => wide.field.focus());
  for (const { scroll } of [above, dialog, wide]) expect(scroll).not.toHaveBeenCalled();
});

const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;
const more = () => button("More");
const panel = () => host.querySelector<HTMLElement>("[role=group]")!;
const main = () => host.querySelector("main")!;
const press = (element: HTMLElement) =>
  act(async () => {
    element.focus();
    element.click();
  });
const escape = () =>
  act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
const state = () => ({ open: !panel().hidden, inert: main().hasAttribute("inert") });

it("takes focus and makes the sheet inert while open; Escape gives focus back to who opened it", async () => {
  await press(more());
  expect(state()).toEqual({ open: true, inert: true });
  expect(document.activeElement).toBe(panel());

  await escape();
  expect(state()).toEqual({ open: false, inert: false });
  expect(document.activeElement).toBe(more());
});

it("closes on a link, even the current page's", async () => {
  await press(more());
  await press(panel().querySelector<HTMLElement>("a[aria-current]")!);
  expect(state()).toEqual({ open: false, inert: false });
  expect(document.activeElement).toBe(more());
});

it("closes when the window passes 640px, leaving the sheet usable and focused", async () => {
  await press(more());
  await act(async () => setWidth(800));
  expect(state()).toEqual({ open: false, inert: false });
  expect(document.activeElement).toBe(main());
});

it("lets Escape close the user menu alone, and focus leaving it closes it too", async () => {
  await press(more());
  const person = button("Ana");
  await press(person);
  await act(async () => panel().querySelector<HTMLElement>('a[href="#password"]')!.focus());

  await escape();
  expect(person.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(person);
  expect(state().open).toBe(true);

  await press(person);
  await act(async () => panel().querySelector<HTMLElement>("a[aria-current]")!.focus());
  expect(person.getAttribute("aria-expanded")).toBe("false");
});
