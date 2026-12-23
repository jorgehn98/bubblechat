"use client";

import { useState } from "react";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { AppearanceEditorTemplate, type AppearanceEditorTemplateProps } from "@/ui/templates/appearance/AppearanceEditorTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../../_attempts";
import type { AppearanceFormState } from "./actions";

/** The core's limit for one image (256 KB): checked here too, so a big file never reaches the action's body limit. */
const MAX_IMAGE_BYTES = 256 * 1024;
const KINDS = ["logo", "avatar"] as const;

type AppearanceScreenProps = Omit<AppearanceEditorTemplateProps, "action" | "errors" | "notice"> & {
  action: (previous: AppearanceFormState, formData: FormData) => Promise<AppearanceFormState>;
  /** The text of the too_large error. */
  tooLarge: string;
  /** The notice of a save that was refused: shown when a file is too big, in place of the last result. */
  refused: string;
};

/** Creates or saves an appearance (the same editor, the page picks the action). */
export function AppearanceScreen({ action, tooLarge, refused, version, ...template }: AppearanceScreenProps) {
  const [state, dispatch] = useFormAction(action, {});
  // Kept with the values the editor holds since it was mounted: a refreshed page brings a newer version, not newer values.
  const [loaded] = useState(version);
  const [oversized, setOversized] = useState<Partial<Record<(typeof KINDS)[number], string>>>({});
  // Counts the attempts refused with an error in a text, for the editor to reopen the language that has
  // it. A refusal about anything else (domains, an image) leaves the person on the tab they were on.
  const [attempt] = useAttempts(state, (result) => Object.keys(result.errors ?? {}).some((key) => key.startsWith("texts.")));

  const submit = (formData: FormData) => {
    const large = Object.fromEntries(
      KINDS.flatMap((kind) => {
        const file = formData.get(kind);
        return file instanceof File && file.size > MAX_IMAGE_BYTES ? [[kind, tooLarge]] : [];
      }),
    );
    setOversized(large);
    if (Object.keys(large).length === 0) dispatch(formData);
  };

  // The last result ("saved") is no longer true of a form that was just refused.
  const tooBig = Object.keys(oversized).length > 0;
  const notice = tooBig ? ({ tone: "danger", text: refused } as const) : state.notice;
  return (
    // The save bar is always at hand and the notice is at the top: a refusal has to come into view.
    <ResultFocus result={tooBig ? oversized : state} reveal>
      <AppearanceEditorTemplate {...template} action={submit} errors={{ ...state.errors, ...oversized }} attempt={attempt} notice={notice} version={state.version ?? loaded} />
    </ResultFocus>
  );
}
