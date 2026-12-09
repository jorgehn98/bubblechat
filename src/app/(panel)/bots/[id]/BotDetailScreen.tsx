"use client";

import { useActionState } from "react";

import { BotDetailTemplate, type BotDetailTemplateProps } from "@/ui/templates/bot/BotDetailTemplate";
import type { AgentPanelProps, AgentPanelTexts } from "@/ui/templates/bot/AgentPanel";
import type { FormAction } from "@/ui/templates/form-action";

import { useAttempts } from "../../_attempts";
import type { BotAgentIntent, BotAgentState } from "./actions";

type BotDetailScreenProps = Omit<BotDetailTemplateProps, "agent"> & {
  /** Only for the admin: a client user's page never receives the agent's data. */
  agent?: { values: AgentPanelProps["values"]; models: AgentPanelProps["models"]; texts: AgentPanelTexts; tools?: AgentPanelProps["tools"]; webhooks?: AgentPanelProps["webhooks"] };
  action: (previous: BotAgentState, formData: FormData) => Promise<BotAgentState>;
};

export function BotDetailScreen({ agent, action, ...template }: BotDetailScreenProps) {
  const [state, dispatch] = useActionState(action, {});
  // Only a save resets the Agente form, and an uncontrolled select then needs a fresh mount to show
  // the right model. Pausing or resuming leaves what is typed there, unsaved, as it is.
  const [attempt] = useAttempts(state, (result) => result.intent === "save");
  // The three forms of the Agente tab submit through the one action, tagged with their intent.
  const run =
    (intent: BotAgentIntent): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      dispatch(formData);
    };

  return (
    <BotDetailTemplate
      key={attempt}
      {...template}
      agent={
        agent && {
          ...agent,
          values: state.values ?? agent.values,
          action: run("save"),
          pauseAction: run("pause"),
          resumeAction: run("resume"),
          errors: state.errors,
          formError: state.formError,
          notice: state.notice,
        }
      }
    />
  );
}
