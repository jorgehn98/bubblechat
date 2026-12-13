import { isUuid } from "@/platform/domain";
import type { IdRecord } from "@/platform/events";

/**
 * The panel page of a subject, or null when its type has none or the page cannot be told from what the entry holds.
 * A tool lives under its bot, which only an event knows (`data.botId`); an appearance too, and its changes do not
 * say it, so it stays text. A user has no page of its own. An alert's page is its detail under Activity, admin only like it.
 */
export function subjectHref(type: string, id: string, data?: IdRecord): string | null {
  if (type === "instance.settings" || type === "appearances.defaults") return "/settings";
  if (!isUuid(id)) return null;
  switch (type) {
    case "client":
      return `/clients/${id}`;
    case "bot":
      return `/bots/${id}`;
    case "conversation":
      return `/conversations/${id}`;
    case "lead":
      return `/contacts/${id}`;
    case "knowledge_document":
      return `/knowledge/documents/${id}`;
    case "catalogue":
      return `/knowledge/catalogue?bot=${id}`;
    case "alert":
      return `/activity/alerts/${id}`;
    case "tool": {
      const botId = data?.botId;
      return typeof botId === "string" && isUuid(botId) ? `/bots/${botId}/tools/${id}` : null;
    }
    default:
      return null;
  }
}