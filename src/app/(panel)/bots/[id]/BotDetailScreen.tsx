"use client";

import type { ReactNode } from "react";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { BotDetailTemplate, type BotDetailTemplateProps } from "@/ui/templates/bot/BotDetailTemplate";
import type { AgentPanelProps, AgentPanelTexts } from "@/ui/templates/bot/AgentPanel";
import { SpendCard, type SpendCardProps } from "@/ui/templates/bot/SpendCard";
import type { FormAction } from "@/ui/templates/form-action";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import type { BotAgentIntent, BotAgentState } from "./actions";

type BotDetailScreenProps = Omit<BotDetailTemplateProps, "agent" | "settings"> & {
  /** Only for the admin: a client user's page never receives the agent's data. */
  agent?: {
    values: AgentPanelProps["values"];
    versionsHref?: AgentPanelProps["versionsHref"];
    modelsUrl: AgentPanelProps["modelsUrl"];
    providersUrl: AgentPanelProps["providersUrl"];
    texts: AgentPanelTexts;
    tools?: AgentPanelProps["tools"];
    webhooks?: AgentPanelProps["webhooks"];
    mcpServers?: AgentPanelProps["mcpServers"];
    /** What the screen the admin comes from did (a tool deleted), until a command of this one runs. */
    notice?: AgentPanelProps["notice"];
  };
  /**
   * Only for the admin, like the agent: the cards of the Ajustes tab. The spend card goes first, without the parts
   * this screen's action fills in; `after` is what follows it (the retention card, which has its own action).
   */
  settings?: { spend: Omit<SpendCardProps, "save" | "remove" | "error" | "formError" | "notice" | "formKey">; after?: ReactNode };
  action: (previous: BotAgentState, formData: FormData) => Promise<BotAgentState>;
};

export function BotDetailScreen({ agent, settings, action, ...template }: BotDetailScreenProps) {
  const [state, dispatch] = useFormAction(action, {});
  // Only a save resets the Agente form, and its uncontrolled fields then need a fresh mount (of them alone) to show
  // the saved values. Pausing or resuming leaves what is typed there, unsaved, as it is. The cap field
  // is remounted the same way, to show the typed amount after a refusal and the saved one after a save.
  const [attempt] = useAttempts(state, (result) => result.intent === "save" || result.intent === "cap-save" || result.intent === "cap-remove");
  // The forms of the Agente and Ajustes tabs submit through the one action, tagged with their intent.
  const run =
    (intent: BotAgentIntent): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      dispatch(formData);
    };

  return (
    <ResultFocus result={state}>
      <BotDetailTemplate
        {...template}
        settings={
          settings && (
            <>
              <SpendCard
                {...settings.spend}
                value={state.spend?.value ?? settings.spend.value}
                save={run("cap-save")}
                remove={run("cap-remove")}
                error={state.spend?.error}
                formError={state.spend?.formError}
                notice={state.spend?.notice}
                formKey={attempt}
              />
              {settings.after}
            </>
          )
        }
        agent={
          agent && {
            ...agent,
            values: state.values ?? agent.values,
            action: run("save"),
            pauseAction: run("pause"),
            resumeAction: run("resume"),
            formKey: attempt,
            errors: state.errors,
            formError: state.formError,
            notice: state.intent === undefined ? agent.notice : state.notice,
          }
        }
      />
    </ResultFocus>
  );
}
