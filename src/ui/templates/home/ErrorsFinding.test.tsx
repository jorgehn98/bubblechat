import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ErrorsFinding } from "./ErrorsFinding";

const props = { label: "Lo que falla hoy", text: "7 errores en las últimas 24 h", action: "Ver en Actividad", href: "/activity?level=error" };

describe("ErrorsFinding", () => {
  it("says the count and links to the events filtered by error", () => {
    const out = renderToStaticMarkup(<ErrorsFinding {...props} count={7} />);
    expect(out).toContain("7 errores en las últimas 24 h");
    expect(out).toContain('href="/activity?level=error"');
  });

  it("renders nothing when there are no errors", () => {
    expect(renderToStaticMarkup(<ErrorsFinding {...props} count={0} />)).toBe("");
  });
});
