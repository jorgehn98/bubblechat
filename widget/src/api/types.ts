// Public contract of the widget API (docs/widget-api.md). The server side lives
// in src/app/api/widget/**; changes go through the project coordinator.

export type ThemeMode = "light" | "dark" | "auto";

export type PublicStatus = {
  state: "active" | "paused" | "unavailable" | "limit_reached";
  /** Localized message for the visitor. Never the internal reason. */
  message?: string;
};

export type WelcomeButton = {
  label: string;
  /** `message` sends `value` as a visitor message; `link` opens `value` (https only). */
  kind: "message" | "link";
  value: string;
};

export type ProactiveConfig = {
  enabled: boolean;
  trigger: "after_delay" | "idle";
  delaySeconds: number;
};

export type PublicConfig = {
  appearanceId: string;
  language: string;
  languages: string[];
  theme: ThemeMode;
  /** Values are bounded to design tokens by the server. */
  style: {
    accent: string;
    radius: "sm" | "md" | "lg";
    position: "right" | "left";
    density?: "comfortable" | "compact";
  };
  brand: { name: string; logoUrl?: string; avatarUrl?: string };
  texts: {
    launcherLabel: string;
    title: string;
    subtitle?: string;
    /** Never empty (EU AI Act art. 50). */
    aiNotice: string;
    /** First privacy layer, shown before the first message. */
    privacyFirstLayer: string;
    privacyUrl?: string;
    legalUrl?: string;
    welcome: string;
    inputPlaceholder: string;
    /** Never empty: the appearance's text or the language's default. */
    proactiveMessage: string;
    buttons: WelcomeButton[];
  };
  /** The only hosts whose images the widget loads in an answer; from any other, an image is a link. */
  imageHosts: string[];
  /** Whether to show thumbs up/down under each stored assistant answer. */
  feedbackEnabled: boolean;
  poweredBy: { show: boolean; label?: string; url?: string };
  /** Present only when the appearance allows persistent conversations; absent in the panel's Try view. */
  conversationPersistence?: { days: number };
  proactive: ProactiveConfig;
  status: PublicStatus;
};

export type SessionRequest = { appearanceId: string; language: string };
export type SessionResponse = { token: string | null; expiresAt: string | null; status: PublicStatus };

/** POST /api/widget/persistence: the visitor's opt-in extends the session to 30 days from its start; opting out shortens it to 24 h from its start. */
export type PersistenceRequest = { remember: boolean };
export type PersistenceResponse = { expiresAt: string };

export type FeedbackValue = "positive" | "negative";

/**
 * `complete` is false for an assistant answer stored cut short. `ref` is the opaque reference an assistant
 * answer is rated by (absent for visitor messages, answers stored before the feature, or old servers);
 * `feedback` is the visitor's current rating, when there is one. `sendId` is the send (`TurnRequest`) a question and
 * its answer belong to, and `attempt`, only on the question, the last one accepted; both are absent for messages sent without them.
 */
export type HistoryMessage = {
  role: "user" | "assistant";
  text: string;
  at: string;
  complete: boolean;
  ref?: string;
  feedback?: FeedbackValue;
  sendId?: string;
  attempt?: number;
};
export type HistoryResponse = { messages: HistoryMessage[]; status: PublicStatus };

/** Rates one assistant message, found by its opaque ref; `null` removes the rating. */
export type FeedbackRequest = { ref: string; value: FeedbackValue | null };

/**
 * `text` is at most 2000 characters after trimming. `epilogue` asks the server to end a completed reply with
 * U+001E and a JSON `TurnEpilogue` when it has something to say; a server that does not know it ignores it.
 * `sendId` (32 lowercase hexadecimal characters, new for each message of the visitor) and `attempt` (from 1) go together
 * or not at all: repeating both gets what became of the send, never a second answer; a higher `attempt` asks for another one.
 */
export type TurnRequest = { text: string; language: string; epilogue?: true } & ({ sendId: string; attempt: number } | { sendId?: never; attempt?: never });
/** Keys the widget does not know are ignored, so other features can add theirs. */
export type TurnEpilogue = { contact?: "created" };
export const MAX_TURN_CHARS = 2000;

export type ApiErrorCode =
  | "origin_denied"
  | "forbidden"
  | "not_found"
  | "unauthorized"
  | "not_active"
  | "in_progress"
  | "retry_required"
  | "superseded"
  | "rate_limited"
  | "invalid"
  | "internal";

/**
 * Every error response body. `status` is present on `not_active` (409). On `retry_required` (409), `attempt` is the last
 * one accepted and `answer` the incomplete answer stored, when there is one.
 */
export type ApiErrorBody = {
  error: { code: ApiErrorCode; message?: string };
  status?: PublicStatus;
  attempt?: number;
  answer?: { text: string; ref?: string };
};