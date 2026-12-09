import { InlineAlert } from "../../feedback/InlineAlert";
import type { McpServerNotice } from "./mcp-server";

/** The result of an action, said next to where the admin did it: a refusal is an alert, a success a status. */
export function NoticeAlert({ notice }: { notice: McpServerNotice }) {
  return (
    // InlineAlert's role prop, not a DOM element that could be an <output>.
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
      {notice.text}
    </InlineAlert>
  );
}
