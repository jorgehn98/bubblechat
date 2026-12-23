"use client";

import type { AddDocumentError } from "@/ui/templates/knowledge/AddDocumentDialog";
import { KnowledgeDocumentsTemplate, type KnowledgeDocumentsTemplateProps } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";
import { SearchModelsCards, type SearchModelsCardsProps } from "@/ui/templates/knowledge/SearchModelsCards";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../_attempts";
import type { AddTextState, AgentState, EmbeddingState, RerankState } from "./actions";

/** The admin's cards of the search models: what the page read, and the actions it bound to the bot. */
export type SearchModelsSetup = Omit<SearchModelsCardsProps, "embedding" | "rerank"> & {
  embedding: { values: SearchModelsCardsProps["embedding"]["values"]; action: (previous: EmbeddingState, formData: FormData) => Promise<EmbeddingState> };
  rerank: { values: SearchModelsCardsProps["rerank"]["values"]; action: (previous: RerankState, formData: FormData) => Promise<RerankState> };
};

type KnowledgeScreenProps = Omit<KnowledgeDocumentsTemplateProps, "add" | "agent" | "models"> & {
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
  /** Only for the admin, like the agent switch. */
  models?: SearchModelsSetup;
};

/** Nothing to run: keeps the hook below unconditional for a page that has no agent switch. */
const idle = async (state: AgentState): Promise<AgentState> => state;

const unsent: AddTextState = {};

export function KnowledgeScreen({ add, textAction, agent, models, ...template }: KnowledgeScreenProps) {
  const [text, dispatchText] = useFormAction(textAction, unsent);
  // The file's refusal comes in the URL, which a text add does not change: any answer to a text puts it behind.
  const refusedFile = text === unsent ? add : undefined;
  const [saved, dispatchAgent] = useFormAction(agent?.action ?? idle, {});
  const [embedding, dispatchEmbedding] = useFormAction<EmbeddingState, FormData>(models?.embedding.action ?? idle, {});
  const [rerank, dispatchRerank] = useFormAction<RerankState, FormData>(models?.rerank.action ?? idle, {});
  // Uncontrolled fields: a fresh mount after each result shows what it carries, as typed or as saved.
  const [embeddingAttempt] = useAttempts(embedding);
  const [rerankAttempt] = useAttempts(rerank);

  return (
    <KnowledgeDocumentsTemplate
      {...template}
      add={{
        upload: { url: add.uploadUrl },
        textAction: dispatchText,
        // A failed text add reopens the dialog with its own key and the fields as they were typed.
        openKey: text.openKey ?? refusedFile?.openKey,
        error: text.error ?? refusedFile?.error,
        initialMode: add.initialMode,
        // What was typed in a refused add wins over what the question started the form with.
        values: text.values ?? add.values,
        limits: add.limits,
      }}
      agent={agent && { enabled: agent.enabled, inUse: agent.inUse, action: dispatchAgent, notice: saved.notice }}
      models={
        models && (
          <SearchModelsCards
            modelsUrl={models.modelsUrl}
            providersUrls={models.providersUrls}
            texts={models.texts}
            embedding={{ ...embedding, values: embedding.values ?? models.embedding.values, action: dispatchEmbedding, formKey: embeddingAttempt }}
            rerank={{ ...rerank, values: rerank.values ?? models.rerank.values, action: dispatchRerank, formKey: rerankAttempt }}
          />
        )
      }
    />
  );
}
