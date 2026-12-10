import { describe, expect, it } from "vitest";

import { fill } from "./fill";

describe("fill", () => {
  it("replaces every placeholder, repeated ones included", () => {
    expect(fill("¿Archivar {name}? {name} no podrá entrar.", { name: "Ciclos Alameda" })).toBe(
      "¿Archivar Ciclos Alameda? Ciclos Alameda no podrá entrar.",
    );
  });

  it("inserts values literally, without interpreting replacement patterns", () => {
    expect(fill("Contraseña de {email}:", { email: "$&$1@example.com" })).toBe("Contraseña de $&$1@example.com:");
  });

  it("leaves unknown placeholders visible and ignores inherited keys", () => {
    expect(fill("{name} · {toString}", {})).toBe("{name} · {toString}");
  });
});
