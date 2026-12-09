import { z } from "zod";

import { getEnv } from "@/platform/config/env";

import { addDays } from "./days";
import { MEASUREMENTS } from "./measurements";

/**
 * The client of Railway's GraphQL API: one POST per query, with the token as a bearer. Every failure is a
 * `RailwayError` whose `code` is safe to log, store and show: `http_<status>`, `graphql_unauthorized`,
 * `graphql_error`, `rate_limited`, `timeout`, `network`, `invalid_response` or `too_many_projects`. The token and
 * what the server says never reach an error: not even a server that repeats the token in its answer (INF-D1).
 */
export class RailwayError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "RailwayError";
  }
}

export type Sleep = (ms: number) => Promise<void>;

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_URL = "https://backboard.railway.com/graphql/v2";
const TIMEOUT_MS = 15_000;
/** A 429 with a `Retry-After` up to this many seconds is waited out once; anything else is `rate_limited`. */
const MAX_RETRY_AFTER_SECONDS = 30;
/** 20 pages of 100: a workspace with more projects than this is not read. */
const MAX_PROJECT_PAGES = 20;

// The text of the queries is the only place that names Railway's schema (confirmed against its public introspection
// and its CLI, 2026-12-09). A change in the API is a change here.
const PROJECTS_QUERY = `query Projects($workspaceId: String, $after: String) {
  projects(first: 100, after: $after, includeDeleted: true, workspaceId: $workspaceId) {
    edges { node { id name deletedAt services { edges { node { id name deletedAt } } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const USAGE_QUERY = `query Usage($workspaceId: String, $startDate: DateTime, $endDate: DateTime, $measurements: [MetricMeasurement!]!) {
  usage(workspaceId: $workspaceId, startDate: $startDate, endDate: $endDate, measurements: $measurements, groupBy: [PROJECT_ID, SERVICE_ID], includeDeleted: true) {
    measurement
    value
    tags { projectId serviceId }
  }
}`;

// Ids end up in columns and in the admin's screen: only a conservative alphabet is accepted.
const safeId = z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
// A name is the third party's text: bounded, and shown as text only.
const name = z.string().transform((value) => value.slice(0, 200));

const projectsSchema = z.object({
  projects: z.object({
    edges: z.array(
      z.object({
        node: z.object({
          id: safeId,
          name,
          deletedAt: z.string().nullish(),
          services: z.object({ edges: z.array(z.object({ node: z.object({ id: safeId, name, deletedAt: z.string().nullish() }) })) }),
        }),
      }),
    ),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }).optional(),
  }),
});

// `measurement` is any short text, not Railway's enum: a measurement added tomorrow must not break the sync (INF-D3).
const usageSchema = z.object({
  usage: z.array(
    z.object({
      measurement: z.string().max(128),
      value: z.number().nonnegative(),
      tags: z.object({ projectId: safeId.nullish(), serviceId: safeId.nullish() }),
    }),
  ),
});

const envelopeSchema = z.looseObject({
  data: z.unknown().optional(),
  errors: z.array(z.looseObject({ message: z.unknown().optional() })).optional(),
});

type ProjectsAnswer = z.infer<typeof projectsSchema>;

export interface RailwayProject {
  id: string;
  name: string;
  deleted: boolean;
  services: Array<{ id: string; name: string; deleted: boolean }>;
}

export interface UsageRow {
  measurement: string;
  value: number;
  projectId: string;
  /** `''` when the API brings no service. */
  serviceId: string;
}

const baseUrl = (): string => getEnv().RAILWAY_API_URL ?? DEFAULT_URL;

/** Whole seconds, 0 to 30; anything else (a date, a longer wait, nothing) is null. */
function retryAfterSeconds(header: string | null): number | null {
  if (header === null || !/^\d{1,5}$/.test(header.trim())) return null;
  const seconds = Number(header);
  return seconds <= MAX_RETRY_AFTER_SECONDS ? seconds : null;
}

const isTimeout = (error: unknown) => error instanceof DOMException && error.name === "TimeoutError";

export interface RailwayApi {
  /** Every project of the workspace, deleted ones included, page after page. */
  projects(): Promise<RailwayProject[]>;
  /** The usage of one UTC day of the whole workspace, by project, service and measurement. */
  usage(day: string): Promise<UsageRow[]>;
}

export function railwayApi(token: string, workspaceId: string, options: { sleep?: Sleep } = {}): RailwayApi {
  const sleep = options.sleep ?? defaultSleep;

  async function post<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(baseUrl(), {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ query, variables }),
          // The token is in the header: a redirect is an error, and the request has a deadline.
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        throw new RailwayError(isTimeout(error) ? "timeout" : "network");
      }
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        const wait = retryAfterSeconds(response.headers.get("retry-after"));
        if (attempt === 0 && wait !== null) {
          await sleep(wait * 1000);
          continue;
        }
        throw new RailwayError("rate_limited");
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new RailwayError(`http_${response.status}`);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        throw new RailwayError(isTimeout(error) ? "timeout" : "invalid_response");
      }
      const envelope = envelopeSchema.safeParse(body);
      if (!envelope.success) throw new RailwayError("invalid_response");
      // Railway answers 200 with errors for a denied token. Only whether the message is the known one is read: it is never copied.
      if (envelope.data.errors?.length) {
        throw new RailwayError(envelope.data.errors.some((e) => e.message === "Not Authorized") ? "graphql_unauthorized" : "graphql_error");
      }
      const data = schema.safeParse(envelope.data.data);
      if (!data.success) throw new RailwayError("invalid_response");
      return data.data;
    }
  }

  return {
    async projects() {
      const found = new Map<string, RailwayProject>();
      let after: string | null = null;
      for (let page = 0; page < MAX_PROJECT_PAGES; page++) {
        const answer: ProjectsAnswer = await post(PROJECTS_QUERY, { workspaceId, after }, projectsSchema);
        for (const { node } of answer.projects.edges) {
          found.set(node.id, {
            id: node.id,
            name: node.name,
            deleted: node.deletedAt != null,
            services: node.services.edges.map(({ node: service }) => ({ id: service.id, name: service.name, deleted: service.deletedAt != null })),
          });
        }
        const next = answer.projects.pageInfo;
        if (!next?.hasNextPage) return [...found.values()];
        if (!next.endCursor) throw new RailwayError("invalid_response");
        after = next.endCursor;
      }
      throw new RailwayError("too_many_projects");
    },

    async usage(day) {
      const { usage } = await post(
        USAGE_QUERY,
        { workspaceId, startDate: `${day}T00:00:00.000Z`, endDate: `${addDays(day, 1)}T00:00:00.000Z`, measurements: [...MEASUREMENTS] },
        usageSchema,
      );
      // A row of no project is not any client's (INF-D3).
      return usage.flatMap((row) =>
        row.tags.projectId ? [{ measurement: row.measurement, value: row.value, projectId: row.tags.projectId, serviceId: row.tags.serviceId ?? "" }] : [],
      );
    },
  };
}
