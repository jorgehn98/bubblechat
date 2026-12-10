"use client";

import { useActionState, useState } from "react";

import { Field } from "@/ui/controls/Field";
import { FileInput } from "@/ui/controls/FileInput";
import type { FileInputTexts } from "@/ui/controls/FileInput";
import { Input } from "@/ui/controls/Input";
import { Textarea } from "@/ui/controls/Textarea";
import { Card } from "@/ui/data/Card";
import { ConfirmDialog } from "@/ui/feedback/ConfirmDialog";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { Col, Grid } from "@/ui/layout/Grid";
import { CoatInput } from "@/ui/templates/clients/CoatInput";
import { SettingsFrame, type SettingsHrefs } from "@/ui/templates/settings/SettingsFrame";
import { SubmitButton } from "@/ui/templates/SubmitButton";
import type { Messages } from "@/platform/i18n";

import type { BrandingState, BrandingValues, LogoState, SettingsState, SettingsValues } from "./actions";
import styles from "./settings.module.css";

/** The core's limit (MAX_LOGO_BYTES): checked here too so a large file never reaches the action body limit. */
const MAX_LOGO_BYTES = 256 * 1024;

type SettingsScreenProps = {
  texts: Messages["settings"];
  /** The header and tabs of Ajustes; this page is its General tab. */
  frame: Messages["settingsFrame"];
  hrefs: SettingsHrefs;
  /** Text of the too_large error, for the check before upload. */
  tooLarge: string;
  fileTexts: FileInputTexts;
  values: SettingsValues;
  logoUrl?: string;
  /** Set when the saved accent reads like the error red (DESIGN §9). */
  accentWarning?: string;
  settingsAction: (previous: SettingsState, formData: FormData) => Promise<SettingsState>;
  logoAction: (previous: LogoState, formData: FormData) => Promise<LogoState>;
  /** The widgets' default Powered by, as stored (the factory default while never set). */
  brandingValues: BrandingValues;
  brandingAction: (previous: BrandingState, formData: FormData) => Promise<BrandingState>;
};

/**
 * Instance settings. There is no template for it in the kit: it follows ClientFormTemplate
 * (header, then the form card in the main column and a side card), with the logo in the side column.
 */
export function SettingsScreen({
  texts,
  frame,
  hrefs,
  tooLarge,
  fileTexts,
  values,
  logoUrl,
  accentWarning,
  settingsAction,
  logoAction,
  brandingValues,
  brandingAction,
}: SettingsScreenProps) {
  const [state, formAction] = useActionState(settingsAction, {});
  const [logoState, logoFormAction] = useActionState(logoAction, {});
  const [brandingState, brandingFormAction] = useActionState(brandingAction, {});
  const branding = brandingState.values ?? brandingValues;
  const brandingErrors = brandingState.errors ?? {};
  const b = texts.defaultBranding;
  const [tooBig, setTooBig] = useState(false);
  const shown = state.values ?? values;
  const errors = state.errors ?? {};
  const logoError = tooBig ? tooLarge : logoState.error;

  return (
    <SettingsFrame texts={{ ...frame, subtitle: texts.subtitle }} current="general" hrefs={hrefs}>
      {accentWarning !== undefined && <InlineAlert tone="warn">{accentWarning}</InlineAlert>}
      <Grid>
        <Col>
          <form action={formAction} className={styles.formWrap}>
            <Card title={texts.formTitle} footer={<SubmitButton pendingLabel={texts.submitting}>{texts.submit}</SubmitButton>}>
              <div className={styles.fields}>
                {state.notice !== undefined && (
                  // InlineAlert's role prop, not a DOM element that could be an <output>.
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                  <InlineAlert tone="success" role="status">
                    {state.notice}
                  </InlineAlert>
                )}
                {state.formError !== undefined && (
                  <InlineAlert tone="danger" role="alert">
                    {state.formError}
                  </InlineAlert>
                )}
                <Field label={texts.panelName} help={texts.panelNameHelp} error={errors.panelName}>
                  {(p) => <Input {...p} name="panelName" maxLength={60} autoComplete="off" defaultValue={shown.panelName} />}
                </Field>
                <Field label={texts.accent} help={texts.accentHelp} error={errors.accent}>
                  {(p) => <CoatInput {...p} name="accent" required={false} defaultValue={shown.accent} placeholder="#RRGGBB" />}
                </Field>
                <Field label={texts.sourceUrl} help={texts.sourceUrlHelp} error={errors.sourceUrl}>
                  {(p) => <Input {...p} name="sourceUrl" type="url" autoComplete="off" spellCheck={false} defaultValue={shown.sourceUrl} />}
                </Field>
                <Field label={texts.internalHosts} help={texts.internalHostsHelp} error={errors.internalHosts}>
                  {(p) => (
                    <Textarea
                      {...p}
                      name="internalHosts"
                      rows={4}
                      autoComplete="off"
                      spellCheck={false}
                      className={styles.mono}
                      defaultValue={shown.internalHosts}
                    />
                  )}
                </Field>
              </div>
            </Card>
          </form>
        </Col>
        <Col>
          <Card title={texts.logo.title}>
            <div className={styles.logo}>
              <p className={styles.help}>{texts.logo.help}</p>
              {logoState.notice !== undefined && (
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                <InlineAlert tone="success" role="status">
                  {logoState.notice}
                </InlineAlert>
              )}
              {logoUrl === undefined ? (
                <p className={styles.help}>{texts.logo.none}</p>
              ) : (
                <p className={styles.preview}>
                  {/* An admin-provided file served by /branding/logo, not a build asset. */}
                  {/* oxlint-disable-next-line nextjs/no-img-element */}
                  <img src={logoUrl} alt="" />
                  {texts.logo.current}
                </p>
              )}
              <form
                action={logoFormAction}
                className={styles.logo}
                onSubmit={(event) => {
                  const file = new FormData(event.currentTarget).get("logo");
                  const large = file instanceof File && file.size > MAX_LOGO_BYTES;
                  setTooBig(large);
                  if (large) event.preventDefault();
                }}
              >
                <input type="hidden" name="intent" value="upload" />
                <Field label={texts.logo.file} error={logoError}>
                  {(p) => <FileInput {...p} name="logo" accept="image/png,image/jpeg,image/webp" required texts={fileTexts} />}
                </Field>
                <span className={styles.actions}>
                  <SubmitButton variant="secondary" icon="plus" pendingLabel={texts.logo.uploading}>
                    {texts.logo.upload}
                  </SubmitButton>
                </span>
              </form>
              {logoUrl !== undefined && (
                <ConfirmDialog
                  trigger={{ label: texts.logo.remove, variant: "danger", size: "sm" }}
                  title={texts.logo.removeConfirm.title}
                  description={texts.logo.removeConfirm.description}
                  confirmLabel={texts.logo.removeConfirm.confirm}
                  cancelLabel={texts.logo.removeConfirm.cancel}
                  destructive
                  action={(formData) => {
                    formData.set("intent", "remove");
                    logoFormAction(formData);
                  }}
                />
              )}
            </div>
          </Card>
          <form action={brandingFormAction} className={styles.formWrap}>
            <Card
              title={b.title}
              footer={
                <SubmitButton variant="secondary" pendingLabel={b.submitting}>
                  {b.submit}
                </SubmitButton>
              }
            >
              <div className={styles.fields}>
                <p className={styles.help}>{b.help}</p>
                {brandingState.notice !== undefined && (
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                  <InlineAlert tone="success" role="status">
                    {brandingState.notice}
                  </InlineAlert>
                )}
                {brandingState.formError !== undefined && (
                  <InlineAlert tone="danger" role="alert">
                    {brandingState.formError}
                  </InlineAlert>
                )}
                <Field label={b.name} help={b.nameHelp} error={brandingErrors.name}>
                  {(p) => <Input {...p} name="name" maxLength={60} autoComplete="off" defaultValue={branding.name} />}
                </Field>
                <Field label={b.url} help={b.urlHelp} error={brandingErrors.url}>
                  {(p) => <Input {...p} name="url" type="url" autoComplete="off" spellCheck={false} defaultValue={branding.url} />}
                </Field>
              </div>
            </Card>
          </form>
        </Col>
      </Grid>
    </SettingsFrame>
  );
}