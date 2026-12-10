import { ResultFocus } from "../../a11y/ResultFocus";
import { Field } from "../../controls/Field";
import { FileInput } from "../../controls/FileInput";
import type { FileInputTexts } from "../../controls/FileInput";
import { Input } from "../../controls/Input";
import { Textarea } from "../../controls/Textarea";
import { Dialog } from "../../feedback/Dialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Tabs } from "../../navigation/Tabs";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { UploadForm } from "./UploadForm";
import styles from "./knowledge.module.css";

/** Why an upload was refused; nothing is stored (stage-02 §8). */
export type AddDocumentErrorCode =
  | "too_large"
  | "too_many_pages"
  | "encrypted"
  | "no_text"
  | "too_much_text"
  | "unsupported_type"
  /** The bot already has 200 documents. */
  | "too_many_documents"
  /** The bot would pass 20,000 chunks. */
  | "too_many_chunks"
  /** The DOCX failed the zip central directory check (size, compression ratio, entries). */
  | "docx_rejected"
  | "extraction_failed"
  | "extraction_timeout"
  /** Another extraction is running and the queue is full. */
  | "extraction_busy";

export type AddDocumentTexts = {
  trigger: string;
  title: string;
  close: string;
  /** Always shown: only the text is kept, tables and images are lost. */
  note: string;
  modesLabel: string;
  modes: { file: string; text: string };
  /** The help carries the limits per type. */
  file: { label: string; help: string; /** The button and the line before a file is chosen, in the panel's language. */ picker: FileInputTexts };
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
  /** An already worded sentence, for a failure that has no code of its own. */
  message?: string;
  /** Server-side errors by field name. */
  fields?: { file?: string; name?: string; text?: string };
};

/**
 * How the file form submits. A Server Action caps its body at 1 MB, so the real
 * page posts the file to a route handler instead (`upload`): a plain multipart
 * POST that works without script. `fileAction` stays for the gallery.
 */
export type FileSubmit =
  | {
      /** Field `file`. */
      fileAction: FormAction;
      upload?: never;
    }
  | {
      fileAction?: never;
      /** The route that receives field `file`; `hidden` adds fields to the form. */
      upload: { url: string; hidden?: Record<string, string> };
    };

export type AddDocumentProps = FileSubmit & {
  /** Fields `name` and `text`. */
  textAction: FormAction;
  /**
   * A new value opens the dialog (Dialog's `openKey`): send a new one with
   * each failed result, or a constant to open it on load. An `error` alone
   * does not open it.
   */
  openKey?: string | number;
  error?: AddDocumentError;
  /**
   * What the text form sent, to refill it after an error: React resets a form
   * after its action, so without them the fields come back empty.
   */
  values?: { name?: string; text?: string };
  /**
   * The form the dialog opens on when there is no `error` to say it: `text` for "Añadir al conocimiento"
   * from an unanswered question, whose `values` come already written.
   */
  initialMode?: "file" | "text";
  /** `text`: the most characters of pasted text (stage-02 §8). */
  limits: { text: number };
};

const ACCEPT = ".txt,.md,.pdf,.docx";

/** "Añadir", the screen's primary: a dialog with two forms, a file or pasted text. */
export function AddDocumentDialog({
  fileAction,
  upload,
  textAction,
  openKey,
  error,
  values,
  initialMode,
  limits,
  texts,
}: AddDocumentProps & { texts: AddDocumentTexts }) {
  const alert = (mode: "file" | "text") =>
    error?.mode === mode && (error.code !== undefined || error.message !== undefined) ? (
      <InlineAlert tone="danger" role="alert">
        {error.code === undefined ? error.message : texts.errors[error.code]}
      </InlineAlert>
    ) : undefined;
  const fields = error?.fields;
  const fileFields = (
    <>
      {alert("file")}
      <Field label={texts.file.label} help={texts.file.help} error={error?.mode === "file" ? fields?.file : undefined}>
        {(p) => <FileInput {...p} name="file" accept={ACCEPT} required texts={texts.file.picker} />}
      </Field>
    </>
  );
  const submit = (
    <div className={styles.submit}>
      <SubmitButton pendingLabel={texts.submitting}>{texts.submit}</SubmitButton>
    </div>
  );

  return (
    // Around the dialog: its effect opens it first, then the focus goes to what was refused.
    <ResultFocus result={openKey} onLoad={error !== undefined}>
      <Dialog
        trigger={{ label: texts.trigger, icon: "plus", variant: "primary" }}
        title={texts.title}
        closeLabel={texts.close}
        openKey={openKey}
        wide
      >
        <div className={styles.stack}>
          <InlineAlert tone="info">{texts.note}</InlineAlert>
          <Tabs
            label={texts.modesLabel}
            defaultTab={error?.mode ?? initialMode}
            tabs={[
              {
                id: "file",
                label: texts.modes.file,
                panel:
                  upload === undefined ? (
                    <form action={fileAction} noValidate className={styles.stack}>
                      {fileFields}
                      {submit}
                    </form>
                  ) : (
                    <UploadForm url={upload.url} hidden={upload.hidden} submitLabel={texts.submit} pendingLabel={texts.submitting}>
                      {fileFields}
                    </UploadForm>
                  ),
              },
              {
                id: "text",
                label: texts.modes.text,
                panel: (
                  <form action={textAction} noValidate className={styles.stack}>
                    {alert("text")}
                    <Field label={texts.name.label} help={texts.name.help} error={error?.mode === "text" ? fields?.name : undefined}>
                      {(p) => <Input {...p} name="name" defaultValue={values?.name} required />}
                    </Field>
                    <Field label={texts.text.label} help={texts.text.help} error={error?.mode === "text" ? fields?.text : undefined}>
                      {(p) => <Textarea {...p} name="text" rows={10} defaultValue={values?.text} maxLength={limits.text} required />}
                    </Field>
                    {submit}
                  </form>
                ),
              },
            ]}
          />
        </div>
      </Dialog>
    </ResultFocus>
  );
}