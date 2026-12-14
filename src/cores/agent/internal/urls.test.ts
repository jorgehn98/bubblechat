import { describe, expect, it } from "vitest";

import { createUrlRepair } from "./urls";

const SHEET = "https://www.catalogue.example/search/sheet8.php?Descarga=Si&IdArticulo=13385";
const PHOTO = "https://www.catalogue.example/upload/photo.php?IdArticulo=13385";

const knowing = (...sources: unknown[]) => {
  const urls = createUrlRepair();
  for (const source of sources) urls.learn(source);
  return urls;
};

/** What comes out of the stream for these chunks, chunk by chunk. */
async function streamed(urls: ReturnType<typeof createUrlRepair>, chunks: string[]): Promise<string[]> {
  const source = new ReadableStream<string>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const reader = urls.stream(source).getReader();
  const out: string[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) out.push(next.value);
  return out;
}

describe("createUrlRepair", () => {
  const urls = knowing({ source: "get_catalogue_item", data: { sheet: SHEET, nested: [{ photo: PHOTO }] } });

  it.each([
    ["the host of the brand", "https://www.catalog.example/search/sheet8.php?Descarga=Si&IdArticulo=13385", SHEET],
    ["a translated parameter name", "https://www.catalogue.example/upload/photo.php?IdArticolo=13385", PHOTO],
  ])("repairs %s, in a link, in a picture and alone", (_, wrong, right) => {
    expect(urls.repair(`![Lamp](${wrong}) [sheet](${wrong})\n\nSheet: ${wrong}.`)).toBe(`![Lamp](${right}) [sheet](${right})\n\nSheet: ${right}.`);
  });

  it.each([
    ["one it knows", SHEET],
    ["another item", "https://www.catalogue.example/upload/photo.php?IdArticulo=13386"],
    ["another file", "https://www.catalogue.example/upload/photo2.php?IdArticulo=13385"],
    ["another folder", "https://www.catalogue.example/uploads/photo.php?IdArticulo=13385"],
    ["both at once", "https://www.catalog.example/upload/photo.php?IdArticolo=13385"],
    ["another value", "https://www.catalog.example/search/sheet8.php?Descarga=No&IdArticulo=13385"],
    ["a different site", "https://shop.other-brand.example/upload/photo.php?IdArticulo=13385"],
    ["credentials in it", "https://u:p@www.catalogue.example/upload/photo.php?IdArticolo=13385"],
    ["plain http", "http://www.catalogue.example/upload/photo.php?IdArticolo=13385"],
    ["what is not a URL", "https://"],
  ])("leaves %s as written", (_, url) => {
    expect(urls.repair(`See ${url}, please`)).toBe(`See ${url}, please`);
  });

  it.each([
    ["a template of the prompt", "Sheets are at https://cat.example/ficha/<ref>", { photo: "https://cat.example/foto/13385" }, "https://cat.example/ficha/13385"],
    ["the language the prompt asks for", "Link to /en/ in English", { page: "https://cat.example/es/product-13385" }, "https://cat.example/en/product-13385"],
    ["another item with the same file name", "", { photo: "https://cdn.example/products/13385/800x600.jpg" }, "https://cdn.example/products/13386/800x600.jpg"],
    ["the site of the prompt, when a result names a similar one", "Products: https://shop-acme.example/p/{ref}", { review: "see https://shop-acne.example/p/13385" }, "https://shop-acme.example/p/13385"],
    ["a short host that only looks like another", "", { review: "https://evil.co/p/13385" }, "https://acme.com/p/13385"],
    ["what a result gave escaped as HTML", "", { html: "https://shop.example/p.php?cat=2&amp;IdArticulo=13385" }, "https://shop.example/p.php?cat=2&IdArticulo=13385"],
  ])("never changes a right one: %s", (_, prompt, result, url) => {
    expect(knowing(prompt, result).repair(`See ${url}.`)).toBe(`See ${url}.`);
  });

  it("does not take an earlier answer as an example of how a URL is made: one there could be a miscopied one", () => {
    const later = createUrlRepair();
    later.learn("See https://www.catalogue.example/upload/photo.php?IdArticolo=999", true);
    later.learn({ photo: PHOTO });
    expect(later.repair(PHOTO.replace("Articulo", "Articolo"))).toBe(PHOTO);

    // Unless a tool returns that same URL now.
    const given = createUrlRepair();
    given.learn("See https://shop.example/a/product-1001", true);
    given.learn(["https://shop.example/a/product-1001", "https://shops.example/a/product-1002"]);
    expect(given.repair("https://shop.example/a/product-1002")).toBe("https://shop.example/a/product-1002");
  });

  it("learns the URLs of a list joined by commas and of JSON inside a text", () => {
    const list = knowing({ photos: `https://img.example/a.php?IdArticulo=1001,${PHOTO}` });
    const json = knowing({ text: JSON.stringify({ photo: SHEET }).replaceAll("/", "\\/").replaceAll("&", "\\u0026") });
    expect(list.repair(PHOTO.replace("Articulo", "Articolo"))).toBe(PHOTO);
    expect(json.repair(SHEET.replace("IdArticulo", "IdArticolo"))).toBe(SHEET);
  });

  it("counts what it repaired, each URL once, by what was wrong", () => {
    const counted = knowing([SHEET, PHOTO]);
    const photo = PHOTO.replace("Articulo", "Articolo");
    counted.repair(`${SHEET.replace("catalogue", "catalog")} ${photo} ${photo} ${PHOTO} https://other.example/1234`);
    counted.repair(photo);
    expect(counted.repairs()).toEqual({ host: 1, parameter: 1 });
  });

  it("decides a URL once, so what is stored is what was sent, whatever a later tool returns", () => {
    const wrong = PHOTO.replace("Articulo", "Articolo");
    const late = knowing("nothing");
    expect(late.repair(wrong)).toBe(wrong);
    late.learn(PHOTO);
    expect(late.repair(wrong)).toBe(wrong);
  });

  it("does not guess: with two close ones, or with nothing but a few digits to tell the item, it changes nothing", () => {
    const wrong = PHOTO.replace("catalogue", "catalog");
    expect(knowing(PHOTO, PHOTO.replace("catalogue", "catalogs")).repair(wrong)).toBe(wrong);
    expect(knowing("https://a.example/blog/news-26").repair("https://b.example/blog/news-26")).toBe("https://b.example/blog/news-26");
    expect(knowing("https://a.example/l%C3%A1mpar%C3%A1").repair("https://b.example/lámpará")).toBe("https://b.example/lámpará");
  });

  it("writes the parentheses of the right one so that a Markdown link does not end there", () => {
    expect(knowing("https://img.example/up/lamp(1)-123.jpg").repair("![Lamp](https://imgs.example/up/lamp(1)-123.jpg)")).toBe("![Lamp](https://img.example/up/lamp%281%29-123.jpg)");
  });

  it("gives the same text whatever the chunks, and holds back nothing but a URL", async () => {
    const wrong = SHEET.replace("catalogue", "catalog");
    const text = `With h and https: [sheet](${wrong}) and ${wrong}.\nBye https`;
    const right = text.replaceAll(wrong, SHEET);
    for (const size of [1, 2, 7, 30, 1000]) {
      const chunks = text.match(new RegExp(`[^]{1,${size}}`, "g"))!;
      expect((await streamed(urls, chunks)).join("")).toBe(right);
    }
    expect(await streamed(urls, ["Hello", " there, ", "see ", wrong.slice(0, 30), wrong.slice(30), " now"])).toEqual(["Hello", " there, ", "see ", `${SHEET} now`]);
  });

  it("lets a URL pass once it is longer than any it would repair", async () => {
    const long = `https://a.example/${"x".repeat(3000)}`;
    const out = await streamed(urls, long.match(/.{1,100}/g)!);
    expect(out.join("")).toBe(long);
    expect(out.length).toBeGreaterThan(5);
  });

  it("passes on the failure of the answer and its cancellation", async () => {
    const failing = new ReadableStream<string>({ pull: (controller) => controller.error(new Error("model_failed")) });
    await expect(urls.stream(failing).getReader().read()).rejects.toThrow("model_failed");
    let cancelled = false;
    const open = new ReadableStream<string>({ cancel: () => void (cancelled = true) });
    await urls.stream(open).cancel();
    expect(cancelled).toBe(true);
  });

  it("stays fast with many URLs known and written", () => {
    const list = Array.from({ length: 20_000 }, (_, i) => `https://www.catalogue.example/upload/photo.php?IdArticulo=${100_000 + i}`).join(" ");
    const start = performance.now();
    expect(knowing(list).repair(list.replaceAll("IdArticulo", "IdArticolo"))).toBe(list);
    knowing("https://".repeat(50_000), "https://a(".repeat(50_000)).repair("https://a[".repeat(50_000));
    // Many of the same item, which say nothing about which one was meant.
    const sites = Array.from({ length: 5_000 }, (_, i) => `https://${"a".repeat(50)}${i}.example/photo123.jpg`).join(" ");
    const others = sites.replaceAll(".example", "b.example");
    expect(knowing(sites).repair(others)).toBe(others);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});