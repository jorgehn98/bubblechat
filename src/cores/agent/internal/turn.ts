import { brandFor } from "@/cores/appearances";
import { agentConfig, renderSystemPrompt } from "@/cores/bots";
import {
  admitTurn,
  appendAssistantMessage,
  appendVisitorMessage,
  ConversationsStoreError,
  history,
  InvalidMessageError,
  MAX_VISITOR_TEXT_LENGTH,
} from "@/cores/conversations";
import { streamChat } from "@/cores/models";
import { publicStatus, type PublicStatus } from "@/cores/publication";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

import { bindSession } from "./bind";

// Stage 1 limits of a turn (AGT-D4). There are no tools, so a turn is one model call.
const HISTORY_MAX_MESSAGES = 20;
const HISTORY_MAX_CHARS = 12_000;
const MAX_OUTPUT_TOKENS = 2048;
const TURN_TIMEOUT_MS = 120_000;
const MAX_LANGUAGE_LENGTH = 35;
/** The answer of a conversation deleted while its turn was streaming: expected, not an error. */
const FOREIGN_KEY_VIOLATION = "23503";

export type TurnResult =
  | { kind: "invalid" }
  | { kind: "unauthorized" }
  | { kind: "not_active"; status: PublicStatus }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  /** An error before any byte was produced; the visitor's message may be stored already. */
  | { kind: "failed" }
  | { kind: "stream"; stream: ReadableStream<string> };

export interface TurnInput {
  token: string;
  origin: string;
  ip: string;
  text: unknown;
  language: unknown;
  signal?: AbortSignal | undefined;
}

/**
 * Runs one visitor turn. No model call happens unless every step before it passes: the input is
 * valid, the token and origin are bound, the appearance is active and the turn is admitted.
 * After admission the visitor's message is stored first, so a failed turn never loses it.
 * The in-flight lock is released exactly once, when the turn is over: after the answer is stored,
 * or at once if the turn fails before streaming.
 */
export async function runTurn(input: TurnInput): Promise<TurnResult> {
  const { text, language } = input;
  if (typeof text !== "string" || typeof language !== "string") return { kind: "invalid" };
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_VISITOR_TEXT_LENGTH || language.length > MAX_LANGUAGE_LENGTH) return { kind: "invalid" };

  const session = await bindSession({ token: input.token, origin: input.origin });
  if (session === null) return { kind: "unauthorized" };
  const { conversationId, clientId, botId, appearanceId } = session;

  const brand = await brandFor(appearanceId, language);
  if (brand === null) return { kind: "unauthorized" };
  const status = await publicStatus({ appearanceId, language: brand.language });
  if (status.state !== "active") return { kind: "not_active", status };

  const admission = await admitTurn({ ip: input.ip, clientId, botId, conversationId });
  if (!admission.ok) return { kind: "rate_limited", retryAfterSeconds: admission.retryAfterSeconds };

  // From here the lock is ours: released in the finally, unless the stream took it over.
  let handedOver = false;
  try {
    const config = await agentConfig(botId);
    if (config === null) return fail(conversationId, "bot_missing");

    try {
      await appendVisitorMessage({ conversationId, text: trimmed });
    } catch (error) {
      return error instanceof InvalidMessageError ? { kind: "invalid" } : fail(conversationId, safeErrorCode(error));
    }

    let chat: Awaited<ReturnType<typeof streamChat>>;
    try {
      const messages = (await history({ conversationId, maxMessages: HISTORY_MAX_MESSAGES, maxChars: HISTORY_MAX_CHARS })).map(
        ({ role, text: content }) => ({ role, content }),
      );
      chat = await streamChat({
        clientId,
        botId,
        conversationId,
        purpose: "chat",
        model: { primary: config.model, fallbacks: config.fallbackModels.length > 0 ? config.fallbackModels : undefined },
        privacy: { zdr: config.zdr },
        instructions: renderSystemPrompt(config.systemPrompt, { brandName: brand.brandName, language: brand.language }),
        messages,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        abortSignal: AbortSignal.any([AbortSignal.timeout(TURN_TIMEOUT_MS), ...(input.signal ? [input.signal] : [])]),
      });
    } catch (error) {
      return fail(conversationId, safeErrorCode(error));
    }

    handedOver = true;
    return { kind: "stream", stream: answerStream(chat, { conversationId, clientId, release: admission.release }) };
  } finally {
    if (!handedOver) admission.release();
  }
}

function fail(conversationId: string, code: string): TurnResult {
  console.error(`Turn of conversation ${conversationId} failed before answering: ${code}`);
  return { kind: "failed" };
}

/**
 * The model's text as a new stream that ends only after the answer is stored and the turn's lock is
 * released, so the visitor's next turn sees this answer in its history and meets no spurious 429.
 * A model failure errors the stream (never a clean close), and a client that goes away cancels the
 * model call; in every case the answer so far is stored, incomplete unless the model finished.
 */
function answerStream(
  chat: Awaited<ReturnType<typeof streamChat>>,
  turn: { conversationId: string; clientId: string; release: () => void },
): ReadableStream<string> {
  const { conversationId, clientId } = turn;
  let finished: Promise<void> | undefined;
  const finish = () =>
    (finished ??= (async () => {
      try {
        const result = await chat.done;
        await appendAssistantMessage({ conversationId, text: result.text, complete: result.outcome === "completed" });
      } catch (error) {
        if (error instanceof ConversationsStoreError && error.code === FOREIGN_KEY_VIOLATION) return;
        console.error(`Answer of conversation ${conversationId} was not stored: ${safeErrorCode(error)}`);
        await record({ level: "error", code: "agent.answer_not_stored", clientId, subjectType: "conversation", subjectId: conversationId }).catch(() => {});
      } finally {
        turn.release();
      }
    })());
  // A stream nobody reads or cancels must not hold the lock: the answer is stored once the model call ends.
  void chat.done.then(finish);

  const reader = chat.textStream.getReader();
  return new ReadableStream<string>(
    {
      async pull(controller) {
        let chunk: ReadableStreamReadResult<string>;
        try {
          chunk = await reader.read();
        } catch {
          await finish();
          controller.error(new Error("model_failed"));
          return;
        }
        if (chunk.done) {
          await finish();
          controller.close();
        } else {
          controller.enqueue(chunk.value);
        }
      },
      async cancel() {
        await reader.cancel().catch(() => {});
        await finish();
      },
    },
    // Pull only on demand, like the model stream behind it.
    { highWaterMark: 0 },
  );
}
