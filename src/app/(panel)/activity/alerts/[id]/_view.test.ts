import { describe, expect, it } from "vitest";

import { executionLink } from "./_view";

describe("executionLink", () => {
  it("links an http or https URL and shows the host it goes to", () => {
    expect(executionLink("https://n8n.example.com/workflow/12/executions/345")).toEqual({
      href: "https://n8n.example.com/workflow/12/executions/345",
      host: "n8n.example.com",
    });
    expect(executionLink("http://n8n.internal:5678/x")).toEqual({ href: "http://n8n.internal:5678/x", host: "n8n.internal:5678" });
  });

  it("shows the real host of a URL whose text names another one", () => {
    expect(executionLink("https://n8n.example.com@evil.example/run")).toMatchObject({ host: "evil.example" });
  });

  it("leaves any other scheme, or what is not a URL, as text", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "n8n.example.com/run", "https://"]) {
      expect(executionLink(url)).toEqual({ text: url });
    }
  });

  it("shows nothing for an alert without a URL", () => {
    expect(executionLink(null)).toBeNull();
  });
});