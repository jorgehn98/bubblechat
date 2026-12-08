import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import type { FormAction } from "../form-action";
import { CoatInput } from "./CoatInput";
import styles from "./clients.module.css";

export type ClientFormTexts = {
  title: string;
  subtitle: string;
  formTitle: string;
  name: string;
  namePlaceholder: string;
  coat: string;
  coatHelp: string;
  coatPlaceholder: string;
  submit: string;
  submitting: string;
  cancel: string;
  afterTitle: string;
  /** What happens once the client exists, one sentence each. */
  after: string[];
};

export type ClientFormTemplateProps = {
  texts: ClientFormTexts;
  /** Receives `name` and `coat` (#RRGGBB). */
  action: FormAction;
  cancelHref: string;
  /** Values to keep after a failed attempt. */
  values?: { name?: string; coat?: string };
  /** Per field, each saying how to fix it. */
  errors?: { name?: string; coat?: string };
  formError?: string;
  pending?: boolean;
};

/** New client: its name and its coat colour, with a live swatch. */
export function ClientFormTemplate({
  texts,
  action,
  cancelHref,
  values = {},
  errors = {},
  formError,
  pending = false,
}: ClientFormTemplateProps) {
  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <Grid>
        <Col>
          <form action={action} method="post" className={styles.formWrap}>
            <Card
              title={texts.formTitle}
              footer={
                <>
                  <Button variant="ink" href={cancelHref}>
                    {texts.cancel}
                  </Button>
                  <Button type="submit" variant="primary" loading={pending} loadingLabel={texts.submitting}>
                    {texts.submit}
                  </Button>
                </>
              }
            >
              <div className={styles.fields}>
                {formError !== undefined && (
                  <InlineAlert tone="danger" role="alert" className={styles.full}>
                    {formError}
                  </InlineAlert>
                )}
                <Field label={texts.name} error={errors.name}>
                  {(p) => (
                    <Input
                      {...p}
                      name="name"
                      required
                      autoComplete="organization"
                      placeholder={texts.namePlaceholder}
                      defaultValue={values.name}
                    />
                  )}
                </Field>
                <Field label={texts.coat} help={texts.coatHelp} error={errors.coat}>
                  {(p) => <CoatInput {...p} name="coat" defaultValue={values.coat} placeholder={texts.coatPlaceholder} />}
                </Field>
              </div>
            </Card>
          </form>
        </Col>
        <Col>
          <Card title={texts.afterTitle}>
            <ul className={styles.after}>
              {texts.after.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
        </Col>
      </Grid>
    </>
  );
}
