// The API tab of a client: both endpoints, distinct copy labels, the guide, and the key only when the screen hands it over.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { INGEST_GUIDE_URL } from "@/app/(panel)/clients/[id]/_ingest";
import { dictionary } from "@/platform/i18n";
import { IngestTab } from "@/ui/templates/client/IngestTab";

import { noop } from "../../_actions";
import { ingestSample } from "./_sample";

const texts = dictionary("es").clients.ingest;
const actions = { create: noop, regenerate: noop, revoke: noop };

describe("IngestTab", () => {
  it("shows both endpoints, their copy buttons and the guide, without the key on an active state", () => {
    const out = renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...ingestSample("es", "ingest-active")} />);
    expect(out).toContain("https://chat.example.com/api/ingest/documents");
    expect(out).toContain("https://chat.example.com/api/ingest/catalogue");
    expect(out).toContain(texts.copyDocumentsUrl);
    expect(out).toContain(texts.copyCatalogueUrl);
    expect(out).toContain(INGEST_GUIDE_URL);
    expect(out).toContain("bcing_q7Tz2m…");
    expect(out).toContain(texts.regenerate.trigger);
    expect(out).toContain(texts.revoke.trigger);
  });

  it("shows the key only right after it was created, and warns while the client is archived", () => {
    const created = ingestSample("es", "ingest-created");
    expect(renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...created} />)).toContain(created.newKey);
    const active = renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...ingestSample("es", "ingest-active")} />);
    expect(active).not.toContain(created.newKey);
    expect(renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...ingestSample("es", "ingest-none")} />)).toContain(texts.none);
    expect(renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...ingestSample("es", "ingest-revoked")} />)).toContain(texts.revokedNote);
    const archived = { ...ingestSample("es", "ingest-active"), clientActive: false };
    expect(renderToStaticMarkup(<IngestTab texts={texts} actions={actions} {...archived} />)).toContain(texts.archived);
  });
});
