"use client";

import { useId, useState } from "react";

import { ResultFocus } from "../../a11y/ResultFocus";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Textarea } from "../../controls/Textarea";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { useAttempts } from "../attempts";
import { fill } from "../fill";
import { SubmitButton } from "../SubmitButton";
import { TimeSavedHint, type TimeSavedHintTexts } from "../TimeSavedHint";
import { useFormAction } from "../use-form-action";
import styles from "./tools.module.css";

/** A test's answer as the panel shows it, already worded. */
export type ToolTestResult = {
  ok: boolean;
  /** The server answered, but said the tool failed (MCP's `isError`): shown as a warning, not as success. */
  isError?: boolean;
  status?: number;
  code?: string;
  codeText?: string;
  duration: string;
  /** A sentence on the time a webhook's response said it saved; an MCP tool reports none. */
  timeSaved?: string;
  /** Up to 4 KB of the response, to be shown as text and nothing else. */
  preview?: string;
  /** The input did not fit: nothing was sent. By property. */
  issues?: Array<{ field: string; text: string }>;
};

export type ToolTestState = {
  result?: ToolTestResult;
  /** The input could not be sent: not a JSON object. */
  inputError?: string;
};

export type ToolTestTexts = {
  title: string;
  help: string;
  input: string;
  run: string;
  running: string;
  /** `{status}` and `{duration}`. */
  ok: string;
  /** `{duration}`. Only where a result can be `isError`. */
  reportedError?: string;
  /** `{duration}`. */
  failedAfter: string;
  preview: string;
  previewEmpty: string;
  issues: string;
  /** Only a webhook's: an MCP tool reports no time. */
  timeSavedHint?: TimeSavedHintTexts;
};

export type ToolTestAction = (previous: ToolTestState, formData: FormData) => Promise<ToolTestState>;

export type ToolTestPanelProps = {
  texts: ToolTestTexts;
  /** The input the panel starts with. */
  example: string;
  /** Posts `input` (and `remoteName` with a selector). */
  action: ToolTestAction;
  /** A result the panel opens with (the gallery shows states with it). */
  initial?: ToolTestState;
  /**
   * Which tool of a server to call: posted as `remoteName`. Choosing one puts its own example in the
   * input. Only the MCP server's test has it; a webhook is one tool.
   */
  selector?: { label: string; tools: Array<{ remoteName: string; label: string; example: string }> };
};

/** The test of a saved tool: a real call with the typed input, and what came back. Admin only. */
export function ToolTestPanel({ texts: t, example, action, initial, selector }: ToolTestPanelProps) {
  const [answer, run] = useFormAction(action, initial ?? {});
  // Choosing another tool puts its own example in the input, and the answer on screen was about the other one: hide it
  // until a new answer arrives (a new state object).
  const [dismissed, setDismissed] = useState<ToolTestState | null>(null);
  const state = answer === dismissed ? {} : answer;
  const [input, setInput] = useState(example);
  const [chosen, setChosen] = useState(selector?.tools[0]?.remoteName ?? "");
  const [attempt] = useAttempts(answer);
  const captionId = useId();
  const { result } = state;

  return (
    <ResultFocus result={answer}>
      <Card title={t.title}>
        <form action={run} className={styles.stack}>
          <InlineAlert tone="warn">{t.help}</InlineAlert>
          {selector !== undefined && (
            <Field label={selector.label}>
              {(p) => (
                <Select
                  {...p}
                  // Mounted again with each answer, as the chosen tool: the reset React does after the action
                  // would put the select back on the first one.
                  key={attempt}
                  name="remoteName"
                  defaultValue={chosen}
                  onChange={(e) => {
                    setChosen(e.target.value);
                    setDismissed(answer);
                    const tool = selector.tools.find((candidate) => candidate.remoteName === e.target.value);
                    if (tool !== undefined) setInput(tool.example);
                  }}
                >
                  {selector.tools.map((tool) => (
                    <option key={tool.remoteName} value={tool.remoteName}>
                      {tool.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label={t.input} error={state.inputError}>
            {(p) => (
              <Textarea
                {...p}
                name="input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                rows={6}
                className={styles.schema}
              />
            )}
          </Field>
          {/* One slot per message: a live region around both would announce them twice. */}
          <div className={styles.stack}>
            <StatusSlot tone="warn">
              {result?.issues !== undefined && (
                <>
                  <span>{t.issues}</span>
                  <ul className={styles.issues}>
                    {result.issues.map((issue) => (
                      <li key={issue.field}>
                        <code className={styles.path}>{issue.field}</code> · {issue.text}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </StatusSlot>
            <StatusSlot tone={result?.ok === false ? "danger" : result?.isError ? "warn" : "success"}>
              {result !== undefined && result.issues === undefined && (
                result.ok ? (
                  <>
                    {fill(result.isError && t.reportedError !== undefined ? t.reportedError : t.ok, { status: String(result.status ?? ""), duration: result.duration })}
                    {result.timeSaved !== undefined && ` ${result.timeSaved}`}
                  </>
                ) : (
                  <>
                    <code className={styles.path}>{result.code}</code> {result.codeText} {fill(t.failedAfter, { duration: result.duration })}
                  </>
                )
              )}
            </StatusSlot>
            {result?.preview !== undefined && result.issues === undefined && (
              <div className={styles.stack}>
                <span id={captionId} className={styles.legend}>
                  {t.preview}
                </span>
                {/* Text only: React escapes it, and nothing here ever renders a response as HTML. */}
                {/* A scrollable region has to be reachable from the keyboard, and has to have a name. */}
                {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
                <section aria-labelledby={captionId} className={styles.preview} tabIndex={0}>
                  <pre className={styles.code}>{result.preview === "" ? t.previewEmpty : result.preview}</pre>
                </section>
              </div>
            )}
          </div>
          {t.timeSavedHint && <TimeSavedHint texts={t.timeSavedHint} className={styles.help} />}
          <div>
            <SubmitButton variant="secondary" icon="send" pendingLabel={t.running}>
              {t.run}
            </SubmitButton>
          </div>
        </form>
      </Card>
    </ResultFocus>
  );
}
