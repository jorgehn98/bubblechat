"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { createAppearance, setAppearanceImage, updateAppearance } from "@/cores/appearances";
import { ConflictError, InvalidInputError } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin, requireScope } from "../../../_auth/access";
import { describePathErrors } from "../../../_errors";
import { appearancePatch, appearanceTarget, createInput, loadedVersion, readImage } from "./_form";

export type AppearanceFormState = {
  /** By the editor's field names (`name`, `domains`, `texts.es.aiNotice`, `logo`…). */
  errors?: Partial<Record<string, string>>;
  notice?: { tone: "success" | "danger"; text: string };
  /** The version the form now holds, for its next save: the new one once its changes are saved, else the one it posted. */
  version?: string;
};

/** The posted domains the core refused: it names each by its place in the list (`domains.2`). */
function refusedDomains(errors: unknown[], formData: FormData): string[] {
  const posted = formData.getAll("domains");
  return errors
    .flatMap((error) => (error instanceof InvalidInputError ? Object.entries(error.fields) : []))
    .flatMap(([path, code]) => {
      const index = /^domains\.(\d+)$/.exec(path)?.[1];
      return index === undefined || code !== "invalid" ? [] : [String(posted[Number(index)])];
    });
}

/** The state of a failed attempt, from what the core said; any other error is rethrown. `partly`: something else was saved. */
function failure(m: Messages, errors: unknown[], formData: FormData, partly = false): AppearanceFormState {
  const fields: Partial<Record<string, string>> = {};
  let form: string | undefined;
  for (const error of errors) {
    const described = describePathErrors(m, error, appearanceTarget);
    if (described === null) throw error;
    Object.assign(fields, described.fields);
    form ??= described.form;
  }
  const domains = refusedDomains(errors, formData);
  const { invalid, invalidMany } = m.errors.fields.domains;
  if (domains.length > 0) fields.domains = fill(domains.length > 1 ? invalidMany : invalid, { domain: domains.join(", ") });
  const { saveError, savedPartly, savedPartlyOnly } = m.appearances;
  const reason = form ?? m.errors.generic;
  const marked = Object.keys(fields).length > 0;
  const text = partly ? (marked ? savedPartly : `${savedPartlyOnly} ${reason}`) : marked ? saveError : reason;
  return { errors: fields, notice: { tone: "danger", text } };
}

/**
 * Creates the appearance of a bot and goes to its editor. One call: the core lays the posted texts
 * over its defaults in the same transaction, so if anything is refused nothing is created, the errors
 * come back to the editor and a retry cannot duplicate the appearance.
 */
export async function createAppearanceAction(botId: unknown, _previous: AppearanceFormState, formData: FormData): Promise<AppearanceFormState> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  let id: string;
  try {
    ({ id } = await createAppearance(scope, bot, createInput(formData)));
  } catch (error) {
    return failure(dictionary(await getLocale()), [error], formData);
  }
  redirect(`/bots/${encodeURIComponent(bot)}/appearances/${id}`);
}

/**
 * Saves an appearance: the patch (texts for a client user, everything for the admin), then each
 * image the form changed. `appearanceId` is bound by the page and only an id: the core answers an
 * unknown, malformed or another client's one with NotFoundError. Every part is tried, so the
 * errors of the patch and of the images come back together, and the notice says when something was
 * saved. The exception is an appearance that changed after the form was loaded: then nothing is
 * saved, images included (APP-D20).
 */
export async function saveAppearanceAction(appearanceId: unknown, _previous: AppearanceFormState, formData: FormData): Promise<AppearanceFormState> {
  const { scope } = await requireScope();
  const m = dictionary(await getLocale());
  const id = String(appearanceId);
  const errors: unknown[] = [];
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      errors.push(error);
    }
  };

  const loaded = loadedVersion(formData);
  let version = loaded;
  let saved = false;
  await attempt(async () => {
    version = await updateAppearance(scope, id, appearancePatch(scope.kind, formData), loaded);
    // The version stays when the patch changed nothing; a form that posts none cannot tell.
    saved = version !== loaded;
  });
  if (errors[0] instanceof ConflictError) return { ...failure(m, errors, formData), version };
  for (const kind of ["logo", "avatar"] as const) {
    await attempt(async () => {
      const image = await readImage(formData, kind);
      if (image === undefined) return;
      await setAppearanceImage(scope, id, kind, image);
      saved = true;
    });
  }
  // What was saved shows even when something else was refused (image versions, thumbnails).
  refresh();
  if (errors.length > 0) return { ...failure(m, errors, formData, saved), version };
  return { notice: { tone: "success", text: m.appearances.saved }, version };
}
