import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A local stand-in for Railway's GraphQL API, for the tests of the infra core: it checks the bearer of the workspace
 * token or the `Project-Access-Token` of a project token, answers the queries the core makes (the projects, page by
 * page, the usage of one day, a project token's identity and one project) from what the test programs, and can answer
 * a 429, an arbitrary body or a token-echoing server. A project token reads only its own project: anything else is the
 * 200 with "Not Authorized" Railway answers. No test reaches the real API.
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
  /** The `Project-Access-Token` header. */
  projectToken: string | undefined;
  operation: "projects" | "usage" | "projectToken" | "project" | "environment" | "other";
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
  /** The only workspace token the server accepts. */
  token: string;
  /** A new project token of the project, in the environment given or `env-<project>`. */
  projectToken(projectId: string, environmentId?: string): string;
  /** Whether a project token may read its own project (`project(id)`); refused with "Not Authorized" when false. */
  projectReadable: boolean;
  /** The name of each environment by id; one not set is refused with "Not Authorized", as is any other than the token's own. */
  environments: Map<string, string>;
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
  /** Forgets requests, projects, environments, usage, answers, project tokens and the echo; a project is readable again. */
  reset(): void;
  close(): Promise<void>;
}

export const fakeToken = () => `rw-${randomBytes(18).toString("hex")}`;

export async function startFakeRailway(): Promise<FakeRailway> {
  const token = fakeToken();
  const requests: FakeRequest[] = [];
  const projects: FakeProject[] = [];
  const usage = new Map<string, FakeUsage[]>();
  const options = { echoToken: false, projectReadable: true };
  const projectTokens = new Map<string, { projectId: string; environmentId: string }>();
  const environments = new Map<string, string>();
  let override: { answer: FakeAnswer | ((request: FakeRequest) => FakeAnswer | undefined | Promise<FakeAnswer | undefined>); times: number } | undefined;

  const nodeOf = (project: FakeProject) => ({
    id: project.id,
    name: project.name,
    deletedAt: project.deletedAt ?? null,
    services: { edges: (project.services ?? []).map((service) => ({ node: { deletedAt: null, ...service } })) },
  });

  const denied: FakeAnswer = { body: { errors: [{ message: "Not Authorized", extensions: { code: "INTERNAL_SERVER_ERROR" } }], data: null } };

  /** Who the request is made as: the workspace, a project token's project, or no one. */
  function caller(request: FakeRequest): { workspace: true } | { projectId: string; environmentId: string } | undefined {
    if (request.authorization === `Bearer ${token}`) return { workspace: true };
    return request.projectToken === undefined ? undefined : projectTokens.get(request.projectToken);
  }

  function route(request: FakeRequest): FakeAnswer {
    const { variables } = request;
    const who = caller(request);
    if (who && "projectId" in who) {
      // A project token reads its own project and nothing else.
      if (request.operation === "projectToken") return { body: { data: { projectToken: who } } };
      if (request.operation === "project") {
        const project = projects.find((candidate) => candidate.id === variables.id);
        return variables.id === who.projectId && options.projectReadable && project ? { body: { data: { project: nodeOf(project) } } } : denied;
      }
      if (request.operation === "environment") {
        const name = environments.get(String(variables.id));
        return variables.id === who.environmentId && name !== undefined ? { body: { data: { environment: { id: who.environmentId, name } } } } : denied;
      }
      if (request.operation !== "usage" || variables.projectId !== who.projectId) return denied;
    }
    if (request.operation === "projects") {
      const first = Number(variables.first ?? 100);
      const offset = Number(variables.after ?? 0);
      const page = projects.slice(offset, offset + first);
      const next = offset + page.length;
      return {
        body: {
          data: {
            projects: {
              edges: page.map((project) => ({ node: nodeOf(project) })),
              pageInfo: { hasNextPage: next < projects.length, endCursor: String(next) },
            },
          },
        },
      };
    }
    if (request.operation === "usage") {
      const day = String(variables.startDate).slice(0, 10);
      // By project, the rows of that project only, as Railway filters them.
      const rows = (usage.get(day) ?? []).filter((row) => variables.projectId === undefined || row.projectId === variables.projectId);
      return { body: { data: { usage: rows.map((row) => ({ measurement: row.measurement, value: row.value, tags: { projectId: row.projectId, serviceId: row.serviceId } })) } } };
    }
    return { status: 400, body: { errors: [{ message: "unknown operation" }] } };
  }

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { query: string; variables?: Record<string, unknown> };
    const name = /^query (\w+)/.exec(raw.query)?.[1];
    const operations: Record<string, FakeRequest["operation"]> = { Projects: "projects", Usage: "usage", ProjectUsage: "usage", ProjectToken: "projectToken", Project: "project", Environment: "environment" };
    const operation = (name !== undefined && Object.hasOwn(operations, name) ? operations[name] : undefined) ?? "other";
    const header = req.headers["project-access-token"];
    const request: FakeRequest = { authorization: req.headers.authorization, projectToken: typeof header === "string" ? header : undefined, operation, variables: raw.variables ?? {} };
    requests.push(request);

    let answer: FakeAnswer;
    if (caller(request) === undefined) {
      // Railway answers a denied token with a 200 and an error, not with a 401.
      answer = denied;
    } else if (override && override.times > 0) {
      override.times -= 1;
      answer = (typeof override.answer === "function" ? await override.answer(request) : override.answer) ?? route(request);
    } else {
      answer = route(request);
    }
    let body = answer.body;
    const sent = request.projectToken ?? request.authorization?.replace(/^Bearer /, "") ?? "";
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
    projectToken(projectId, environmentId = `env-${projectId}`) {
      const issued = fakeToken();
      projectTokens.set(issued, { projectId, environmentId });
      return issued;
    },
    get projectReadable() {
      return options.projectReadable;
    },
    set projectReadable(value) {
      options.projectReadable = value;
    },
    requests,
    projects,
    environments,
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
      options.projectReadable = true;
      projectTokens.clear();
      environments.clear();
    },
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
