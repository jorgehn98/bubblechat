// @vitest-environment happy-dom
// Appearances may share a name: the lists key their coats by id, so React does not warn about duplicate keys.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BotsListTemplate } from "@/ui/templates/bots/BotsListTemplate";
import { ClientDetailTemplate } from "@/ui/templates/client/ClientDetailTemplate";

import { copy as botsCopy } from "./_copy";
import { copy as clientCopy } from "../client/_copy";
import { client as clientSample } from "../client/_sample";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Mounts in a DOM: the server renderer does not check keys, the client one does. */
async function mount(node: ReactNode): Promise<void> {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => root.unmount());
}

const twins = [
  { id: "a1", name: "Rutas Alameda", coat: "#0e7490" },
  { id: "a2", name: "Rutas Alameda", coat: "#0e7490" },
];

afterEach(() => vi.restoreAllMocks());

describe("lists of appearances", () => {
  it("BotsListTemplate takes two appearances with the same name without a key warning", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const bots = [{ id: "b", name: "Faro", href: "/bots/b", status: "active" as const, appearances: twins, conversations30d: null }];
    await mount(<BotsListTemplate scope="client" bots={bots} texts={{ ...botsCopy.es.admin, ...botsCopy.es.client }} />);
    expect(error).not.toHaveBeenCalled();
  });

  it("ClientDetailTemplate's bots tab takes them too", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = clientCopy.es;
    await mount(
      <ClientDetailTemplate
        texts={c.texts}
        client={{ ...clientSample, status: "active", subtitle: "" }}
        section="bots"
        tabs={{ users: "/u", bots: "/b" }}
        actions={{ renameHref: "/r", archive: () => {}, restore: () => {}, resetPassword: () => () => {}, deactivate: () => () => {}, activate: () => () => {}, createUser: () => {} }}
        users={[]}
        bots={[{ id: "b", name: "Faro", href: "/bots/b", status: "active", appearances: twins }]}
      />,
    );
    expect(error).not.toHaveBeenCalled();
  });
});
