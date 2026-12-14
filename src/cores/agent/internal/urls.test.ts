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
    ["a misspelt folder", "https://www.catalogue.example/uploads/photo.php?IdArticulo=13385", PHOTO],
  ])("repairs %s, in a link, in a picture and alone", (_, wrong, right) => {
    expect(urls.repair(`![Lamp](${wrong}) [sheet](${wrong})\n\nSheet: ${wrong}.`)).toBe(`![Lamp](${right}) [sheet](${right})\n\nSheet: ${right}.`);
  });

  it.each([
    ["one it knows", SHEET],
    ["another item", "https://www.catalogue.example/upload/photo.php?IdArticulo=13386"],
    ["another file", "https://www.catalogue.example/upload/photo2.php?IdArticulo=13385"],
    ["another value", "https://www.catalog.example/search/sheet8.php?Descarga=No&IdArticulo=13385"],
    ["a different site", "https://shop.other-brand.example/upload/photo.php?IdArticulo=13385"],
    ["credentials in it", "https://u:p@www.catalogue.example/upload/photo.php?IdArticolo=13385"],
    ["plain http", "http://www.catalogue.example/upload/photo.php?IdArticolo=13385"],
    ["what is not a URL", "https://"],
  ])("leaves %s as written", (_, url) => {
    expect(urls.repair(`See ${url}, please`)).toBe(`See ${url}, please`);
  });

  it("does not guess: with two close ones, or with nothing but a few digits to tell the item, it changes nothing", () => {
    const wrong = "https://www.catalogue.example/upload/photo.php?IdArticolo=13385";
    expect(knowing(PHOTO, PHOTO.replace("www.", "img.")).repair(wrong)).toBe(wrong);
    expect(knowing("https://a.example/blog/news-26").repair("https://b.example/blog/news-26")).toBe("https://b.example/blog/news-26");
    expect(knowing("https://a.example/l%C3%A1mpar%C3%A1").repair("https://b.example/lámpará")).toBe("https://b.example/lámpará");
  });

  it("writes the parentheses of the right one so that a Markdown link does not end there", () => {
    expect(knowing("https://img.example/up/lamp(1)-123.jpg").repair("![Lamp](https://img.example/ups/lamp(1)-123.jpg)")).toBe("![Lamp](https://img.example/up/lamp%281%29-123.jpg)");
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
    expect(performance.now() - start).toBeLessThan(5000);
  });
});