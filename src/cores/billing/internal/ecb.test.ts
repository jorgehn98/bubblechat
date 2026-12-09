import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EcbError, ECB_MAX_BYTES, fetchEcbRates, parseEcbCsv } from "./ecb";
import { ecbCsv, startFakeEcb, type FakeEcb } from "./test-kit";

let ecb: FakeEcb;
const range = { from: "2026-12-01", to: "2026-12-09" };
const get = (options: { baseUrl?: string; timeoutMs?: number } = {}) => fetchEcbRates(range, { baseUrl: ecb.url, ...options });
const failsWith = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(EcbError);
  return (error as EcbError).code;
};

beforeAll(async () => {
  ecb = await startFakeEcb();
});
afterAll(() => ecb.close());
beforeEach(() => {
  ecb.reply(null);
  ecb.requests.length = 0;
  ecb.rates.clear();
});

describe("fetchEcbRates", () => {
  it("asks for the period as CSV with its own User-Agent, and reads the rates oldest first", async () => {
    ecb.rates.set("2026-12-09", "1.088"); // the ECB sometimes sends 3 decimals
    ecb.rates.set("2026-12-08", "1.0846");
    ecb.rates.set("2026-11-30", "1.1"); // outside the period: the fake only serves the requested days
    expect(await get()).toEqual([
      { day: "2026-12-08", usdPerEur: "1.0846" },
      { day: "2026-12-09", usdPerEur: "1.088" },
    ]);
    expect(ecb.requests).toHaveLength(1);
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-12-01", endPeriod: "2026-12-09", format: "csvdata", accept: "text/csv" });
    expect(ecb.requests[0]?.userAgent).toMatch(/^BubbleChat\/\S+$/);
  });

  it("is refused with a 503 by the fake when the User-Agent is not ours, and says http_503", async () => {
    // The control: without BubbleChat's User-Agent the stand-in answers like the ECB's CDN, so the test above is not vacuous.
    ecb.rates.set("2026-12-09", "1.088");
    const plain = await fetch(`${ecb.url}?startPeriod=2026-12-01&endPeriod=2026-12-09`, { headers: { "User-Agent": "curl/8" } });
    expect(plain.status).toBe(503);
    await plain.arrayBuffer();
    ecb.reply(() => ({ status: 503, body: "Service Unavailable" }));
    expect(await failsWith(get())).toBe("http_503");
  });

  it("answers an empty period (the ECB's 404) with its status code", async () => {
    ecb.reply(() => ({ status: 404, body: "No results found" }));
    expect(await failsWith(get())).toBe("http_404");
  });

  it("finds the columns by name, whatever their order or the other columns", async () => {
    ecb.reply(() => ({ body: ecbCsv([["2026-12-09", "1.0846"], ["2026-12-08", "1.09"]], ["OBS_VALUE", "UNIT", "CURRENCY_DENOM", "TIME_PERIOD", "TITLE_COMPL", "CURRENCY", "KEY"]) }));
    expect(await get()).toEqual([
      { day: "2026-12-08", usdPerEur: "1.09" },
      { day: "2026-12-09", usdPerEur: "1.0846" },
    ]);
  });

  it("skips a day with an empty value", async () => {
    ecb.reply(() => ({ body: ecbCsv([["2026-12-08", ""], ["2026-12-09", "1.0846"]]) }));
    expect(await get()).toEqual([{ day: "2026-12-09", usdPerEur: "1.0846" }]);
  });

  it("refuses a body that is not the expected CSV", async () => {
    const bodies = [
      "<html><body>Maintenance</body></html>",
      "",
      "KEY,FREQ,TIME_PERIOD\nEXR.D.USD.EUR.SP00.A,D,2026-12-09\n", // no OBS_VALUE
      "KEY,OBS_VALUE\nEXR.D.USD.EUR.SP00.A,1.0846\n", // no TIME_PERIOD
      ecbCsv([["2026-12-09", "abc"]]),
      ecbCsv([["2026-12-09", "0"]]),
      ecbCsv([["2026-12-09", "0.0000"]]),
      ecbCsv([["2026-12-09", "-1.08"]]),
      ecbCsv([["2026-12-09", "1.08461"]]), // more than 4 decimals
      ecbCsv([["2026-12-09", "1e0"]]),
      ecbCsv([["not-a-day", "1.08"]]),
      ecbCsv([["2026-02-30", "1.08"]]),
      ecbCsv([["2026-12-09", "1.08"]]).replace(",USD,EUR,", ",GBP,EUR,"), // not USD per EUR
      `${ecbCsv([["2026-12-09", "1.08"]])}short,row\n`,
      ecbCsv([["2026-12-05", "1.08"]]), // a Saturday: the ECB does not publish
      ecbCsv([["2026-12-06", "1.08"]]), // a Sunday
      // The pair columns are required, not only checked when present.
      ecbCsv([["2026-12-09", "1.08"]], ["KEY", "TIME_PERIOD", "OBS_VALUE", "CURRENCY_DENOM"]),
      ecbCsv([["2026-12-09", "1.08"]], ["KEY", "TIME_PERIOD", "OBS_VALUE", "CURRENCY"]),
      ecbCsv([["2026-12-09", "1.08"]]).replace(",USD,EUR,", ",USD,GBP,"),
    ];
    for (const body of bodies) {
      ecb.reply(() => ({ body }));
      expect(await failsWith(get())).toBe("unexpected_format");
    }
  });

  it("refuses a rate outside 0.2 to 5 as implausible, and takes the bounds themselves", async () => {
    for (const value of ["0.1999", "5.0001", "0.01", "100", "1080"]) {
      ecb.reply(() => ({ body: ecbCsv([["2026-12-09", value]]) }));
      expect(await failsWith(get())).toBe("implausible_rate");
    }
    ecb.reply(() => ({ body: ecbCsv([["2026-12-08", "0.2"], ["2026-12-09", "5"]]) }));
    expect(await get()).toEqual([
      { day: "2026-12-08", usdPerEur: "0.2" },
      { day: "2026-12-09", usdPerEur: "5" },
    ]);
  });

  it("keeps the first of two rows for one day and ignores days outside the period", () => {
    const body = new TextEncoder().encode(ecbCsv([["2026-12-09", "1.1"], ["2026-12-09", "1.2"], ["2026-11-30", "1.3"], ["2026-12-10", "1.4"]]));
    expect(parseEcbCsv(body, range)).toEqual([{ day: "2026-12-09", usdPerEur: "1.1" }]);
  });

  it("stops reading a body past 64 KB, declared or streamed", async () => {
    // Declared: the answer says how long it is and never finishes, so only the header can refuse it.
    ecb.reply(() => ({
      stream: (response) => {
        response.writeHead(200, { "Content-Type": "text/csv", "Content-Length": String(ECB_MAX_BYTES + 1) });
        response.write("x");
      },
    }));
    const started = performance.now();
    expect(await failsWith(get({ timeoutMs: 5_000 }))).toBe("too_large");
    expect(performance.now() - started).toBeLessThan(2_000);
    // Exactly the cap is not too large: it is read, and refused for what it is.
    ecb.reply(() => ({ body: "x".repeat(ECB_MAX_BYTES) }));
    expect(await failsWith(get())).toBe("unexpected_format");

    ecb.reply(() => ({ body: "x".repeat(ECB_MAX_BYTES + 1) }));
    expect(await failsWith(get())).toBe("too_large");

    // No content-length: the client has to count what arrives, and must not wait for the end of an endless body.
    let sent = 0;
    ecb.reply(() => ({
      stream: (response) => {
        response.writeHead(200, { "Content-Type": "text/csv" });
        const timer = setInterval(() => {
          sent += 16 * 1024;
          if (!response.write("y".repeat(16 * 1024)) && response.destroyed) clearInterval(timer);
        }, 5);
        response.on("close", () => clearInterval(timer));
      },
    }));
    expect(await failsWith(get())).toBe("too_large");
    expect(sent).toBeLessThan(ECB_MAX_BYTES * 20);
  });

  it("does not follow a redirect", async () => {
    const other = await startFakeEcb();
    try {
      other.rates.set("2026-12-09", "1.088");
      ecb.reply(() => ({ status: 302, headers: { Location: other.url } }));
      expect(await failsWith(get())).toBe("redirect");
      expect(other.requests).toHaveLength(0);
    } finally {
      await other.close();
    }
  });

  it("says timeout when the answer does not come, and when its body stalls", async () => {
    ecb.reply(() => ({ stream: () => undefined }));
    expect(await failsWith(get({ timeoutMs: 150 }))).toBe("timeout");
    ecb.reply(() => ({
      stream: (response) => {
        response.writeHead(200, { "Content-Type": "text/csv" });
        response.write("KEY,TIME_PERIOD");
      },
    }));
    expect(await failsWith(get({ timeoutMs: 150 }))).toBe("timeout");
  });

  it("says network when nothing listens, and never puts the address in the error", async () => {
    const error = await get({ baseUrl: "http://127.0.0.1:9/service/data" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EcbError);
    expect((error as EcbError).code).toBe("network");
    expect((error as EcbError).message).toBe("network");
  });
});
