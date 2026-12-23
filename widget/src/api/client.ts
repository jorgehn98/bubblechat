import type {
  ApiErrorBody,
  FeedbackRequest,
  HistoryResponse,
  PersistenceRequest,
  PersistenceResponse,
  PublicConfig,
  PublicStatus,
  SessionRequest,
  SessionResponse,
  TurnRequest,
} from "./types";

/** A non-2xx answer from the widget API (docs/widget-api.md). */
export class ApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly body: ApiErrorBody | undefined,
    /** Seconds from a numeric `Retry-After` header. */
    readonly retryAfter: number | undefined,
  ) {
    super(`Widget API answered ${httpStatus}`);
  }

  /** The public status of a 409 `not_active`; tolerates it nested under `error`. */
  get publicStatus(): PublicStatus | undefined {
    return this.body?.status ?? (this.body?.error as { status?: PublicStatus } | undefined)?.status;
  }
}

export const isUnauthorized = (error: unknown) => error instanceof ApiError && error.httpStatus === 401;

export type WidgetApi = ReturnType<typeof createApi>;

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function createApi(origin: string) {
  async function call(path: string, init: RequestInit = {}, token?: string): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    // The token travels in a header and the API authorizes by Origin, which is still sent; the page URL is not.
    // "same-origin" sends no cookie to the API from any site: only the instance's own panel («Probar») is
    // same-origin with it, and there the panel session is what authorizes (docs/widget-api.md).
    const response = await fetch(`${origin}/api/widget/${path}`, {
      ...init,
      headers,
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as ApiErrorBody | undefined;
      const retryAfter = response.headers.get("Retry-After");
      throw new ApiError(response.status, body, retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined);
    }
    return response;
  }

  return {
    /** `languages`: the candidates, most wanted first; the server answers in the first that fits the bot's. */
    async config(appearanceId: string, languages: readonly string[]): Promise<PublicConfig> {
      const query = new URLSearchParams({ a: appearanceId, lang: languages.join(",") });
      return (await call(`config?${query}`)).json() as Promise<PublicConfig>;
    },
    async session(request: SessionRequest): Promise<SessionResponse> {
      return (await call("session", json(request))).json() as Promise<SessionResponse>;
    },
    /** Extends to 30 days when the visitor ticks remember, or shortens back to 24 h when they untick it. */
    async persistence(token: string, request: PersistenceRequest): Promise<PersistenceResponse> {
      return (await call("persistence", json(request), token)).json() as Promise<PersistenceResponse>;
    },
    /** `language`: the one its status comes in; without it, the one the conversation was opened in. */
    async history(token: string, language?: string): Promise<HistoryResponse> {
      return (await call(language ? `history?${new URLSearchParams({ lang: language })}` : "history", {}, token)).json() as Promise<HistoryResponse>;
    },
    /** Resolves with the reply stream and its message reference (null on an old server); errors before the stream reject with ApiError. */
    async turn(token: string, request: TurnRequest, signal?: AbortSignal): Promise<{ stream: ReadableStream<Uint8Array>; ref: string | null }> {
      const response = await call("turn", { ...json(request), signal }, token);
      if (!response.body) throw new ApiError(response.status, undefined, undefined);
      const ref = response.headers.get("x-bubblechat-message-ref");
      return { stream: response.body, ref: ref && /^[A-Za-z0-9_-]{32}$/.test(ref) ? ref : null };
    },
    /** Rates one stored assistant message by its opaque ref; null removes the rating. */
    async feedback(token: string, request: FeedbackRequest): Promise<void> {
      await call("feedback", json(request), token);
    },
  };
}
