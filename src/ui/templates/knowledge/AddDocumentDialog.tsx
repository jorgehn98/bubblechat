import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Textarea } from "../../controls/Textarea";
import { Dialog } from "../../feedback/Dialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Tabs } from "../../navigation/Tabs";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./knowledge.module.css";

/** Why an upload was refused; nothing is stored (stage-02 §8). */
export type AddDocumentErrorCode = "too_large" | "too_many_pages" | "encrypted" | "no_text" | "too_much_text" | "unsupported_type";

export type AddDocumentTexts = {
  trigger: string;
  title: string;
  close: string;
  /** Always shown: only the text is kept, tables and images are lost. */
  note: string;
  modesLabel: string;
  modes: { file: string; text: string };
  /** The help carries the limits per type. */
  file: { label: string; help: string };
  name: { label: string; help: string };
  text: { label: string; help: string };
  submit: string;
  /** Extraction runs in the request, so it can take a while. */
  submitting: string;
  errors: Record<AddDocumentErrorCode, string>;
};

export type AddDocumentError = {
  /** The form that failed, which the dialog opens on. */
  mode: "file" | "text";
  code?: AddDocumentErrorCode;
  /** Server-side errors by field name. */
  fields?: { file?: string; name?: string; text?: string };
};

export type AddDocumentProps = {
  /** Field `file`. */
  fileAction: FormAction;
  /** Fields `name` and `text`. */
  textAction: FormAction;
  /** Opens the dialog on load; an `error` opens it anyway. */
  open?: boolean;
  error?: AddDocumentError;
  /** What the text form sent, to refill it after an error. */
  values?: { name?: string; text?: string };
};

const ACCEPT = ".txt,.md,.pdf,.docx";

/** "Añadir", the screen's primary: a dialog with two forms, a file or pasted text. */
export function AddDocumentDialog({
  fileAction,
  textAction,
  open = false,
  error,
  values,
  texts,
}: AddDocumentProps & { texts: AddDocumentTexts }) {
  const alert = (mode: "file" | "text") =>
    error?.mode === mode && error.code !== undefined ? (
      <InlineAlert tone="danger" role="alert">
        {texts.errors[error.code]}
      </InlineAlert>
    ) : undefined;
  const fields = error?.fields;
  const submit = (
    <div className={styles.submit}>
      <SubmitButton pendingLabel={texts.submitting}>{texts.submit}</SubmitButton>
    </div>
  );

  return (
    <Dialog
      trigger={{ label: texts.trigger, icon: "plus", variant: "primary" }}
      title={texts.title}
      closeLabel={texts.close}
      defaultOpen={open || error !== undefined}
      wide
    >
      <div className={styles.stack}>
        <InlineAlert tone="info">{texts.note}</InlineAlert>
        <Tabs
          label={texts.modesLabel}
          defaultTab={error?.mode}
          tabs={[
            {
              id: "file",
              label: texts.modes.file,
              panel: (
                <form action={fileAction} className={styles.stack}>
                  {alert("file")}
                  <Field label={texts.file.label} help={texts.file.help} error={error?.mode === "file" ? fields?.file : undefined}>
                    {(p) => <Input {...p} type="file" name="file" accept={ACCEPT} required />}
                  </Field>
                  {submit}
                </form>
              ),
            },
            {
              id: "text",
              label: texts.modes.text,
              panel: (
                <form action={textAction} className={styles.stack}>
                  {alert("text")}
                  <Field label={texts.name.label} help={texts.name.help} error={error?.mode === "text" ? fields?.name : undefined}>
                    {(p) => <Input {...p} name="name" defaultValue={values?.name} required />}
                  </Field>
                  <Field label={texts.text.label} help={texts.text.help} error={error?.mode === "text" ? fields?.text : undefined}>
                    {(p) => <Textarea {...p} name="text" rows={10} defaultValue={values?.text} required />}
                  </Field>
                  {submit}
                </form>
              ),
            },
          ]}
        />
      </div>
    </Dialog>
  );
}