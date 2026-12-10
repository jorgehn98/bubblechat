// Which Railway projects and services a client may be linked to, and when a price is the instance's.
import { describe, expect, it } from "vitest";

import { pricingUsesDefault, projectAvailability } from "./spend";
import type { RailwayProjectOption } from "./spend";

const own = { clientName: "Ciclos Alameda", own: true };
const other = { clientName: "Talleres Orbe (muestra)", own: false };
const project = (whole: RailwayProjectOption["link"], services: Array<RailwayProjectOption["services"][number]["link"]>): RailwayProjectOption => ({
  id: "p",
  name: "web",
  link: whole,
  services: services.map((held, i) => ({ id: "s" + i, name: "svc" + i, link: held })),
});

describe("projectAvailability", () => {
  it("leaves a free project and its services open", () => {
    const a = projectAvailability(project(null, [null, null]));
    expect(a.project).toEqual({ checked: false, disabled: false, heldBy: [] });
    expect(a.services.every((s) => !s.disabled && !s.checked)).toBe(true);
  });

  it("locks the project and every service when another client holds it whole", () => {
    const a = projectAvailability(project(other, [null, null]));
    expect(a.project).toEqual({ checked: false, disabled: true, heldBy: ["Talleres Orbe (muestra)"] });
    expect(a.services.map((s) => s.disabled)).toEqual([true, true]);
  });

  it("locks only the service another client holds, and with it the whole project", () => {
    const a = projectAvailability(project(null, [null, other]));
    expect(a.services.map((s) => s.disabled)).toEqual([false, true]);
    expect(a.project).toEqual({ checked: false, disabled: true, heldBy: ["Talleres Orbe (muestra)"] });
  });

  it("names each other client once", () => {
    const a = projectAvailability(project(null, [other, other]));
    expect(a.project.heldBy).toEqual(["Talleres Orbe (muestra)"]);
  });

  it("keeps the client's own links ticked and editable", () => {
    const whole = projectAvailability(project(own, [null]));
    expect(whole.project).toEqual({ checked: true, disabled: false, heldBy: [] });
    const single = projectAvailability(project(null, [own, null]));
    expect(single.services.map((s) => [s.checked, s.disabled])).toEqual([
      [true, false],
      [false, false],
    ]);
    expect(single.project.disabled).toBe(false);
  });
});

describe("pricingUsesDefault", () => {
  it.each([
    ["", true],
    ["   ", true],
    ["0", false],
    ["100.00", false],
  ])("%j -> %s", (value, expected) => {
    expect(pricingUsesDefault(value)).toBe(expected);
  });
});
