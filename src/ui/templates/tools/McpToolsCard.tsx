import { Checkbox } from "../../controls/Checkbox";
import { Switch } from "../../controls/Switch";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { Dialog } from "../../feedback/Dialog";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import type { McpServerTexts, McpToolRow, McpToolState } from "./mcp-server";
import styles from "./tools.module.css";

const TONE = { active: "ok", off: "neutral", unsupported: "neutral", changed: "warn" } as const satisfies Record<McpToolState, string>;

/** The name of a tool, for a button that says only what it does: the name is read out, not shown. */
function WithName({ label, name }: { label: string; name: string }) {
  return (
    <>
      {label}
      <span className="bc-sr-only"> {name}</span>
    </>
  );
}

/** What a tool's form posts besides `remoteName`, as it is now: the approval of a changed tool must not reset it. */
function CurrentOptions({ row }: { row: McpToolRow }) {
  return (
    <>
      {row.personalData && <input type="hidden" name="personalData" value="1" />}
      {row.recordFields.map((field) => (
        <input key={field} type="hidden" name="recordFields" value={field} />
      ))}
    </>
  );
}

/** The options of one tool, in a dialog: switch, personal data and the fields whose value is recorded. */
function OptionsDialog({ row, texts: t, limits, action }: { row: McpToolRow; texts: McpServerTexts; limits: { maxActive: string }; action: FormAction }) {
  const o = t.options;
  const trigger = { label: <WithName label={t.table.options} name={row.exposedName} />, size: "sm" as const };
  return (
    <Dialog trigger={trigger} title={fill(o.title, { name: row.exposedName })} closeLabel={t.closeLabel}>
      {row.state === "unsupported" ? (
        // Nothing to save: an unsupported tool cannot be switched on.
        <div className={styles.stack}>
          <p className={styles.note}>{row.description}</p>
          <InlineAlert tone="warn">
            <code className={styles.path}>{row.reason.code}</code> {fill(o.unsupported, { reason: row.reason.text })}
          </InlineAlert>
          <Switch label={o.enabled} checked={false} disabled />
        </div>
      ) : (
        <form action={action} className={styles.stack}>
          <input type="hidden" name="remoteName" value={row.remoteName} />
          <p className={styles.note}>{row.description}</p>
          <Switch name="enabled" value="1" label={o.enabled} description={fill(o.enabledHelp, { max: limits.maxActive })} defaultChecked={row.state === "active"} />
          <Checkbox name="personalData" value="1" label={o.personalData} description={o.personalDataHelp} defaultChecked={row.personalData} />
          <fieldset className={styles.plain}>
            <legend className={styles.legend}>{o.record}</legend>
            <p className={styles.help}>{o.recordHelp}</p>
            {row.properties.length === 0 ? (
              <p className={styles.help}>{o.recordEmpty}</p>
            ) : (
              row.properties.map((name) => (
                <Checkbox
                  key={name}
                  name="recordFields"
                  value={name}
                  label={<span className={styles.mono}>{name}</span>}
                  defaultChecked={row.recordFields.includes(name)}
                />
              ))
            )}
          </fieldset>
          <div className={styles.dialogActions}>
            <SubmitButton pendingLabel={o.saving}>{o.save}</SubmitButton>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** What a changed tool was and what it is now, side by side (stacked on phones), and the approval that switches it on again. */
function ReviewDialog({ row, texts: t, action }: { row: Extract<McpToolRow, { state: "changed" }>; texts: McpServerTexts; action: FormAction }) {
  const r = t.review;
  const { change } = row;
  const trigger = { label: <WithName label={t.table.review} name={row.exposedName} />, size: "sm" as const };
  const blocks = (kind: "description" | "inputSchema") => (
      <div className={styles.pair}>
        {(["before", "after"] as const).map((side) => (
          <div key={side} className={styles.stack}>
            <span className={styles.legend}>{r[side]}</span>
            {/* Text only: React escapes it. A scrollable region has to be reachable from the keyboard, and has to have a name. */}
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <section aria-label={`${r[side]} · ${kind === "description" ? r.description : r.schema}`} className={styles.preview} tabIndex={0}>
              <pre className={styles.code}>{change[side][kind]}</pre>
            </section>
          </div>
        ))}
      </div>
  );
  return (
    <Dialog trigger={trigger} title={fill(r.title, { name: row.exposedName })} description={r.intro} closeLabel={t.closeLabel} wide>
      <form action={action} className={styles.stack}>
        <input type="hidden" name="remoteName" value={row.remoteName} />
        <input type="hidden" name="enabled" value="1" />
        {/* The version the admin is looking at: the action refuses the approval if the server changed it again meanwhile. */}
        <input type="hidden" name="reviewed" value={change.fingerprint} />
        <CurrentOptions row={row} />
        <h3 className={styles.legend}>{r.description}</h3>
        {blocks("description")}
        <h3 className={styles.legend}>{r.schema}</h3>
        {blocks("inputSchema")}
        <div className={styles.dialogActions}>
          <SubmitButton pendingLabel={r.approving}>{r.approve}</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}

type McpToolsCardProps = {
  tools: McpToolRow[];
  /** A server that is not saved yet has no tools to list, and says so. */
  unsaved: boolean;
  limits: { maxActive: string };
  texts: McpServerTexts;
  optionsAction?: FormAction;
};

/** The remote tools of a server: what the model would see, their state, and the options of each. */
export function McpToolsCard({ tools, unsaved, limits, texts: t, optionsAction }: McpToolsCardProps) {
  const columns: Array<Column<McpToolRow>> = [
    {
      key: "tool",
      header: t.table.tool,
      emphasis: true,
      phone: "title",
      render: (row) => (
        <span className={styles.toolName}>
          <code className={styles.mono}>{row.exposedName}</code>
          <span className={styles.sub}>{fill(t.table.remoteName, { name: row.remoteName })}</span>
        </span>
      ),
    },
    {
      key: "status",
      header: t.table.status,
      phone: "side",
      render: (row) => (
        <span className={styles.statusCell}>
          <StatusPill tone={TONE[row.state]}>{t.table.states[row.state]}</StatusPill>
          {row.state === "unsupported" && <span className={styles.sub}>{row.reason.text}</span>}
        </span>
      ),
    },
    { key: "description", header: t.table.description, render: (row) => <span className={styles.clamp}>{row.description}</span> },
    {
      key: "actions",
      header: <span className="bc-sr-only">{t.table.actions}</span>,
      align: "end",
      render: (row) =>
        optionsAction === undefined ? null : row.state === "changed" ? (
          <ReviewDialog row={row} texts={t} action={optionsAction} />
        ) : (
          <OptionsDialog row={row} texts={t} limits={limits} action={optionsAction} />
        ),
    },
  ];

  return (
    <Card title={t.table.title} aside={t.table.meta} flush={tools.length > 0} footer={tools.length > 0 ? <span className={styles.help}>{fill(t.table.limit, { max: limits.maxActive })}</span> : undefined}>
      {tools.length === 0 ? (
        <EmptyState>{unsaved ? t.table.emptyNew : t.table.empty}</EmptyState>
      ) : (
        <Table caption={t.table.caption} captionHidden columns={columns} rows={tools} rowKey={(row) => row.remoteName} />
      )}
    </Card>
  );
}
