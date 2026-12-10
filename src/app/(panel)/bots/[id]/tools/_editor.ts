// What the editor's client code shares with the server around it. It lives with the template; this file
// only checks it against the core.
import type { ContextSource as CoreContextSource } from "@/cores/tools";
import type { ContextSource } from "@/ui/templates/tools/webhook-editor";

export { CONTEXT_SOURCES, EXAMPLE_SCHEMA, MAX_PROPERTIES, propertyNames } from "@/ui/templates/tools/webhook-editor";
export type { ContextRow, ToolEditorValues } from "@/ui/templates/tools/webhook-editor";

// The editor offers every source the core accepts and no other: the build breaks if either list changes alone.
export const CONTEXT_SOURCES_MATCH_CORE: [ContextSource] extends [CoreContextSource] ? ([CoreContextSource] extends [ContextSource] ? true : never) : never = true;
