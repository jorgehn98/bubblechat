import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { AiCostBreakdown, AiDailyCostsInput, AiDayCost } from "./ai-costs";

// A local stand-in for the ECB's data API. Like the real CDN, it answers 503 to a request whose User-Agent is
// not BubbleChat's, so a test that gets rates has proved the client sends its own. Tests never use the network.

const COLUMNS = [
  "KEY", "FREQ", "CURRENCY", "CURRENCY_DENOM", "EXR_TYPE", "EXR_SUFFIX", "TIME_PERIOD", "OBS_VALUE", "OBS_STATUS", "OBS_CONF",
  "OBS_PRE_BREAK", "OBS_COM", "TIME_FORMAT", "BREAKS", "COLLECTION", "COMPILING_ORG", "DISS_ORG", "DOM_SER_IDS", "PUBL_ECB",
  "PUBL_MU", "PUBL_PUBLIC", "UNIT_INDEX_BASE", "COMPILATION", "COVERAGE", "DECIMALS", "NAT_TITLE", "SOURCE_AGENCY", "SOURCE_PUB",
  "TITLE", "TITLE_COMPL", "UNIT", "UNIT_MULT",
];

const FIXED: Record<string, string> = {
  KEY: "EXR.D.USD.EUR.SP00.A",
  FREQ: "D",
  CURRENCY: "USD",
  CURRENCY_DENOM: "EUR",
  EXR_TYPE: "SP00",
  EXR_SUFFIX: "A",
  OBS_STATUS: "A",
  TIME_FORMAT: "P1D",
  TITLE: "US dollar/Euro ECB reference exchange rate",
  // The real field holds commas, so it is quoted.
  TITLE_COMPL: '"ECB reference exchange rate, US dollar/Euro, 2.15 pm (C.E.T.)"',
  UNIT: "USD",
  UNIT_MULT: "0",
};

/** A CSV in the ECB's shape: the same columns, one row per [day, value]; an empty value is a day without one. */
export function ecbCsv(rows: ReadonlyArray<readonly [string, string]>, columns: readonly string[] = COLUMNS): string {
  const line = (cells: Record<string, string>) => columns.map((name) => cells[name] ?? "").join(",");
  return [
    columns.join(","),
    ...rows.map(([day, value]) => line({ ...FIXED, TIME_PERIOD: day, OBS_VALUE: value })),
  ].join("\n") + "\n";
}

export interface FakeRequest {
  startPeriod: string | null;
  endPeriod: string | null;
  format: string | null;
  userAgent: string | undefined;
  accept: string | undefined;
}

export interface FakeReply {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Takes over the response: for streaming a large body or never finishing one. */
  stream?: (response: ServerResponse) => void;
}

export interface FakeEcb {
  /** What to set `ECB_API_URL` to. */
  url: string;
  requests: FakeRequest[];
  /** What the next requests get; the default is the CSV of `rates`. */
  reply: (handler: ((request: IncomingMessage) => FakeReply) | null) => void;
  /** The days the default answer holds, by day -> value; it serves those inside the requested period. */
  rates: Map<string, string>;
  close(): Promise<void>;
}

const headersOf = (headers: IncomingHttpHeaders) => ({ userAgent: headers["user-agent"], accept: headers.accept });

export async function startFakeEcb(): Promise<FakeEcb> {
  const requests: FakeRequest[] = [];
  const rates = new Map<string, string>();
  let handler: ((request: IncomingMessage) => FakeReply) | undefined;

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push({
      startPeriod: url.searchParams.get("startPeriod"),
      endPeriod: url.searchParams.get("endPeriod"),
      format: url.searchParams.get("format"),
      ...headersOf(request.headers),
    });
    const reply: FakeReply = handler
      ? handler(request)
      : !request.headers["user-agent"]?.startsWith("BubbleChat/")
        ? { status: 503, body: "Service Unavailable" }
        : {
            body: ecbCsv(
              [...rates]
                .filter(([day]) => day >= (url.searchParams.get("startPeriod") ?? "") && day <= (url.searchParams.get("endPeriod") ?? "9"))
                .toSorted(([a], [b]) => a.localeCompare(b)),
            ),
          };
    if (reply.stream) return reply.stream(response);
    response.writeHead(reply.status ?? 200, { "Content-Type": "text/csv", ...reply.headers });
    response.end(reply.body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/service/data/EXR/D.USD.EUR.SP00.A`,
    requests,
    rates,
    reply: (next) => {
      handler = next ?? undefined;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------- AI costs

// A double of `ai-costs.ts` that follows the contract of `models.dailyCostByClient` and `models.costBreakdown`, for
// `vi.mock`. T53: after the rebase it can be replaced by rows seeded in the `mdl_*` tables.

export const fakeAi = {
  days: [] as AiDayCost[],
  breakdowns: new Map<string, AiCostBreakdown>(),
  /** The clients whose breakdown read fails. */
  failing: new Set<string>(),
  /** The daily read fails for everyone. */
  down: false,
  dailyCalls: [] as AiDailyCostsInput[],
  reset() {
    fakeAi.days.length = 0;
    fakeAi.dailyCalls.length = 0;
    fakeAi.breakdowns.clear();
    fakeAi.failing.clear();
    fakeAi.down = false;
  },
  /** One day of one client: reconciled and made with the client's own key unless said otherwise. */
  day(clientId: string, day: string, costUsd: string, over: Partial<AiDayCost> = {}) {
    fakeAi.days.push({ clientId, day, costUsd, reconciled: true, estimateUsd: costUsd, actualUsd: costUsd, pendingCalls: 0, keyMode: "client", ...over });
  },
};

export const aiCostsDouble = {
  async aiDailyCosts(input: AiDailyCostsInput): Promise<AiDayCost[]> {
    const { from, to, clientIds } = input;
    if (clientIds.length > 500 || to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 >= 400) throw new Error("outside the contract");
    fakeAi.dailyCalls.push(input);
    if (fakeAi.down) throw new TypeError("the double was told to fail");
    return fakeAi.days.filter((entry) => clientIds.includes(entry.clientId) && entry.day >= from && entry.day <= to);
  },
  async aiCostBreakdown({ clientId }: { clientId: string; from: string; to: string }): Promise<AiCostBreakdown> {
    if (fakeAi.failing.has(clientId)) throw new TypeError("the double was told to fail");
    return fakeAi.breakdowns.get(clientId) ?? { byBot: [], byModel: [], byPurpose: [] };
  },
};