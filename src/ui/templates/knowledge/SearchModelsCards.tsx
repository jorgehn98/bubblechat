import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Switch } from "../../controls/Switch";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import { ProviderFields, type ProviderFieldsTexts } from "../ProviderFields";
import fieldStyles from "../model-fields.module.css";
import { SubmitButton } from "../SubmitButton";
import styles from "./knowledge.module.css";

type ModelFieldTexts = {
  label: string;
  help: string;
  /** The link to OpenRouter's list of models. */
  link: string;
  /** Said to screen readers after the link: it opens a new tab. */
  newTab: string;
};

export type SearchModelsTexts = {
  embedding: {
    title: string;
    meta: string;
    model: ModelFieldTexts;
    /** Always shown: every embedding model of the instance must give vectors of this size. */
    dimensions: string;
    provider: ProviderFieldsTexts;
    save: string;
    saving: string;
    /** The button once an estimate is on screen: saving reindexes. */
    confirm: string;
  };
  rerank: {
    title: string;
    meta: string;
    state: { on: string; off: string };
    label: string;
    description: string;
    model: ModelFieldTexts;
    provider: ProviderFieldsTexts;
    save: string;
    saving: string;
  };
};

type Notice = { tone: "success" | "danger"; text: string };

export type EmbeddingSettingsProps = {
  values: { model: string; provider: string; providerMode: "prefer" | "only" };
  errors?: { model?: string; provider?: string };
  /** A change of model with documents to embed again: the estimate, and the key of the settings it is for (posted back as `confirm`). */
  confirm?: { key: string; text: string };
  notice?: Notice;
  /** Fields model, provider, providerMode and, once an estimate is shown, confirm. */
  action: FormAction;
  formKey?: number;
};

export type RerankSettingsProps = {
  values: { enabled: boolean; model: string; provider: string; providerMode: "prefer" | "only" };
  errors?: { model?: string; provider?: string };
  notice?: Notice;
  /** Fields rerankEnabled ("on" when checked), model, provider and providerMode. */
  action: FormAction;
  formKey?: number;
};

export type SearchModelsCardsProps = {
  embedding: EmbeddingSettingsProps;
  rerank: RerankSettingsProps;
  /** Where the admin looks up a model id; the panel keeps no list of them. */
  modelsUrl: string;
  /** The OpenRouter pages of the saved models' providers; none for a model not saved yet. */
  providersUrls: { embedding?: string; rerank?: string };
  texts: SearchModelsTexts;
};

function ModelField({ name, value, error, modelsUrl, texts, required }: { name: string; value: string; error?: string; modelsUrl: string; texts: ModelFieldTexts; required?: boolean }) {
  return (
    <div className={fieldStyles.group}>
      <Field label={texts.label} help={texts.help} error={error}>
        {(p) => <Input {...p} name={name} defaultValue={value} required={required} className={fieldStyles.input} autoComplete="off" spellCheck={false} />}
      </Field>
      {/* Outside the Field's help, which an error replaces. A new tab on purpose: the admin copies an id from there and comes back. */}
      <p className={fieldStyles.link}>
        <a href={modelsUrl} target="_blank" rel="noopener noreferrer" className={fieldStyles.helpLink}>
          {texts.link}
          <span className="bc-sr-only"> {texts.newTab}</span>
        </a>
      </p>
    </div>
  );
}

/**
 * Admin only: the models of a bot's knowledge search (KNO-D6, KNO-D14). The embedding model and its provider, tested
 * before they are saved and, when the model changes, confirmed against an estimate of the reindex; and the optional
 * reranker, off by default.
 */
export function SearchModelsCards({ embedding, rerank, modelsUrl, providersUrls, texts }: SearchModelsCardsProps) {
  const e = texts.embedding;
  const r = texts.rerank;
  return (
    <>
      <form key={`embedding-${embedding.formKey ?? 0}`} action={embedding.action}>
        <Card
          title={e.title}
          aside={<span className={styles.agentAside}>{e.meta}</span>}
          footer={<SubmitButton variant="secondary" pendingLabel={e.saving}>{embedding.confirm ? e.confirm : e.save}</SubmitButton>}
        >
          <div className={styles.stack}>
            <StatusSlot tone={embedding.notice?.tone}>{embedding.notice?.text}</StatusSlot>
            <InlineAlert tone="info">{e.dimensions}</InlineAlert>
            <ModelField name="model" value={embedding.values.model} error={embedding.errors?.model} modelsUrl={modelsUrl} texts={e.model} required />
            <ProviderFields
              names={{ slug: "provider", mode: "providerMode" }}
              values={{ slug: embedding.values.provider, mode: embedding.values.providerMode }}
              providersUrl={providersUrls.embedding}
              error={embedding.errors?.provider}
              texts={e.provider}
            />
            {embedding.confirm && (
              <>
                <InlineAlert tone="warn" role="alert">
                  {embedding.confirm.text}
                </InlineAlert>
                <Hidden values={{ confirm: embedding.confirm.key }} />
              </>
            )}
          </div>
        </Card>
      </form>
      <form key={`rerank-${rerank.formKey ?? 0}`} action={rerank.action}>
        <Card
          title={r.title}
          aside={
            <span className={styles.agentAside}>
              {r.meta}
              <StatusPill tone={rerank.values.enabled ? "ok" : "neutral"}>{rerank.values.enabled ? r.state.on : r.state.off}</StatusPill>
            </span>
          }
          footer={<SubmitButton variant="secondary" pendingLabel={r.saving}>{r.save}</SubmitButton>}
        >
          <div className={styles.stack}>
            <StatusSlot tone={rerank.notice?.tone}>{rerank.notice?.text}</StatusSlot>
            <Switch name="rerankEnabled" label={r.label} description={r.description} defaultChecked={rerank.values.enabled} />
            <ModelField name="model" value={rerank.values.model} error={rerank.errors?.model} modelsUrl={modelsUrl} texts={r.model} />
            <ProviderFields
              names={{ slug: "provider", mode: "providerMode" }}
              values={{ slug: rerank.values.provider, mode: rerank.values.providerMode }}
              providersUrl={providersUrls.rerank}
              error={rerank.errors?.provider}
              texts={r.provider}
            />
          </div>
        </Card>
      </form>
    </>
  );
}
