import type { WebhookHeaderInput } from "../leads/lead-form";
import { safeWebhookHeaders } from "../leads/LeadFormTemplate";
import { WebhookEditorForm } from "./WebhookEditorForm";
import type { WebhookEditorProps, WebhookFormState } from "./WebhookEditorForm";
import type { ToolEditorValues } from "./webhook-editor";

export type { WebhookEditorProps, WebhookEditorTexts, WebhookFormAction, WebhookFormState } from "./WebhookEditorForm";

/** The editor's props as a caller holds them: headers that may still carry a secret's value, which this makes safe. */
export type WebhookEditorTemplateProps = Omit<WebhookEditorProps, "initial" | "initialState"> & {
  initial: ToolEditorValues<WebhookHeaderInput>;
  /** The result the editor opens with; its `values` are made safe too. */
  initialState?: WebhookFormState<WebhookHeaderInput>;
};

/** A values object with its secrets' values dropped: a secret keeps its name only. */
function safeValues(values: ToolEditorValues<WebhookHeaderInput>): ToolEditorValues {
  return { ...values, headers: safeWebhookHeaders(values.headers) };
}

/**
 * The webhook editor of a bot's tool, with its test and delete when the tool is saved. Admin only. A Server
 * Component on purpose: its form is client code, so everything passed to it reaches the browser; every way
 * a header comes in (`initial`, and the `values` of `initialState`) is made safe here first.
 */
export function WebhookEditorTemplate({ initial, initialState, ...props }: WebhookEditorTemplateProps) {
  const state: WebhookFormState | undefined =
    initialState === undefined ? undefined : { ...initialState, values: initialState.values === undefined ? undefined : safeValues(initialState.values) };
  return <WebhookEditorForm {...props} initial={safeValues(initial)} initialState={state} />;
}
