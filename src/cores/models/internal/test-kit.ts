import { randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A local stand-in for OpenRouter, for the tests of the account commands: the management API (workspaces and
 * keys), and just enough of chat, embeddings and generation lookups to see which key a call carries. No test
 * reaches the real one.
 */

export interface FakeRequest {
  method: string;
  /** The path after `/api/v1`, without the query. */
  path: string;
  authorization: string | undefined;
  body: unknown;
  /** The query parameters of the URL. */
  query: Record<string, string>;
}

export interface FakeAnswer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Sends the status and headers at once and the body this much later: a body that is slow to arrive. */
  bodyDelayMs?: number;
}

export interface FakeKey {
  hash: string;
  key: string;
  workspaceId: string;
  disabled: boolean;
}

export interface FakeManagement {
  /** What to set `OPENROUTER_BASE_URL` to. */
  baseURL: string;
  requests: FakeRequest[];
  workspaces: Map<string, { id: string; slug: string }>;
  keys: Map<string, FakeKey>;
  /** Replaces the default answer of a route (`"POST /workspaces"`) for the next `times` requests, or until reset. */
  answer(route: string, answer: FakeAnswer | ((request: FakeRequest) => FakeAnswer), times?: number): void;
  /** The requests made to a route, in order. */
  to(route: string): FakeRequest[];
  /** Runs before the route answers, so a test can change the world in the middle of a request. */
  before(route: string, run: () => Promise<void> | void): void;
  /** The cost the chat answer reports; `null` leaves it out, so the cost stays to be looked up. Default 0.001. */
  chatCost: number | null;
  /** The only key `GET /activity` answers to. */
  managementKey: string | undefined;
  /** The rows `GET /activity` returns for a key hash and a UTC day; none by default. */
  setActivity(keyHash: string, date: string, rows: unknown[]): void;
  /** What `GET /key` reports as spent by a key, which also makes a key the fake never created a known one. */
  setKeyUsage(key: string, usage: { usage: number; usageDaily: number }): void;
  /** What a non-streaming chat answer says: for structured output, the object as JSON text. Default `{}`. */
  completionText: string;
  /** Forgets requests, workspaces, keys, activity, usage and replaced answers. */
  reset(): void;
  close(): Promise<void>;
}

const json = (status: number, body: unknown): FakeAnswer => ({ status, body });
const secret = () => `sk-or-v1-${randomBytes(18).toString("hex")}`;

export async function startFakeManagement(): Promise<FakeManagement> {
  const requests: FakeRequest[] = [];
  const workspaces = new Map<string, { id: string; slug: string }>();
  const keys = new Map<string, FakeKey>();
  const answers = new Map<string, { answer: FakeAnswer | ((request: FakeRequest) => FakeAnswer); times: number }>();
  const hooks = new Map<string, () => Promise<void> | void>();
  const options = { chatCost: 0.001 as number | null, completionText: "{}", managementKey: undefined as string | undefined };
  const activity = new Map<string, unknown[]>();
  const usages = new Map<string, { usage: number; usageDaily: number }>();
  let counter = 0;

  function route(method: string, path: string, bearer: string | undefined, body: Record<string, unknown>, query: Record<string, string>): FakeAnswer {
    const workspace = /^\/workspaces\/([^/]+)$/.exec(path);
    const key = /^\/keys\/([^/]+)$/.exec(path);
    if (method === "GET" && workspace) {
      const found = workspaces.get(decodeURIComponent(workspace[1] as string));
      return found ? json(200, { data: { ...found, name: found.slug } }) : json(404, { error: { code: 404, message: "Not found" } });
    }
    if (method === "POST" && path === "/workspaces") {
      const slug = String(body.slug);
      const created = { id: `ws_${++counter}`, slug };
      workspaces.set(slug, created);
      return json(201, { data: { ...created, name: body.name } });
    }
    if (method === "POST" && path === "/keys") {
      const hash = `hash_${++counter}`;
      const created: FakeKey = { hash, key: secret(), workspaceId: String(body.workspace_id), disabled: false };
      keys.set(hash, created);
      return json(201, { data: { hash, label: "sk-or-v1-abc...xyz", name: body.name, disabled: false, workspace_id: created.workspaceId }, key: created.key });
    }
    if (method === "PATCH" && key) {
      const found = keys.get(decodeURIComponent(key[1] as string));
      if (!found) return json(404, { error: { code: 404, message: "Not found" } });
      found.disabled = body.disabled === true;
      return json(200, { data: { hash: found.hash, disabled: found.disabled } });
    }
    if (method === "DELETE" && key) {
      const hash = decodeURIComponent(key[1] as string);
      return keys.delete(hash) ? json(200, { deleted: true }) : json(404, { error: { code: 404, message: "Not found" } });
    }
    if (method === "GET" && path === "/key") {
      const made = [...keys.values()].find((candidate) => `Bearer ${candidate.key}` === bearer);
      const usage = usages.get(bearer ?? "");
      if (made || usage) return json(200, { data: { label: "sk-or-v1-abc...xyz", is_management_key: false, is_provisioning_key: false, workspace_id: made?.workspaceId, limit: null, usage: usage?.usage ?? 0, usage_daily: usage?.usageDaily ?? 0 } });
      return json(401, { error: { code: 401, message: "No auth credentials found" } });
    }
    if (method === "GET" && path === "/activity") {
      if (!options.managementKey || bearer !== `Bearer ${options.managementKey}`) return json(401, { error: { code: 401, message: "No auth credentials found" } });
      return json(200, { data: activity.get(`${query.api_key_hash} ${query.date}`) ?? [] });
    }
    return json(404, {});
  }

  const overridden = (routeName: string) => (answers.get(routeName)?.times ?? 0) > 0;
  const sse = (res: ServerResponse, id: string) => {
    const head = { id, model: "openai/gpt-x", provider: "OpenAI" };
    const write = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    write({ ...head, choices: [{ index: 0, delta: { role: "assistant", content: "Hola" } }] });
    write({ ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: "stop" }] });
    write({ ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, ...(options.chatCost === null ? {} : { cost: options.chatCost }) } });
    res.end("data: [DONE]\n\n");
  };

  // A chat completion without streaming, which is how structured output is asked for.
  const completion = (res: ServerResponse, id: string) => {
    const usage = { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, ...(options.chatCost === null ? {} : { cost: options.chatCost }) };
    const choices = [{ index: 0, message: { role: "assistant", content: options.completionText }, finish_reason: "stop" }];
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, model: "openai/gpt-x", provider: "OpenAI", choices, usage }));
  };

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url ?? "/", "http://fake");
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = req.method ?? "GET";
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const query = Object.fromEntries(url.searchParams);
    requests.push({ method, path, authorization: req.headers.authorization, body: raw ? body : undefined, query });

    const routeName = `${method} ${path.replace(/^(\/(?:workspaces|keys))\/.+$/, "$1/:id")}`;
    await hooks.get(routeName)?.();
    if (method === "POST" && path === "/chat/completions" && !overridden(routeName)) {
      return body.stream === true ? sse(res, `gen-fake-${++counter}`) : completion(res, `gen-fake-${++counter}`);
    }
    if (method === "POST" && path === "/embeddings" && !overridden(routeName)) {
      const input = Array.isArray(body.input) ? (body.input as unknown[]) : [body.input];
      const dimensions = Number(body.dimensions ?? 8);
      const data = input.map((_, index) => ({ object: "embedding", index, embedding: Array.from({ length: dimensions }, () => 0.5) }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data, model: "fake/embedding", provider: "Fake", usage: { prompt_tokens: 3, total_tokens: 3, cost: 0.0001 } }));
      return;
    }
    if (method === "GET" && path === "/generation" && !overridden(routeName)) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: { total_cost: 0.0042, model: "openai/gpt-x", provider_name: "OpenAI", native_tokens_prompt: 10, native_tokens_completion: 25 } }));
      return;
    }
    const replaced = answers.get(routeName);
    let answer: FakeAnswer;
    if (replaced && replaced.times > 0) {
      replaced.times -= 1;
      answer = typeof replaced.answer === "function" ? replaced.answer(requests.at(-1) as FakeRequest) : replaced.answer;
    } else {
      answer = route(method, path, req.headers.authorization, body, query);
    }
    const payload = typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body ?? {});
    res.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
    if (answer.bodyDelayMs !== undefined) {
      res.flushHeaders();
      await new Promise((resolve) => setTimeout(resolve, answer.bodyDelayMs));
      if (res.destroyed) return;
    }
    res.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`,
    requests,
    workspaces,
    keys,
    answer: (routeName, answer, times = Number.POSITIVE_INFINITY) => answers.set(routeName, { answer, times }),
    before: (routeName, run) => hooks.set(routeName, run),
    get chatCost() {
      return options.chatCost;
    },
    set chatCost(value) {
      options.chatCost = value;
    },
    get completionText() {
      return options.completionText;
    },
    set completionText(value) {
      options.completionText = value;
    },
    get managementKey() {
      return options.managementKey;
    },
    set managementKey(value) {
      options.managementKey = value;
    },
    setActivity: (keyHash, date, rows) => void activity.set(`${keyHash} ${date}`, rows),
    setKeyUsage: (key, usage) => void usages.set(`Bearer ${key}`, usage),
    to: (routeName) =>
      requests.filter((request) => `${request.method} ${request.path.replace(/^(\/(?:workspaces|keys))\/.+$/, "$1/:id")}` === routeName),
    reset() {
      requests.length = 0;
      workspaces.clear();
      keys.clear();
      answers.clear();
      hooks.clear();
      activity.clear();
      usages.clear();
      options.chatCost = 0.001;
      options.completionText = "{}";
      options.managementKey = undefined;
    },
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
