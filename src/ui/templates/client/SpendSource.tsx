import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./spend.module.css";
import { projectAvailability } from "./spend";
import type { RailwayProjectOption, UnclosedMonth } from "./spend";

export type InfraSourceKind = "none" | "railway" | "manual";

export type SpendSourceView = {
  kind: InfraSourceKind;
  railway: {
    /** disconnected: no token. failed: connected but the last sync failed (the cache still works). */
    status: "connected" | "failed" | "disconnected";
    /** Ajustes · Railway. */
    settingsHref: string;
    /** When the cached list was refreshed, preformatted. */
    refreshedAt: string | null;
    projects: RailwayProjectOption[];
  };
  manual: { amount: string; currency: "EUR" | "USD" };
  /** The client has links, which switching to a manual amount or to none deletes: a box has to confirm it. */
  confirmUnlink?: boolean;
  errors?: { manualAmount?: string; links?: string; confirm?: string };
};

export type SpendSourceTexts = {
  title: string;
  kind: { label: string; none: string; railway: string; manual: string; help: string };
  railway: {
    title: string;
    /** Under the title; only used with this source. */
    help: string;
    /** Takes `{when}`. */
    refreshed: string;
    wholeProject: string;
    /** Under a disabled box; take `{clients}`. */
    heldBy: string;
    heldByService: string;
    noProjects: string;
    disconnected: string;
    openSettings: string;
    failed: string;
  };
  manual: { title: string; help: string; amount: string; currency: string };
  /** The box of `confirmUnlink`. */
  confirm: string;
  /** The month before is still open, so a change reaches it too; both take `{month}`. */
  unclosed: string;
  unclosedUncovered: string;
  submit: string;
  submitting: string;
};

type SpendSourceProps = {
  texts: SpendSourceTexts;
  source: SpendSourceView;
  unclosed?: UnclosedMonth | null;
  /** Fields kind, links[], manualAmount, manualCurrency and confirmUnlink. */
  action: FormAction;
};

function Picker({ texts, projects }: { texts: SpendSourceTexts["railway"]; projects: RailwayProjectOption[] }) {
  if (projects.length === 0) return <EmptyState>{texts.noProjects}</EmptyState>;
  return (
    <div className={styles.stack}>
      {projects.map((option) => {
        const a = projectAvailability(option);
        const wholeElsewhere = option.link !== null && !option.link.own;
        return (
          <fieldset key={option.id} className={styles.project}>
            <legend>{option.name}</legend>
            <Checkbox
              name="links"
              value={`project:${option.id}`}
              label={texts.wholeProject}
              defaultChecked={a.project.checked}
              disabled={a.project.disabled}
              description={
                a.project.disabled ? fill(wholeElsewhere ? texts.heldBy : texts.heldByService, { clients: a.project.heldBy.join(", ") }) : undefined
              }
            />
            {option.services.length > 0 && (
              <div className={styles.services}>
                {option.services.map((service, i) => {
                  const s = a.services[i]!;
                  return (
                    <Checkbox
                      key={service.id}
                      name="links"
                      value={`service:${option.id}:${service.id}`}
                      label={<span className={styles.mono}>{service.name}</span>}
                      defaultChecked={s.checked}
                      disabled={s.disabled}
                      description={s.disabled ? fill(texts.heldBy, { clients: s.heldBy.join(", ") }) : undefined}
                    />
                  );
                })}
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

/** Where a client's infrastructure cost comes from: nothing, Railway projects and services, or a manual monthly amount. */
export function SpendSource({ texts, source, unclosed, action }: SpendSourceProps) {
  const { railway } = source;
  const disconnected = railway.status === "disconnected";
  return (
    <form action={action}>
      <Card
        title={texts.title}
        footer={
          <SubmitButton variant="secondary" pendingLabel={texts.submitting}>
            {texts.submit}
          </SubmitButton>
        }
      >
        <div className={styles.stack}>
          {unclosed && <InlineAlert tone="warn">{fill(unclosed.uncovered ? texts.unclosedUncovered : texts.unclosed, { month: unclosed.month })}</InlineAlert>}
          <Field label={texts.kind.label} help={texts.kind.help}>
            {(p) => (
              <Select {...p} name="kind" defaultValue={source.kind}>
                <option value="none">{texts.kind.none}</option>
                <option value="railway" disabled={disconnected && source.kind !== "railway"}>
                  {texts.kind.railway}
                </option>
                <option value="manual">{texts.kind.manual}</option>
              </Select>
            )}
          </Field>

          <div className={styles.section}>
            <h3 className={styles.subtitle}>{texts.railway.title}</h3>
            <p className={styles.help}>{texts.railway.help}</p>
            {disconnected ? (
              <InlineAlert
                tone="warn"
                action={
                  <Button size="sm" href={railway.settingsHref}>
                    {texts.railway.openSettings}
                  </Button>
                }
              >
                {texts.railway.disconnected}
              </InlineAlert>
            ) : (
              <>
                {railway.status === "failed" && <InlineAlert tone="warn">{texts.railway.failed}</InlineAlert>}
                {railway.refreshedAt !== null && <p className={styles.small}>{fill(texts.railway.refreshed, { when: railway.refreshedAt })}</p>}
                <Picker texts={texts.railway} projects={railway.projects} />
                {source.errors?.links !== undefined && (
                  <InlineAlert tone="danger" role="alert">
                    {source.errors.links}
                  </InlineAlert>
                )}
              </>
            )}
          </div>

          <div className={styles.section}>
            <h3 className={styles.subtitle}>{texts.manual.title}</h3>
            <p className={styles.help}>{texts.manual.help}</p>
            <div className={styles.twoCols}>
              <Field label={texts.manual.amount} error={source.errors?.manualAmount}>
                {(p) => <Input {...p} name="manualAmount" inputMode="decimal" autoComplete="off" defaultValue={source.manual.amount} />}
              </Field>
              <Field label={texts.manual.currency}>
                {(p) => (
                  <Select {...p} name="manualCurrency" defaultValue={source.manual.currency}>
                    <option value="EUR">EUR</option>
                    <option value="USD">USD</option>
                  </Select>
                )}
              </Field>
            </div>
          </div>

          {source.confirmUnlink && <Checkbox name="confirmUnlink" value="yes" label={texts.confirm} />}
          {source.errors?.confirm !== undefined && (
            <InlineAlert tone="danger" role="alert">
              {source.errors.confirm}
            </InlineAlert>
          )}
        </div>
      </Card>
    </form>
  );
}
