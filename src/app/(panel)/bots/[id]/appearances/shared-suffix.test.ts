// The editor's warning rule against the core's real list: src/ui cannot import the core, so they meet here.
import { describe, expect, it } from "vitest";

import { SHARED_HOSTING_SUFFIXES } from "@/cores/appearances";
import { coveredSharedSuffix } from "@/ui/templates/appearance/shared-suffix";

const covered = (domain: string) => coveredSharedSuffix(domain, SHARED_HOSTING_SUFFIXES);

describe("coveredSharedSuffix", () => {
  it.each([...SHARED_HOSTING_SUFFIXES])("flags %s itself", (domain) => {
    expect(covered(domain)).toBe(domain);
  });

  it("flags a domain broader than a suffix, naming the suffix it covers", () => {
    expect(covered("railway.app")).toBe("up.railway.app");
  });

  it.each(["me.github.io", "github.io.evil.com", "notgithub.io", "ilway.app", "github.com", "localhost"])("leaves %s alone", (domain) => {
    expect(covered(domain)).toBeUndefined();
  });
});
