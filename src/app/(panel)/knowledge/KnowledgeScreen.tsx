"use client";

import { useActionState } from "react";

import type { AddDocumentError } from "@/ui/templates/knowledge/AddDocumentDialog";
import { KnowledgeDocumentsTemplate, type KnowledgeDocumentsTemplateProps } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

import type { AddTextState, AgentState } from "./actions";

type KnowledgeScreenProps = Omit<KnowledgeDocumentsTemplateProps, "add" | "agent"> & {
  add: {
    /** The route that receives the file form. */
    uploadUrl: string;
    limits: { text: number };
    /** A file refusal the upload route redirected back with, and the constant key that opens the dialog on load. */
    error?: AddDocumentError;
    openKey?: string;
    /** From an unanswered question: the dialog opens on the text form with these already written. */
    initialMode?: "text";
    values?: { name: string; text: string };
  };
  /** The page binds the bot. */
  textAction: (previous: AddTextState, formData: FormData) => Promise<AddTextState>;
  /** Only for the admin: a client user's page never receives it. */
  agent?: { enabled: boolean; inUse: boolean; action: (previous: AgentState, formData: FormData) => Promise<AgentState> };
};

/** Nothing to run: keeps the hook below unconditional for a page that has no agent switch. */
const idle = async (state: AgentState): Promise<AgentState> => state;

export function KnowledgeScreen({ add, textAction, agent, ...template }: KnowledgeScreenProps) {
  const [text, dispatchText] = useActionState(textAction, {});
  const [saved, dispatchAgent] = useActionState(agent?.action ?? idle, {});

  return (
    <KnowledgeDocumentsTemplate
      {...template}
      add={{
        upload: { url: add.uploadUrl },
        textAction: dispatchText,
        // A failed text add reopens the dialog with its own key and the fields as they were typed.
        openKey: text.openKey ?? add.openKey,
        error: text.error ?? add.error,
        initialMode: add.initialMode,
        // What was typed in a refused add wins over what the question started the form with.
        values: text.values ?? add.values,
        limits: add.limits,
      }}
      agent={agent && { enabled: agent.enabled, inUse: agent.inUse, action: dispatchAgent, notice: saved.notice }}
    />
  );
}
