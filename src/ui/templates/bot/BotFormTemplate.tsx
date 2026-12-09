import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { AgentFields } from "./AgentFields";
import type { AgentFieldsTexts, AgentValues } from "./AgentFields";
import styles from "./bot.module.css";

export type BotFormTexts = AgentFieldsTexts & {
  back: string;
  title: string;
  subtitle?: string;
  formTitle: string;
  name: { label: string; help?: string };
  client: { label: string; help?: string; placeholder: string };
  submit: string;
  submitting: string;
};

export type BotFormTemplateProps = {
  /**
   * Creates the bot. Fields: name, clientId, systemPrompt, model,
   * fallbackModels[] (one per model, in order) and zdr ("on" when switched on,
   * absent otherwise). Admin only: the page must not render it for a client user.
   */
  action: FormAction;
  backHref: string;
  /** The clients a bot can be created for (the active ones). */
  clients: Array<{ id: string; label: string }>;
  /** The list of models the admin looks an id up in; opens in a new tab. */
  modelsUrl: string;
  /** Values to keep after a failed attempt. */
  values?: Partial<AgentValues> & { name?: string; clientId?: string };
  /** Per field, each saying how to fix it. */
  errors?: { name?: string; clientId?: string; systemPrompt?: string; model?: string; fallbackModels?: string };
  /** A failure that is not about one field. */
  formError?: string;
  texts: BotFormTexts;
};

/** New bot (admin only): its name, its client and its agent. */
export function BotFormTemplate({ action, backHref, clients, modelsUrl, values = {}, errors = {}, formError, texts }: BotFormTemplateProps) {
  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {texts.back}
        </Button>
      </div>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <Grid>
        <Col>
          <form action={action} className={styles.form}>
            <Card
              title={texts.formTitle}
              footer={
                <>
                  <span />
                  <SubmitButton pendingLabel={texts.submitting}>{texts.submit}</SubmitButton>
                </>
              }
            >
              <div className={styles.fields}>
                {formError !== undefined && (
                  <InlineAlert tone="danger" role="alert">
                    {formError}
                  </InlineAlert>
                )}
                <Field label={texts.name.label} help={texts.name.help} error={errors.name}>
                  {(p) => <Input {...p} name="name" required maxLength={120} defaultValue={values.name} />}
                </Field>
                <Field label={texts.client.label} help={texts.client.help} error={errors.clientId}>
                  {(p) => (
                    <Select {...p} name="clientId" required defaultValue={values.clientId ?? ""}>
                      <option value="" disabled>
                        {texts.client.placeholder}
                      </option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <AgentFields values={values} modelsUrl={modelsUrl} errors={errors} texts={texts} />
              </div>
            </Card>
          </form>
        </Col>
      </Grid>
    </>
  );
}
