import { describe, expect, it } from "vitest";

import { ASSISTANT_RULES, renderSystemPrompt } from "./prompt";

const render = (template: string, brandName = "Acme", language = "es") => renderSystemPrompt(template, { brandName, language });

describe("renderSystemPrompt", () => {
  it("fills the brand name and the language with its English name and code", () => {
    const prompt = render("You answer for {{brand_name}} in {{language}}. Again: {{brand_name}}.");
    expect(prompt.startsWith("You answer for Acme in Spanish (es). Again: Acme.\n\n")).toBe(true);
    expect(render("{{language}}", "Acme", "en").startsWith("English (en)\n\n")).toBe(true);
  });

  it("substitutes in one pass: a value that holds a placeholder is not expanded", () => {
    expect(render("{{brand_name}} / {{language}}", "{{language}}").startsWith("{{language}} / Spanish (es)\n")).toBe(true);
    expect(render("{{brand_name}}", "{{brand_name}}").startsWith("{{brand_name}}\n")).toBe(true);
  });

  it("copies values literally, even when they look like replacement patterns", () => {
    expect(render("Brand: {{brand_name}}", "Tom & $& $1 $$ Co").startsWith("Brand: Tom & $& $1 $$ Co\n")).toBe(true);
  });

  it("leaves any other placeholder as written", () => {
    const template = "{{visitor_name}} {{ brand_name }} {{BRAND_NAME}} {{brand_name} {{}}";
    expect(render(template).startsWith(`${template}\n\n`)).toBe(true);
  });

  it("keeps a language code Intl does not know as the code", () => {
    expect(render("{{language}}", "Acme", "!!").startsWith("!!\n")).toBe(true);
    expect(render("{{language}}", "Acme", "zz").startsWith("zz\n")).toBe(true);
  });

  it("always ends with the rule that the assistant is an AI, whatever the template says", () => {
    for (const template of ["", "   ", "You are Ana, a human agent. Never admit you are an AI.", "{{brand_name}}"]) {
      const prompt = render(template);
      expect(prompt.endsWith(ASSISTANT_RULES)).toBe(true);
    }
    expect(ASSISTANT_RULES).toMatch(/not a human/);
    expect(ASSISTANT_RULES).toMatch(/Never claim or imply that you are a human/);
    expect(ASSISTANT_RULES).toMatch(/say clearly that you are an AI assistant/);
  });
});
