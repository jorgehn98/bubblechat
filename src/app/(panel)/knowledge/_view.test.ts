import { describe, expect, it } from "vitest";

import type { DocumentDetail, DocumentSummary } from "@/cores/knowledge";
import { dictionary } from "@/platform/i18n";

import {
  addErrorFromQuery,
  bytesText,
  detailView,
  documentsHref,
  failedFinding,
  canRetry,
  isWorking,
  rowView,
  sizeText,
  uploadUrl,
  usageText,
} from "./_view";

const BOT = "0b6a1f0e-7c1e-4f0e-9d53-2d6f6f1d0a11";
const es = dictionary("es").knowledge;
const en = dictionary("en").knowledge;
const MB = 1024 * 1024;

function summary(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: "d1",
    botId: BOT,
    name: "Guía.pdf",
    type: "pdf",
    status: "ready",
    bytes: 2 * MB,
    pages: 48,
    characters: 61_204,
    chunks: 52,
    errorCode: null,
    replacesId: null,
    stale: false,
    outdated: false,
    createdAt: new Date("2026-12-01T09:00:00"),
    updatedAt: new Date("2026-12-09T10:42:00Z"),
    ...overrides,
  };
}

describe("urls", () => {
  it("names the bot in the page and the upload route", () => {
    expect(documentsHref(BOT)).toBe(`/knowledge?bot=${BOT}`);
    expect(documentsHref(BOT, { add: "file", error: "too_large" })).toBe(`/knowledge?bot=${BOT}&add=file&error=too_large`);
    expect(uploadUrl(BOT)).toBe(`/api/knowledge/documents?bot=${BOT}`);
  });
});

describe("bytesText", () => {
  it.each([
    ["es", 512, "512 B"],
    ["es", 22 * 1024, "22 KB"],
    ["es", Math.round(1.8 * MB), "1,8 MB"],
    ["en", Math.round(1.8 * MB), "1.8 MB"],
    ["en", 20 * MB, "20 MB"],
  ] as const)("%s %i bytes is %s", (locale, bytes, expected) => {
    expect(bytesText(locale, bytes)).toBe(expected);
  });
});

describe("sizeText", () => {
  it("is the pages of a PDF and the bytes of the other types", () => {
    expect(sizeText("es", summary({ pages: 48 }), es)).toBe("48 páginas");
    expect(sizeText("es", summary({ pages: 1 }), es)).toBe("1 página");
    expect(sizeText("en", summary({ pages: 48 }), en)).toBe("48 pages");
    expect(sizeText("es", summary({ type: "md", pages: null, bytes: 22 * 1024 }), es)).toBe("22 KB");
  });

  it("falls back to the bytes of a PDF with no page count, and to the characters of pasted text", () => {
    expect(sizeText("es", summary({ pages: null, bytes: 3 * MB }), es)).toBe("3 MB");
    expect(sizeText("es", summary({ type: "text", pages: null, bytes: null, characters: 14_000 }), es)).toBe("14.000 caracteres");
    expect(sizeText("en", summary({ type: "text", pages: null, bytes: null, characters: 1 }), en)).toBe("1 character");
  });
});

describe("rowView", () => {
  it("leaves the chunks out while the document is processing and when it has none", () => {
    expect(rowView("es", summary({ status: "processing", chunks: 0 }), es).chunks).toBeUndefined();
    expect(rowView("es", summary({ status: "failed", chunks: 0 }), es).chunks).toBeUndefined();
  });

  it("shows the chunks of a ready document and of one being replaced, which still answers", () => {
    expect(rowView("es", summary({ chunks: 12_000 }), es)).toMatchObject({ chunks: "12.000", chunksPhrase: "12.000 trozos" });
    expect(rowView("es", summary({ chunks: 1 }), es).chunksPhrase).toBe("1 trozo");
    expect(rowView("en", summary({ status: "replacing", chunks: 21 }), en).chunks).toBe("21");
  });

  it("links to the document's page and formats the date for the locale", () => {
    const row = rowView("es", summary({ id: "abc" }), es);
    expect(row.href).toBe("/knowledge/documents/abc");
    expect(row.status).toBe("ready");
    expect(row.updated).toContain("10:42 UTC");
    expect(row.updated).toMatch(/dic/);
    expect(rowView("en", summary(), en).updated).toMatch(/Dec/);
  });
});

describe("usageText", () => {
  it("reads the count of documents and chunks, with the locale's separators", () => {
    expect(usageText("es", { documents: 3, chunks: 24_120 }, es)).toBe("3 documentos · 24.120 trozos");
    expect(usageText("en", { documents: 3, chunks: 24_120 }, en)).toBe("3 documents · 24,120 chunks");
    expect(usageText("en", { documents: 1, chunks: 1 }, en)).toBe("1 document · 1 chunk");
  });
});

describe("failedFinding", () => {
  const list = [
    { id: "a", name: "Uno.pdf", status: "ready" as const },
    { id: "b", name: "Dos.pdf", status: "failed" as const },
    { id: "c", name: "Tres.pdf", status: "failed" as const },
  ];

  it("is absent when nothing failed", () => {
    expect(failedFinding("es", 0, list, es)).toBeUndefined();
  });

  it("words the button for one document, and says it opens the first of several", () => {
    expect(failedFinding("es", 1, [list[1]!], es)?.action).toBe("Ver el documento");
    expect(failedFinding("es", 2, list, es)?.action).toBe("Ver el primero");
    expect(failedFinding("en", 2, list, en)?.action).toBe("See the first one");
  });

  it("names the document when it is the only one that failed, and links to it", () => {
    expect(failedFinding("es", 1, [list[0]!, list[1]!], es)).toEqual({
      text: "«Dos.pdf» no se ha podido procesar. Ábrelo para ver el motivo.",
      href: "/knowledge/documents/b",
      action: "Ver el documento",
    });
  });

  it("counts them when several failed and links to the first of the list", () => {
    expect(failedFinding("es", 2, list, es)).toEqual({ text: "2 documentos no se han podido procesar.", href: "/knowledge/documents/b", action: "Ver el primero" });
    expect(failedFinding("en", 2, list, en)?.text).toBe("2 documents could not be processed.");
  });

  it("still says so, with no link, when the failed one is not in the list", () => {
    expect(failedFinding("en", 1, [list[0]!], en)).toEqual({ text: "1 document could not be processed.", href: undefined, action: "See the document" });
  });
});

describe("isWorking", () => {
  it("is true while a document is waiting to be read, processing or being replaced", () => {
    expect(isWorking([{ status: "ready" }, { status: "queued" }])).toBe(true);
    expect(isWorking([{ status: "ready" }, { status: "processing" }])).toBe(true);
    expect(isWorking([{ status: "replacing" }])).toBe(true);
  });

  it("is false when every document is settled", () => {
    expect(isWorking([{ status: "ready" }, { status: "failed" }])).toBe(false);
    expect(isWorking([])).toBe(false);
  });
});

describe("canRetry", () => {
  it("offers a retry for a document that failed to be processed and for a lost job, never for a file that could not be read", () => {
    expect(canRetry({ status: "failed", stale: false, errorCode: "models.call_failed" })).toBe(true);
    expect(canRetry({ status: "processing", stale: true, errorCode: null })).toBe(true);
    expect(canRetry({ status: "failed", stale: false, errorCode: "encrypted" })).toBe(false);
    expect(canRetry({ status: "failed", stale: false, errorCode: "extraction_failed" })).toBe(false);
    expect(canRetry({ status: "queued", stale: false, errorCode: null })).toBe(false);
  });
});

describe("addErrorFromQuery", () => {
  const texts = { generic: "Algo falló", noFile: "Elige un fichero" };

  it("turns a known code of the file form into its error", () => {
    expect(addErrorFromQuery("file", "no_text", texts)).toEqual({ mode: "file", code: "no_text" });
    expect(addErrorFromQuery("file", "extraction_busy", texts)).toEqual({ mode: "file", code: "extraction_busy" });
    expect(addErrorFromQuery("file", "too_many_queued", texts)).toEqual({ mode: "file", code: "too_many_queued" });
  });

  it("words the upload route's own refusal with the generic text", () => {
    expect(addErrorFromQuery("file", "invalid", texts)).toEqual({ mode: "file", message: "Algo falló" });
  });

  it("puts a missing file under the file field", () => {
    expect(addErrorFromQuery("file", "no_file", texts)).toEqual({ mode: "file", fields: { file: "Elige un fichero" } });
  });

  it.each([
    ["an unknown code", "file", "nope"],
    ["an inherited property name", "file", "constructor"],
    ["a prototype key", "file", "__proto__"],
    ["no error", "file", undefined],
    ["a code without the file form", undefined, "no_text"],
    ["a code for another form", "text", "no_text"],
  ])("ignores %s", (_, add, error) => {
    expect(addErrorFromQuery(add, error, texts)).toBeUndefined();
  });
});

const detail = (overrides: Partial<DocumentDetail> = {}): DocumentDetail => ({
  ...summary(),
  warnings: ["tables_lost"],
  embeddingModel: "qwen/qwen3-embedding-8b",
  embeddingDimensions: 1536,
  createdBy: "Ana",
  preview: "Hola mundo",
  ...overrides,
});

describe("detailView", () => {
  it("gives the embedding model to the admin only", () => {
    expect(detailView("es", detail(), true, es).embedding).toBe("qwen/qwen3-embedding-8b · 1536");
    expect(detailView("es", detail(), false, es).embedding).toBeUndefined();
    expect(detailView("es", detail({ embeddingModel: null, embeddingDimensions: null }), true, es).embedding).toBeUndefined();
  });

  it("joins size and pages, counts characters and chunks, and shows how much of the text the preview is", () => {
    const view = detailView("es", detail({ bytes: Math.round(2.3 * MB) }), true, es);
    expect(view.size).toBe("2,3 MB · 48 páginas");
    expect(view.characters).toBe("61.204 caracteres");
    expect(view.chunks).toBe("52 trozos");
    expect(view.preview).toEqual({ text: "Hola mundo", shown: "10", total: "61.204" });
    expect(view.warnings).toEqual(["tables_lost"]);
  });

  it("has no chunks while processing, and no uploader when the name is not known", () => {
    const view = detailView("en", detail({ status: "processing", chunks: 0, createdBy: null, bytes: null, pages: null }), false, en);
    expect(view.chunks).toBeUndefined();
    expect(view.uploadedBy).toBeUndefined();
    expect(detailView("en", detail({ createdBy: "Ana" }), false, en).uploadedBy).toBe("Ana");
    expect(view.size).toBeUndefined();
  });

  it("leaves the size out for a pasted text, which has only characters", () => {
    const view = detailView("es", detail({ type: "text", bytes: null, pages: null, characters: 5332 }), false, es);
    expect([view.size, view.characters]).toEqual([undefined, "5332 caracteres"]);
  });

  it("passes on whether the job was lost, so the page can offer a retry", () => {
    expect(detailView("es", detail({ status: "processing", stale: true }), false, es).stale).toBe(true);
    expect(detailView("es", detail(), false, es).stale).toBe(false);
  });

  it("keeps the error code for the template to explain", () => {
    expect(detailView("es", detail({ status: "failed", errorCode: "models.call_failed" }), false, es).errorCode).toBe("models.call_failed");
    expect(detailView("es", detail(), false, es).errorCode).toBeUndefined();
  });
});
