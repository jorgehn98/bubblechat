import { describe, expect, it } from "vitest";

import { publicOrigin, readFormData, UploadTimeout, uploadVerdict } from "./_upload";

const limits = { publicOrigin: "https://panel.example.com", maxBytes: 1000 };
const request = { origin: "https://panel.example.com", contentLength: "500" };

describe("uploadVerdict", () => {
  it("accepts the panel's own origin and a length within the limit, the limit included", () => {
    expect(uploadVerdict(request, limits)).toBe("ok");
    expect(uploadVerdict({ ...request, contentLength: "1000" }, limits)).toBe("ok");
  });

  it.each([
    ["another origin", { ...request, origin: "https://evil.example.com" }],
    ["the same host on another scheme", { ...request, origin: "http://panel.example.com" }],
    ["the same host on another port", { ...request, origin: "https://panel.example.com:8443" }],
    ["no Origin header", { ...request, origin: null }],
    ["an opaque Origin", { ...request, origin: "null" }],
  ])("forbids %s", (_, input) => {
    expect(uploadVerdict(input, limits)).toBe("forbidden");
  });

  it("forbids everything when the panel has no usable public URL", () => {
    expect(uploadVerdict(request, { ...limits, publicOrigin: undefined })).toBe("forbidden");
  });

  it.each([null, "", "abc", "-1", "1e3", "12.5", " 5", "1".repeat(16)])("asks for a plain decimal length: %j", (contentLength) => {
    expect(uploadVerdict({ ...request, contentLength }, limits)).toBe("length_required");
  });

  it("refuses a declared length over the limit", () => {
    expect(uploadVerdict({ ...request, contentLength: "1001" }, limits)).toBe("too_large");
  });

  it("checks the origin before the length", () => {
    expect(uploadVerdict({ origin: null, contentLength: null }, limits)).toBe("forbidden");
  });
});

describe("publicOrigin", () => {
  it("is the origin of the public URL, without its path", () => {
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: "https://panel.example.com/some/path?x=1" })).toBe("https://panel.example.com");
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
  });

  it.each([undefined, "", "not a url", "data:text/plain,x"])("is undefined for %j", (value) => {
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: value })).toBeUndefined();
  });
});

describe("readFormData", () => {
  it("reads a multipart body that arrives in time", async () => {
    const data = new FormData();
    data.append("file", new File(["hello"], "a.txt"));
    const encoded = new Response(data);
    const req = new Request("http://x/up", { method: "POST", headers: { "content-type": encoded.headers.get("content-type") ?? "" }, body: await encoded.arrayBuffer() });
    const form = await readFormData(req, 5_000);
    expect(await (form.get("file") as File).text()).toBe("hello");
  });

  it("gives up on a body that never ends, and reads no more of the socket", async () => {
    let cancelled = false;
    const never = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('--x\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\n\r\nabc')),
      cancel: () => {
        cancelled = true;
      },
    });
    const req = new Request("http://x/up", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: never, duplex: "half" } as RequestInit);
    const started = Date.now();
    await expect(readFormData(req, 100)).rejects.toBeInstanceOf(UploadTimeout);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(cancelled).toBe(true);
  });

  it("is not a timeout when the body is not a form", async () => {
    const req = new Request("http://x/up", { method: "POST", headers: { "content-type": "text/plain" }, body: "plain" });
    const error = await readFormData(req, 5_000).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UploadTimeout);
  });
});
