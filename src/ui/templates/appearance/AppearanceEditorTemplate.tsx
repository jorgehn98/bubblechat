"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";

import { ResultFocus } from "../../a11y/ResultFocus";
import { parseHexColor } from "../../brand/accent";
import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { CopyButton } from "../../controls/CopyButton";
import { Field } from "../../controls/Field";
import fieldStyles from "../../controls/field.module.css";
import { FileInput } from "../../controls/FileInput";
import type { FileInputTexts } from "../../controls/FileInput";
import { IconButton } from "../../controls/IconButton";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Switch } from "../../controls/Switch";
import { Textarea } from "../../controls/Textarea";
import seg from "../../controls/segmented.module.css";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { Coat } from "../../data/Coat";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { Icon } from "../../icons/Icon";
import { PageHeader } from "../../layout/PageHeader";
import { Tabs } from "../../navigation/Tabs";
import { WidgetPreview } from "../../widget-preview/WidgetPreview";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./appearance.module.css";
import { coveredSharedSuffix } from "./shared-suffix";

export type WidgetTheme = "light" | "dark" | "visitor";
export type WidgetRadius = "sm" | "md" | "lg";
export type WelcomeButton = { label: string; kind: "message" | "link"; value: string };

/** What the widget says in one language. */
export type AppearanceLocaleTexts = {
  welcome: string;
  buttons: WelcomeButton[];
  /** Required: the widget always shows it (AI Act, art. 50). */
  aiNotice: string;
  privacy: string;
  contactNotice: string;
  statusPaused: string;
  statusUnavailable: string;
  statusLimit: string;
  privacyUrl: string;
  legalUrl: string;
  /** The launcher button's accessible name; empty uses the widget's default. */
  launcherLabel: string;
  /** The hint in the empty message box; empty uses the widget's default. */
  inputPlaceholder: string;
  /** The proactive bubble's message; empty uses the widget's default. */
  proactiveMessage: string;
};

export type AppearanceValues = {
  name: string;
  domains: string[];
  coat: string;
  theme: WidgetTheme;
  position: "left" | "right";
  radius: WidgetRadius;
  conversationPersistence: boolean;
  /** The proactive bubble: off by default; the delay is kept as typed until the form is submitted. */
  proactive: { enabled: boolean; trigger: "after_delay" | "idle"; delaySeconds: string };
  /** By locale code, e.g. { es: …, en: … }. */
  texts: Record<string, AppearanceLocaleTexts>;
  poweredBy: { mode: "inherit" | "override" | "hide"; name: string; url: string };
};

/**
 * A language of the editor, with the words the widget itself writes in it (the preview shows them), and the launcher
 * label and input placeholder it uses when the appearance leaves them empty.
 */
export type PreviewLocale = {
  code: string;
  label: string;
  widget: {
    ai: string;
    poweredBy: string;
    privacy: string;
    legal: string;
    launcherLabel: string;
    inputPlaceholder: string;
    proactiveMessage: string;
  };
};

export type AppearanceImageTexts = {
  /** The file field's label. */
  label: string;
  /** Next to the current image. */
  current: string;
  /** Shown instead of the image when there is none. */
  none: string;
  /** The "remove the current one" checkbox. */
  remove: string;
};

export type AppearanceEditorTexts = {
  back?: string;
  readOnly: string;
  identity: {
    title: string;
    name: string;
    nameHelp: string;
    domains: string;
    domainsHelp: string;
    domainsEmpty: string;
    domainAdd: string;
    domainAddButton: string;
    /** Prefix of each remove button's name. */
    domainRemove: string;
    /** The warning of a domain that is a shared hosting suffix; `{domain}` is the entry. */
    domainShared: string;
  };
  style: {
    title: string;
    coat: string;
    coatHelp: string;
    coatInvalid: string;
    theme: string;
    themes: Record<WidgetTheme, string>;
    position: string;
    positions: { left: string; right: string };
    radius: string;
    radii: Record<WidgetRadius, string>;
    conversationPersistence: string;
    conversationPersistenceHelp: string;
  };
  images: {
    title: string;
    /** One line for both: formats, size limit, no SVG. */
    help: string;
    /** The words of both file fields. */
    file: FileInputTexts;
    logo: AppearanceImageTexts;
    avatar: AppearanceImageTexts;
  };
  proactive: {
    title: string;
    enabled: string;
    enabledHelp: string;
    trigger: string;
    triggers: { after_delay: string; idle: string };
    triggerHelp: string;
    delay: string;
    delayHelp: string;
  };
  copy: {
    title: string;
    meta: string;
    tabs: string;
    welcome: string;
    buttons: string;
    button: string;
    buttonLabel: string;
    buttonKind: string;
    kinds: { message: string; link: string };
    buttonValue: { message: string; link: string };
    addButton: string;
    removeButton: string;
    aiNotice: string;
    aiNoticeHelp: string;
    aiNoticeRequired: string;
    /** Read after a language's tab name when one of its fields has an error. */
    tabError: string;
    privacy: string;
    privacyHelp: string;
    contactNotice: string;
    contactNoticeHelp: string;
    status: string;
    statusPaused: string;
    statusUnavailable: string;
    statusLimit: string;
    privacyUrl: string;
    legalUrl: string;
    launcherLabel: string;
    /** Says it is what screen readers announce for the chat button, and that empty uses the default. */
    launcherLabelHelp: string;
    inputPlaceholder: string;
    inputPlaceholderHelp: string;
    proactiveMessage: string;
    proactiveMessageHelp: string;
  };
  poweredBy: {
    title: string;
    mode: string;
    modes: { inherit: string; override: string; hide: string };
    inheritHelp: string;
    name: string;
    url: string;
    note: string;
  };
  snippet: { title: string; help: string; copy: string; copied: string; copyFailed: string };
  preview: {
    title: string;
    label: string;
    language: string;
    show: string;
    hide: string;
  };
  save: string;
  saving: string;
};

export type AppearanceEditorTemplateProps = {
  /** The appearance's name as saved: the h1. */
  title: string;
  subtitle?: string;
  backHref?: string;
  /** Client users edit only the texts: identity, style and signature are read-only. */
  canEditStyle: boolean;
  initial: AppearanceValues;
  /** The version of the values on screen, posted as `version` so a save over somebody else's is refused. Omit it while creating. */
  version?: string;
  /** Domains that would authorise other people's sites: listing one warns, and still saves. */
  sharedSuffixes: readonly string[];
  locales: PreviewLocale[];
  /** The instance's signature, used when the appearance inherits it. */
  instanceName: string;
  /**
   * The embed code, ready to copy. Omit it while creating: an appearance with
   * no id yet has no snippet, and its card is not rendered.
   */
  snippet?: string;
  /** The «Probar» view of the saved appearance (decision 0019). Omit it while creating: there is nothing to try yet. */
  tryIt?: { href: string; label: string };
  /**
   * The Images card: the current logo and avatar (same-origin URLs, absent
   * when there is none). Omit it while creating: images need the appearance's
   * id, so the card is not rendered. Client users can edit it.
   */
  images?: { logo?: string; avatar?: string };
  /**
   * Saves everything. Fields: name, domains[], coat, theme, position, radius,
   * texts.<code>.<key>, texts.<code>.buttons.<i>.{label,kind,value},
   * poweredBy.{mode,name,url}, conversationPersistence ("on" when checked, absent otherwise),
   * and the Images card: logo and avatar (files:
   * PNG, JPEG or WebP), logo.remove and avatar.remove ("on" when checked,
   * absent otherwise, and only present while there is a current image).
   * A file replaces the image and wins over its remove checkbox; an empty file
   * input (no file chosen) means "keep it".
   * With `canEditStyle=false` the identity, style and signature fieldsets are
   * disabled and do not submit name, domains, coat, theme, position, radius,
   * conversationPersistence or poweredBy.*: the server must ignore their absence
   * (keep the stored values), never read it as "cleared". Texts and images stay editable.
   */
  action: FormAction;
  /** Server-side errors by field name (the names above, e.g. `logo`, `avatar`, `radius`). */
  errors?: Partial<Record<string, string>>;
  /**
   * Raise it with every refused attempt: the languages tabs reopen on the first language that has
   * an error, even when the person had moved to another tab and the errors are the same as last time.
   */
  attempt?: number;
  /** Result of the last save: a refusal is shown above the fields, a confirmation in the save bar. */
  notice?: { tone: "success" | "danger"; text: string };
  texts: AppearanceEditorTexts;
};

/**
 * React resets a form when its action ends. Every field of this editor is controlled by its state,
 * which already holds what was sent, so a reset can only do harm: it puts each radio and select back
 * on what the first render had (React keeps the `value` attribute of text fields in step, not
 * `checked` or `selected`), the state still says otherwise and the next save posts the stale
 * choice. The reset is cancelled; what belongs to the form alone, the chosen files and the "remove
 * the current one" ticks, is cleared by hand, as a reset would have.
 */
function keepControlledFields(event: FormEvent<HTMLFormElement>, controlled: { conversationPersistence: boolean; proactiveEnabled: boolean }) {
  event.preventDefault();
  for (const field of event.currentTarget.elements) {
    if (!(field instanceof HTMLInputElement)) continue;
    if (field.type === "file") field.value = "";
    else if (field.type === "checkbox") {
      if (field.name === "conversationPersistence") field.checked = controlled.conversationPersistence;
      else if (field.name === "proactive.enabled") field.checked = controlled.proactiveEnabled;
      else field.checked = false;
    }
  }
}

const withDomain = (domains: string[], domain: string) => (domains.includes(domain) ? domains : [...domains, domain]);

/**
 * Appearance editor with a live preview. Holds the form state so the preview
 * follows every keystroke; posts the whole form to `action`.
 */
export function AppearanceEditorTemplate({
  title,
  subtitle,
  backHref,
  canEditStyle,
  initial,
  version,
  sharedSuffixes,
  locales,
  instanceName,
  snippet,
  tryIt,
  images,
  action,
  errors: refused,
  attempt = 0,
  notice,
  texts,
}: AppearanceEditorTemplateProps) {
  const [values, setValues] = useState(initial);
  const [domainDraft, setDomainDraft] = useState("");
  // The buttons removed since the attempt was refused, in order: its errors go by place, and removing a button moves the rest.
  const [removed, setRemoved] = useState<{ attempt: number; buttons: Array<{ code: string; place: number }> }>({ attempt, buttons: [] });
  // The confirmation stays beside Save, always in view, so it is only shown while the editor holds what was sent: it
  // goes with the first change, also one made while the save was on its way.
  const [posted, setPosted] = useState(initial);
  const [told, setTold] = useState({ notice, values: posted });
  if (told.notice !== notice) setTold({ notice, values: posted });
  const refusal = notice?.tone === "danger" ? notice.text : undefined;
  const confirmation = notice?.tone === "success" && told.values === values && domainDraft === "" ? notice.text : undefined;
  const [previewCode, setPreviewCode] = useState(locales[0]?.code ?? "");
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewId = useId();
  const previewTitleId = useId();
  const set = <K extends keyof AppearanceValues>(key: K, value: AppearanceValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));
  const setCopy = (code: string, patch: Partial<AppearanceLocaleTexts>) =>
    setValues((v) => ({ ...v, texts: { ...v.texts, [code]: { ...v.texts[code]!, ...patch } } }));

  // A domain typed and not added is saved too, as if it had been: the field would go on showing it.
  const submit: FormAction = (formData) => {
    const domain = domainDraft.trim().toLowerCase();
    let sent = values;
    if (domain && !values.domains.includes(domain)) {
      formData.append("domains", domain);
      sent = { ...values, domains: withDomain(values.domains, domain) };
      // What is edited while the save is on its way stays.
      setValues((v) => (v === values ? sent : { ...v, domains: withDomain(v.domains, domain) }));
    }
    setPosted(sent);
    setDomainDraft("");
    return action(formData);
  };

  const errors = Object.fromEntries(
    Object.entries(refused ?? {}).flatMap(([key, error]) => {
      const [, code, at, field] = /^texts\.([^.]+)\.buttons\.(\d+)\.(.+)$/.exec(key) ?? [];
      if (code === undefined || removed.attempt !== attempt) return [[key, error]];
      let place = Number(at);
      for (const button of removed.buttons) {
        if (button.code !== code || button.place > place) continue;
        if (button.place === place) return [];
        place -= 1;
      }
      return [[`texts.${code}.buttons.${place}.${field}`, error]];
    }),
  );
  const shown = values.texts[previewCode];
  const words = (locales.find((l) => l.code === previewCode) ?? locales[0])?.widget;
  // As the widget: only an https link is shown.
  const links = [
    [words?.privacy, shown?.privacyUrl],
    [words?.legal, shown?.legalUrl],
  ].flatMap(([label, url]) => (label && url?.trim().startsWith("https://") ? [label] : []));
  const powered =
    values.poweredBy.mode === "hide"
      ? undefined
      : {
          label: words?.poweredBy ?? "",
          name: (values.poweredBy.mode === "override" && values.poweredBy.name.trim()) || instanceName,
        };
  const coatError = parseHexColor(values.coat) === null ? texts.style.coatInvalid : errors.coat;
  const s = texts.style;
  const p = texts.poweredBy;
  const errorKeys = Object.keys(errors);
  const hasTextError = (code: string) => errorKeys.some((key) => key.startsWith(`texts.${code}.`));
  // Open the first language with an error, so the person sees what to fix.
  const firstWithError = locales.find((l) => hasTextError(l.code) || initial.texts[l.code]?.aiNotice.trim() === "");


  return (
    <>
      {backHref !== undefined && texts.back !== undefined && (
        <div>
          <Button variant="ink" href={backHref} icon="chevron-left">
            {texts.back}
          </Button>
        </div>
      )}
      <PageHeader
        title={title}
        subtitle={subtitle}
        aside={
          tryIt && (
            <Button variant="secondary" href={tryIt.href} reload icon="chat">
              {tryIt.label}
            </Button>
          )
        }
      />
      <div className={styles.layout}>
        <section className={styles.previewCol} aria-labelledby={previewTitleId}>
          <div className={styles.previewHead}>
            <h2 id={previewTitleId} className={styles.h2}>
              {texts.preview.title}
            </h2>
            {locales.length > 1 && (
              <Choice
                legend={texts.preview.language}
                legendHidden
                name={`${previewId}-lang`}
                value={previewCode}
                options={locales.map((l) => ({ value: l.code, label: l.label }))}
                onChange={setPreviewCode}
              />
            )}
          </div>
          <Button
            className={styles.toggle}
            icon="chat"
            aria-expanded={previewOpen}
            aria-controls={previewId}
            onClick={() => setPreviewOpen(!previewOpen)}
          >
            {previewOpen ? texts.preview.hide : texts.preview.show}
          </Button>
          <div id={previewId} className={cx(styles.stage, !previewOpen && styles.collapsed)}>
            <WidgetPreview
              label={texts.preview.label}
              coat={values.coat}
              theme={values.theme === "visitor" ? undefined : values.theme}
              position={values.position}
              radius={values.radius}
              lang={previewCode}
              title={values.name}
              // The saved images, in the widget's order: a file chosen and not yet saved is not shown.
              image={images?.avatar ?? images?.logo}
              aiTag={words?.ai ?? ""}
              aiNotice={shown?.aiNotice ?? ""}
              privacy={shown?.privacy}
              links={links}
              welcome={shown?.welcome}
              buttons={shown?.buttons.map((b) => b.label).filter(Boolean)}
              inputPlaceholder={shown?.inputPlaceholder.trim() || (words?.inputPlaceholder ?? "")}
              poweredBy={powered}
            />
          </div>
        </section>

        {/* The server validates and says which field to fix: the browser's own check would block the
            submit with no message when the bad value sits in a hidden language tab. */}
        <form action={submit} onReset={(event) => keepControlledFields(event, { conversationPersistence: values.conversationPersistence, proactiveEnabled: values.proactive.enabled })} noValidate className={styles.form}>
          {version !== undefined && <input type="hidden" name="version" value={version} />}
          <StatusSlot tone="danger">{refusal}</StatusSlot>
          {!canEditStyle && <InlineAlert tone="info">{texts.readOnly}</InlineAlert>}

          <Card title={texts.identity.title}>
            <fieldset disabled={!canEditStyle} className={styles.plain}>
              <Field label={texts.identity.name} help={texts.identity.nameHelp} error={errors.name}>
                {(f) => <Input {...f} name="name" value={values.name} onChange={(e) => set("name", e.target.value)} />}
              </Field>
              <Domains
                domains={values.domains}
                onChange={(change) => setValues((v) => ({ ...v, domains: change(v.domains) }))}
                draft={domainDraft}
                onDraftChange={setDomainDraft}
                error={errors.domains}
                // Only whoever can change the domains is told about them.
                sharedSuffixes={canEditStyle ? sharedSuffixes : []}
                texts={texts.identity}
              />
            </fieldset>
          </Card>

          <Card title={s.title}>
            <fieldset disabled={!canEditStyle} className={styles.plain}>
              <Field label={s.coat} help={s.coatHelp} error={coatError}>
                {(f) => (
                  <span className={styles.coatRow}>
                    <Coat color={values.coat} size="lg" />
                    <Input
                      {...f}
                      name="coat"
                      value={values.coat}
                      onChange={(e) => set("coat", e.target.value.trim())}
                      className={styles.hex}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </span>
                )}
              </Field>
              <Choice
                legend={s.theme}
                name="theme"
                value={values.theme}
                options={(["light", "dark", "visitor"] as const).map((v) => ({ value: v, label: s.themes[v] }))}
                onChange={(v) => set("theme", v)}
              />
              <Choice
                legend={s.position}
                name="position"
                value={values.position}
                options={(["left", "right"] as const).map((v) => ({ value: v, label: s.positions[v] }))}
                onChange={(v) => set("position", v)}
              />
              <Choice
                legend={s.radius}
                name="radius"
                value={values.radius}
                options={(["sm", "md", "lg"] as const).map((v) => ({ value: v, label: s.radii[v] }))}
                onChange={(v) => set("radius", v)}
              />
              <input type="hidden" name="conversationPersistence.present" value="1" />
              <Checkbox
                name="conversationPersistence"
                value="on"
                checked={values.conversationPersistence}
                onChange={(e) => set("conversationPersistence", e.target.checked)}
                label={s.conversationPersistence}
                description={s.conversationPersistenceHelp}
              />
            </fieldset>
          </Card>

          <Card title={texts.proactive.title}>
            <fieldset disabled={!canEditStyle} className={styles.plain}>
              <Switch
                name="proactive.enabled"
                label={texts.proactive.enabled}
                description={texts.proactive.enabledHelp}
                checked={values.proactive.enabled}
                onChange={(e) => set("proactive", { ...values.proactive, enabled: e.currentTarget.checked })}
              />
              <Choice
                legend={texts.proactive.trigger}
                name="proactive.trigger"
                value={values.proactive.trigger}
                options={(["after_delay", "idle"] as const).map((v) => ({ value: v, label: texts.proactive.triggers[v] }))}
                onChange={(trigger) => set("proactive", { ...values.proactive, trigger })}
                error={errors["proactive.trigger"]}
              />
              <p className={styles.help}>{texts.proactive.triggerHelp}</p>
              <Field label={texts.proactive.delay} help={texts.proactive.delayHelp} error={errors["proactive.delaySeconds"]}>
                {(f) => (
                  <Input
                    {...f}
                    name="proactive.delaySeconds"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={300}
                    step={1}
                    value={values.proactive.delaySeconds}
                    onChange={(e) => set("proactive", { ...values.proactive, delaySeconds: e.target.value })}
                  />
                )}
              </Field>
            </fieldset>
          </Card>

          {images !== undefined && <Images current={images} errors={errors} texts={texts.images} />}

          <Card title={texts.copy.title}>
            <p className={cx(styles.help, styles.lead)}>{texts.copy.meta}</p>
            <Tabs
              key={attempt}
              label={texts.copy.tabs}
              defaultTab={firstWithError?.code ?? locales[0]?.code}
              tabs={locales.map((l) => ({
                id: l.code,
                label: hasTextError(l.code) ? (
                  <span className={styles.tabError}>
                    {l.label}
                    <Icon name="alert" size="sm" />
                    <span className="bc-sr-only">{texts.copy.tabError}</span>
                  </span>
                ) : (
                  l.label
                ),
                panel: (
                  <LocaleFields
                    code={l.code}
                    defaults={l.widget}
                    value={values.texts[l.code]!}
                    onChange={(patch) => setCopy(l.code, patch)}
                    onButtonRemoved={(place) =>
                      setRemoved((r) => ({ attempt, buttons: [...(r.attempt === attempt ? r.buttons : []), { code: l.code, place }] }))
                    }
                    errors={errors}
                    texts={texts.copy}
                  />
                ),
              }))}
            />
          </Card>

          <Card title={p.title}>
            <fieldset disabled={!canEditStyle} className={styles.plain}>
              <Choice
                legend={p.mode}
                name="poweredBy.mode"
                value={values.poweredBy.mode}
                options={(["inherit", "override", "hide"] as const).map((v) => ({ value: v, label: p.modes[v] }))}
                onChange={(mode) => set("poweredBy", { ...values.poweredBy, mode })}
              />
              {values.poweredBy.mode === "inherit" && (
                <p className={styles.help}>
                  {p.inheritHelp} <b className={styles.mono}>{instanceName}</b>
                </p>
              )}
              {values.poweredBy.mode === "override" && (
                <div className={styles.pair}>
                  <Field label={p.name} error={errors["poweredBy.name"]}>
                    {(f) => (
                      <Input
                        {...f}
                        name="poweredBy.name"
                        value={values.poweredBy.name}
                        onChange={(e) => set("poweredBy", { ...values.poweredBy, name: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={p.url} error={errors["poweredBy.url"]}>
                    {(f) => (
                      <Input
                        {...f}
                        type="url"
                        name="poweredBy.url"
                        value={values.poweredBy.url}
                        onChange={(e) => set("poweredBy", { ...values.poweredBy, url: e.target.value })}
                      />
                    )}
                  </Field>
                </div>
              )}
              <InlineAlert tone="info">{p.note}</InlineAlert>
            </fieldset>
          </Card>

          {snippet !== undefined && <Snippet code={snippet} texts={texts.snippet} />}

          <div className={styles.footer}>
            <StatusSlot className={styles.confirmation}>{confirmation}</StatusSlot>
            <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}

function Choice<T extends string>({
  legend,
  legendHidden = false,
  name,
  value,
  options,
  onChange,
  error,
}: {
  legend: ReactNode;
  legendHidden?: boolean;
  name: string;
  value: T;
  options: Array<{ value: T; label: ReactNode }>;
  onChange: (value: T) => void;
  error?: string;
}) {
  const errorId = useId();
  const invalid = error !== undefined;
  return (
    <fieldset
      role="radiogroup"
      className={cx(styles.choice, invalid && fieldStyles.invalid)}
      aria-describedby={invalid ? errorId : undefined}
      aria-invalid={invalid || undefined}
    >
      <legend className={legendHidden ? "bc-sr-only" : styles.label}>{legend}</legend>
      <span className={seg.options}>
        {options.map((o) => (
          <label key={o.value} className={cx(seg.option, o.value === value && seg.current)}>
            <input
              type="radio"
              className="bc-sr-only"
              name={name}
              value={o.value}
              checked={o.value === value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </span>
      {invalid && (
        <p id={errorId} className={fieldStyles.message}>
          <Icon name="alert" size="sm" />
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  );
}

function Images({
  current,
  errors,
  texts,
}: {
  current: { logo?: string; avatar?: string };
  errors?: Partial<Record<string, string>>;
  texts: AppearanceEditorTexts["images"];
}) {
  return (
    <Card title={texts.title}>
      <div className={styles.stack}>
        <p className={styles.help}>{texts.help}</p>
        {(["logo", "avatar"] as const).map((kind) => (
          <ImageField key={kind} kind={kind} src={current[kind]} error={errors?.[kind]} texts={texts[kind]} file={texts.file} />
        ))}
      </div>
    </Card>
  );
}

function ImageField({
  kind,
  src,
  error,
  texts,
  file,
}: {
  kind: "logo" | "avatar";
  src?: string;
  error?: string;
  texts: AppearanceImageTexts;
  file: FileInputTexts;
}) {
  return (
    <div className={styles.image}>
      <div className={styles.current}>
        {src === undefined ? (
          <p className={styles.help}>{texts.none}</p>
        ) : (
          <>
            {/* A same-origin file served by the appearance image route, not a build asset. */}
            {/* oxlint-disable-next-line nextjs/no-img-element */}
            <img src={src} alt="" className={styles.thumb} />
            <span className={styles.help}>{texts.current}</span>
          </>
        )}
      </div>
      <Field label={texts.label} error={error}>
        {(f) => <FileInput {...f} name={kind} accept="image/png,image/jpeg,image/webp" texts={file} />}
      </Field>
      {src !== undefined && <Checkbox name={`${kind}.remove`} value="on" label={texts.remove} />}
    </div>
  );
}

function Domains({
  domains,
  onChange,
  draft,
  onDraftChange,
  error,
  sharedSuffixes,
  texts,
}: {
  domains: string[];
  /** Takes the change and not the list: the one on screen may be behind while a save is on its way. */
  onChange: (change: (domains: string[]) => string[]) => void;
  /** What is typed in the new-domain field. */
  draft: string;
  onDraftChange: (draft: string) => void;
  error?: string;
  sharedSuffixes: readonly string[];
  texts: AppearanceEditorTexts["identity"];
}) {
  const labelId = useId();
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const draftRef = useRef<HTMLInputElement>(null);
  // Focus the next domain's remove button, or the new-domain field after the last one.
  const remove = (domain: string) => {
    const next = domains[domains.indexOf(domain) + 1];
    flushSync(() => onChange((current) => current.filter((d) => d !== domain)));
    (next === undefined ? draftRef.current : removeButtons.current.get(next))?.focus();
  };
  const add = () => {
    const domain = draft.trim().toLowerCase();
    if (domain && !domains.includes(domain)) onChange((current) => withDomain(current, domain));
    onDraftChange("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter adds the domain instead of submitting the whole form.
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  };
  const shared = domains.flatMap((domain) => {
    const suffix = coveredSharedSuffix(domain, sharedSuffixes);
    return suffix === undefined ? [] : [{ domain, suffix }];
  });
  return (
    <div className={styles.stack}>
      <div>
        <p id={labelId} className={styles.label}>
          {texts.domains}
        </p>
        <p className={styles.help}>{texts.domainsHelp}</p>
      </div>
      {domains.length === 0 ? (
        <p className={styles.help}>{texts.domainsEmpty}</p>
      ) : (
        <ul className={styles.rows} aria-labelledby={labelId}>
          {domains.map((domain) => (
            <li key={domain}>
              <span className={styles.mono}>{domain}</span>
              <input type="hidden" name="domains" value={domain} />
              <IconButton
                ref={(node) => {
                  if (node) removeButtons.current.set(domain, node);
                  else removeButtons.current.delete(domain);
                }}
                icon="x"
                iconSize="sm"
                label={`${texts.domainRemove} ${domain}`}
                onClick={() => remove(domain)}
              />
            </li>
          ))}
        </ul>
      )}
      {/* About the list, not the result of a save: the focus a save leaves without a place does not come here. */}
      <ResultFocus result={undefined} own>
        <StatusSlot tone="warn">
          {shared.length > 0 &&
            shared.map(({ domain, suffix }) => (
              <span key={domain} className={styles.warningLine}>
                {fill(texts.domainShared, { domain, suffix })}
              </span>
            ))}
        </StatusSlot>
      </ResultFocus>
      <Field label={texts.domainAdd} error={error}>
        {(f) => (
          <span className={styles.addRow}>
            <Input
              {...f}
              ref={draftRef}
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={onKeyDown}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
            <Button size="sm" icon="plus" onClick={add}>
              {texts.domainAddButton}
            </Button>
          </span>
        )}
      </Field>
    </div>
  );
}

function LocaleFields({
  code,
  defaults,
  value,
  onChange,
  onButtonRemoved,
  errors,
  texts: t,
}: {
  code: string;
  /** What the widget uses while the launcher label, the input placeholder or the proactive message is empty: shown as each field's placeholder. */
  defaults: { launcherLabel: string; inputPlaceholder: string; proactiveMessage: string };
  value: AppearanceLocaleTexts;
  onChange: (patch: Partial<AppearanceLocaleTexts>) => void;
  onButtonRemoved: (place: number) => void;
  errors?: Partial<Record<string, string>>;
  texts: AppearanceEditorTexts["copy"];
}) {
  const name = (key: string) => `texts.${code}.${key}`;
  const text = (
    key: Exclude<keyof AppearanceLocaleTexts, "buttons">,
    label: string,
    opts: { help?: string; long?: boolean; type?: string; placeholder?: string } = {},
  ) => (
    <Field label={label} help={opts.help} error={errors?.[name(key)]}>
      {(f) =>
        opts.long ? (
          <Textarea {...f} lang={code} name={name(key)} rows={3} value={value[key]} onChange={(e) => onChange({ [key]: e.target.value })} />
        ) : (
          <Input
            {...f}
            lang={opts.type === "url" ? undefined : code}
            type={opts.type}
            name={name(key)}
            value={value[key]}
            placeholder={opts.placeholder}
            onChange={(e) => onChange({ [key]: e.target.value })}
          />
        )
      }
    </Field>
  );
  const setButton = (i: number, patch: Partial<WelcomeButton>) =>
    onChange({ buttons: value.buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const aiEmpty = value.aiNotice.trim() === "";
  const removeButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const addButton = useRef<HTMLButtonElement>(null);
  // Rows are keyed by index: after removing row i, the next row is the new row i.
  const removeButton = (i: number) => {
    flushSync(() => {
      onChange({ buttons: value.buttons.filter((_, j) => j !== i) });
      onButtonRemoved(i);
    });
    (i < value.buttons.length - 1 ? removeButtons.current[i] : addButton.current)?.focus();
  };

  // `lang` goes on what is written in that language, not on the panel's labels, help and errors around it.
  return (
    <div className={styles.stack}>
      {text("welcome", t.welcome, { long: true })}

      <fieldset className={styles.plain}>
        <legend className={styles.label}>{t.buttons}</legend>
        {value.buttons.map((b, i) => (
          <fieldset key={i} className={styles.buttonRow}>
            <legend className="bc-sr-only">{`${t.button} ${i + 1}`}</legend>
            <Field label={t.buttonLabel}>
              {(f) => (
                <Input {...f} lang={code} name={name(`buttons.${i}.label`)} value={b.label} onChange={(e) => setButton(i, { label: e.target.value })} />
              )}
            </Field>
            <Field label={t.buttonKind}>
              {(f) => (
                <Select
                  {...f}
                  name={name(`buttons.${i}.kind`)}
                  value={b.kind}
                  onChange={(e) => setButton(i, { kind: e.target.value === "link" ? "link" : "message" })}
                >
                  <option value="message">{t.kinds.message}</option>
                  <option value="link">{t.kinds.link}</option>
                </Select>
              )}
            </Field>
            <Field label={t.buttonValue[b.kind]} error={errors?.[name(`buttons.${i}.value`)]}>
              {(f) => (
                <Input
                  {...f}
                  lang={b.kind === "link" ? undefined : code}
                  type={b.kind === "link" ? "url" : "text"}
                  name={name(`buttons.${i}.value`)}
                  value={b.value}
                  onChange={(e) => setButton(i, { value: e.target.value })}
                />
              )}
            </Field>
            <IconButton
              ref={(node) => {
                removeButtons.current[i] = node;
              }}
              icon="x"
              iconSize="sm"
              label={`${t.removeButton} ${i + 1}`}
              className={styles.remove}
              onClick={() => removeButton(i)}
            />
          </fieldset>
        ))}
        <div>
          <Button
            ref={addButton}
            size="sm"
            icon="plus"
            onClick={() => onChange({ buttons: [...value.buttons, { label: "", kind: "message", value: "" }] })}
          >
            {t.addButton}
          </Button>
        </div>
      </fieldset>

      <Field label={t.aiNotice} help={t.aiNoticeHelp} error={aiEmpty ? t.aiNoticeRequired : errors?.[name("aiNotice")]}>
        {(f) => (
          <Input {...f} lang={code} name={name("aiNotice")} value={value.aiNotice} onChange={(e) => onChange({ aiNotice: e.target.value })} />
        )}
      </Field>
      {text("privacy", t.privacy, { help: t.privacyHelp, long: true })}
      {text("contactNotice", t.contactNotice, { help: t.contactNoticeHelp, long: true })}
      {text("inputPlaceholder", t.inputPlaceholder, { help: t.inputPlaceholderHelp, placeholder: defaults.inputPlaceholder })}
      {text("launcherLabel", t.launcherLabel, { help: t.launcherLabelHelp, placeholder: defaults.launcherLabel })}
      {text("proactiveMessage", t.proactiveMessage, { help: t.proactiveMessageHelp, placeholder: defaults.proactiveMessage })}

      <fieldset className={styles.plain}>
        <legend className={styles.label}>{t.status}</legend>
        {text("statusPaused", t.statusPaused)}
        {text("statusUnavailable", t.statusUnavailable)}
        {text("statusLimit", t.statusLimit)}
      </fieldset>

      <div className={styles.pair}>
        {text("privacyUrl", t.privacyUrl, { type: "url" })}
        {text("legalUrl", t.legalUrl, { type: "url" })}
      </div>
    </div>
  );
}

function Snippet({ code, texts }: { code: string; texts: AppearanceEditorTexts["snippet"] }) {
  return (
    <Card title={texts.title} aside={<CopyButton value={code} label={texts.copy} copiedLabel={texts.copied} failedLabel={texts.copyFailed} />}>
      <div className={styles.stack}>
        <p className={styles.help}>{texts.help}</p>
        <pre className={styles.code}>
          <code>{code}</code>
        </pre>
      </div>
    </Card>
  );
}
