import { agentStatus } from "@/cores/catalogue";
import { agentStatus as knowledgeStatus } from "@/cores/knowledge";
import { contactNoticeShown } from "@/cores/conversations";
import { formFields } from "@/cores/leads";
import { callTool, toolset } from "@/cores/tools";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import { catalogueTools } from "./catalogue";
import { contactTools } from "./contact";
import { BUILTIN_NAMES, externalTools, type DropReason, type ExternalTools } from "./external";
import { knowledgeTools } from "./knowledge";
import { createNoticeGate } from "./notice";
import { toolRules } from "./prompt";
import type { BuiltinTurn, TurnTools } from "./types";

export type { BuiltinTurn, TurnTools } from "./types";
export type { ExternalTools } from "./external";

/** The tools of the bot's `tools` core (webhook and MCP), which the real turn offers; tests pass fakes to `activeToolsWith`. */
const realExternal: ExternalTools = { toolset, callTool };

/** The tools this turn offers, with the bot's real external tools. */
export const activeTools = (turn: BuiltinTurn): Promise<TurnTools> => activeToolsWith(realExternal)(turn);

/**
 * The tools this turn offers, each only if the core that owns it says the bot uses it: the knowledge when it is
 * on for the agent and has chunks to search (a reindex keeps the old ones), the catalogue when it is on for the agent and has rows, the contact
 * tools when the form is on (always the same two: the notice's state changes what they answer, never the prompt the
 * provider caches, MDL-D26; if the read of that state fails the notice counts as not shown), and the bot's external
 * tools (webhook and MCP) after those. The reads run together; a tool that is not active never reaches the model, and with none the turn is a plain one. A read
 * (or a stored form, catalogue or external tool that cannot be turned into a tool) that fails leaves that tool out of
 * the turn with an event, so a plain chat still answers. An external tool whose name repeats another's is dropped
 * with its own event (the built-ins keep theirs), as is one `models` would refuse: either would take the turn down.
 *
 * The contact notice has one state per turn (AGT-D13), created when `save_contact` or an external tool with personal
 * data needs it, shared by all of them, and handed to `agent` as `notice` to mark the conversation once it is in the
 * stored answer.
 */
export function activeToolsWith(external: ExternalTools): (turn: BuiltinTurn) => Promise<TurnTools> {
  return async (turn) => {
    // The notice is read with the rest: with no form and no personal-data tool its result is discarded whole, failure included.
    const [knowledge, catalogue, form, definitions, notice] = await Promise.all([
      inactiveOnFailure(turn, "knowledge", async () => ((await knowledgeStatus(turn.botId)).inUse ? knowledgeTools(turn) : null)),
      inactiveOnFailure(turn, "catalogue", async () => {
        const status = await agentStatus(turn.botId);
        return status !== null && status.enabled && status.rowCount > 0 ? catalogueTools(turn, status.columns, status.language) : null;
      }),
      inactiveOnFailure(turn, "contact", () => formFields(turn.botId)),
      inactiveOnFailure(turn, "external", async () => {
        const offered = await external.toolset(turn.botId);
        if (!Array.isArray(offered)) throw new Error("invalid_toolset");
        return offered;
      }),
      noticeRead(turn),
    ]);

    const needsNotice = form !== null || (definitions ?? []).some((definition) => definition?.personalData !== false);
    const gate = needsNotice ? createNoticeGate({ appearanceId: turn.appearanceId, language: turn.language, shownBefore: notice.shown }) : undefined;
    if (gate !== undefined && notice.failure !== undefined) await recordToolFailure(turn, form !== null ? "contact" : "external", notice.failure, "read as not shown");

    const contact =
      form === null || gate === undefined
        ? null
        : await inactiveOnFailure(turn, "contact", async () => contactTools(turn, form, gate));
    const builtin: AgentTool[] = [...(knowledge ?? []), ...(catalogue ?? []), ...(contact?.tools ?? [])];

    // The fixed set, plus whatever built-in this turn has: a new built-in left out of BUILTIN_NAMES still wins its name.
    const reserved = new Set([...BUILTIN_NAMES, ...builtin.map((tool) => tool.name)]);
    const { tools: externals, dropped } = externalTools(definitions ?? [], external.callTool, reserved);
    for (const { key, reason } of dropped) if (firstThisHour(turn.botId, key, reason)) await recordDropped(turn, key, reason);

    return {
      tools: [...builtin, ...externals],
      rules: toolRules({
        knowledge: knowledge !== null,
        catalogue: catalogue !== null,
        contact: contact !== null,
        contactPhone: form?.some((field) => field?.type === "phone") === true,
        external: externals.length > 0,
        externalPersonalData: externals.some((tool) => tool.limited?.personalData === true),
      }),
      ...(gate === undefined ? {} : { notice: gate }),
      ...(contact === null ? {} : { contactCreated: contact.created }),
    };
  };
}

/**
 * Whether the contact notice was shown in an earlier turn. A read that fails reads as "not shown": the turn still
 * offers `begin_contact`, and `save_contact` saves nothing and shows the notice again, the safe side of AGT-D13.
 * The failure is returned, not recorded: it only matters if a tool of the turn needs the notice.
 */
async function noticeRead(turn: BuiltinTurn): Promise<{ shown: boolean; failure?: unknown }> {
  try {
    return { shown: (await contactNoticeShown(turn.conversationId)) !== null };
  } catch (failure) {
    return { shown: false, failure };
  }
}

async function inactiveOnFailure<T>(turn: BuiltinTurn, tool: string, build: () => Promise<T | null>): Promise<T | null> {
  try {
    return await build();
  } catch (error) {
    await recordToolFailure(turn, tool, error, "left out of the turn");
    return null;
  }
}

async function recordToolFailure(turn: BuiltinTurn, tool: string, error: unknown, outcome: string): Promise<void> {
  const errorCode = safeErrorCode(error);
  console.error(`Tool ${tool} of conversation ${turn.conversationId} ${outcome}: ${errorCode}`);
  await record({
    level: "warn",
    code: "agent.tool_status_failed",
    clientId: turn.clientId,
    subjectType: "conversation",
    subjectId: turn.conversationId,
    data: { tool, errorCode },
  }).catch(() => {});
}

/** How long a tool left out of a turn is reported once, and how many reports are remembered. */
const REPORT_WINDOW_MS = 3_600_000;
const MAX_REPORTS = 1000;
/** (bot, tool key, reason) → when it was last reported. In memory, like the limits: there is a single replica. */
const reported = new Map<string, number>();

/**
 * Whether this tool left out of the turn has not been reported in the last hour: a tool that stays broken is dropped
 * in every turn, and would fill the events and the logs with the same line. The oldest report is forgotten past 1000.
 */
function firstThisHour(botId: string, key: string, reason: DropReason, now = Date.now()): boolean {
  // The key of an MCP tool carries the server's own name for it: bounded, like the event id.
  const id = `${botId}|${key.slice(0, 128)}|${reason}`;
  const last = reported.get(id);
  if (last !== undefined && now - last < REPORT_WINDOW_MS) return false;
  reported.delete(id);
  reported.set(id, now);
  if (reported.size > MAX_REPORTS) reported.delete(reported.keys().next().value as string);
  return true;
}

/** A key is an id of the `tools` core (`http:<uuid>`); one that is not an identifier is left out of the event, never repaired. */
const EVENT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** An external tool left out of the turn: a repeated name has its own event (with the tool's key), anything else the generic one. */
async function recordDropped(turn: BuiltinTurn, key: string, reason: DropReason): Promise<void> {
  if (reason !== "name_conflict") {
    console.error(`External tool of conversation ${turn.conversationId} left out of the turn: ${reason}`);
    await record({
      level: "warn",
      code: "agent.tool_status_failed",
      clientId: turn.clientId,
      subjectType: "conversation",
      subjectId: turn.conversationId,
      data: { tool: "external", errorCode: reason },
    }).catch(() => {});
    return;
  }
  console.error(`External tool of conversation ${turn.conversationId} left out of the turn: name_conflict`);
  await record({
    level: "warn",
    code: "agent.tool_name_conflict",
    clientId: turn.clientId,
    subjectType: "conversation",
    subjectId: turn.conversationId,
    ...(typeof key === "string" && EVENT_ID.test(key) ? { data: { key } } : {}),
  }).catch(() => {});
}
