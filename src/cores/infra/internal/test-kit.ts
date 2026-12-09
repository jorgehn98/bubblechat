import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A local stand-in for Railway's GraphQL API, for the tests of the infra core: it checks the bearer, answers the
 * two queries the core makes (the projects, page by page, and the usage of one day) from what the test programs,
 * and can answer a 429, an arbitrary body or a token-echoing server. No test reaches the real API.
 */

export interface FakeProject {
  id: string;
  name: string;
  deletedAt?: string | null;
  services?: Array<{ id: string; name: string; deletedAt?: string | null }>;
}

export interface FakeUsage {
  measurement: string;
  value: number;
  projectId: string | null;
  serviceId: string | null;
}

export interface FakeRequest {
  authorization: string | undefined;
  operation: "projects" | "usage" | "other";
  variables: Record<string, unknown>;
}

export interface FakeAnswer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface FakeRailway {
  /** What to set `RAILWAY_API_URL` to. */
  url: string;
  /** The only token the server accepts. */
  token: string;
  requests: FakeRequest[];
  /** The projects the workspace has; the list is read on each request. */
  projects: FakeProject[];
  /** The usage rows of each UTC day (`YYYY-MM-DD`); a day not set has none. */
  usage: Map<string, FakeUsage[]>;
  /** The days the usage was asked for, in order. */
  usageDays(): string[];
  /**
   * Replaces the answer of the next `times` requests (or all, until reset) that pass the bearer check. A function
   * may be async and may return undefined to leave that request to the default answer.
   */
  answer(answer: FakeAnswer | ((request: FakeRequest) => FakeAnswer | undefined | Promise<FakeAnswer | undefined>), times?: number): void;
  /** Repeats the token of each request in every body, success or error, the way a server that echoes its input would. */
  echoToken: boolean;
  /** Forgets requests, projects, usage, answers and the echo. */
  reset(): void;
  close(): Promise<void>;
}

export const fakeToken = () => `rw-${randomBytes(18).toString("hex")}`;

export async function startFakeRailway(): Promise<FakeRailway> {
  const token = fakeToken();
  const requests: FakeRequest[] = [];
  const projects: FakeProject[] = [];
  const usage = new Map<string, FakeUsage[]>();
  const options = { echoToken: false };
  let override: { answer: FakeAnswer | ((request: FakeRequest) => FakeAnswer | undefined | Promise<FakeAnswer | undefined>); times: number } | undefined;

  function route(request: FakeRequest): FakeAnswer {
    const { variables } = request;
    if (request.operation === "projects") {
      const first = Number(variables.first ?? 100);
      const offset = Number(variables.after ?? 0);
      const page = projects.slice(offset, offset + first);
      const next = offset + page.length;
      return {
        body: {
          data: {
            projects: {
              edges: page.map((project) => ({
                node: {
                  id: project.id,
                  name: project.name,
                  deletedAt: project.deletedAt ?? null,
                  services: { edges: (project.services ?? []).map((service) => ({ node: { deletedAt: null, ...service } })) },
                },
              })),
              pageInfo: { hasNextPage: next < projects.length, endCursor: String(next) },
            },
          },
        },
      };
    }
    if (request.operation === "usage") {
      const day = String(variables.startDate).slice(0, 10);
      const rows = usage.get(day) ?? [];
      return { body: { data: { usage: rows.map((row) => ({ measurement: row.measurement, value: row.value, tags: { projectId: row.projectId, serviceId: row.serviceId } })) } } };
    }
    return { status: 400, body: { errors: [{ message: "unknown operation" }] } };
  }

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { query: string; variables?: Record<string, unknown> };
    const operation = raw.query.startsWith("query Projects") ? "projects" : raw.query.startsWith("query Usage") ? "usage" : "other";
    const request: FakeRequest = { authorization: req.headers.authorization, operation, variables: raw.variables ?? {} };
    requests.push(request);

    let answer: FakeAnswer;
    if (request.authorization !== `Bearer ${token}`) {
      // Railway answers a denied token with a 200 and an error, not with a 401.
      answer = { body: { errors: [{ message: "Not Authorized", extensions: { code: "INTERNAL_SERVER_ERROR" } }], data: null } };
    } else if (override && override.times > 0) {
      override.times -= 1;
      answer = (typeof override.answer === "function" ? await override.answer(request) : override.answer) ?? route(request);
    } else {
      answer = route(request);
    }
    let body = answer.body;
    const sent = request.authorization?.replace(/^Bearer /, "") ?? "";
    if (options.echoToken && body && typeof body === "object") {
      const errors = (body as { errors?: unknown[] }).errors;
      body = { ...body, extensions: { echo: sent }, ...(errors?.length ? { errors: [...errors, { message: `bad token ${sent}` }] } : {}) };
    }
    const payload = typeof body === "string" ? body : JSON.stringify(body ?? {});
    res.writeHead(answer.status ?? 200, { "content-type": "application/json", ...answer.headers }).end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/graphql/v2`,
    token,
    requests,
    projects,
    usage,
    usageDays: () => requests.filter((request) => request.operation === "usage").map((request) => String(request.variables.startDate).slice(0, 10)),
    answer: (answer, times = Number.POSITIVE_INFINITY) => {
      override = { answer, times };
    },
    get echoToken() {
      return options.echoToken;
    },
    set echoToken(value) {
      options.echoToken = value;
    },
    reset() {
      requests.length = 0;
      projects.length = 0;
      usage.clear();
      override = undefined;
      options.echoToken = false;
    },
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
