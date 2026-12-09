"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { createAppearance, setAppearanceImage, updateAppearance } from "@/cores/appearances";
import { InvalidInputError } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";

import { requireAdmin, requireScope } from "../../../_auth/access";
import { describePathErrors } from "../../../_errors";
import { appearancePatch, appearanceTarget, createInput, readImage, readTexts } from "./_form";

export type AppearanceFormState = {
  /** By the editor's field names (`name`, `domains`, `texts.es.aiNotice`, `logo`…). */
  errors?: Partial<Record<string, string>>;
  notice?: { tone: "success" | "danger"; text: string };
};

/** The state of a failed attempt, from what the core said; any other error is rethrown. */
function failure(m: Messages, errors: unknown[]): AppearanceFormState {
  const fields: Partial<Record<string, string>> = {};
  let form: string | undefined;
  for (const error of errors) {
    const described = describePathErrors(m, error, appearanceTarget);
    if (described === null) throw error;
    Object.assign(fields, described.fields);
    form ??= described.form;
  }
  const text = Object.keys(fields).length > 0 ? m.appearances.saveError : (form ?? m.errors.generic);
  return { errors: fields, notice: { tone: "danger", text } };
}

/**
 * Creates the appearance of a bot and goes to its editor. The core starts it with its default
 * texts in every language; the editor shows those same defaults, so the texts it posts are laid
 * over them with one update. If that update is refused the appearance stays as created, with the
 * defaults, and the editor opens on it.
 */
export async function createAppearanceAction(botId: unknown, _previous: AppearanceFormState, formData: FormData): Promise<AppearanceFormState> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  let id: string;
  try {
    ({ id } = await createAppearance(scope, bot, createInput(formData)));
  } catch (error) {
    return failure(dictionary(await getLocale()), [error]);
  }
  const texts = readTexts(formData);
  if (texts !== undefined) {
    await updateAppearance(scope, id, { texts }).catch((error: unknown) => {
      if (!(error instanceof InvalidInputError)) throw error;
    });
  }
  redirect(`/bots/${encodeURIComponent(bot)}/appearances/${id}`);
}

/**
 * Saves an appearance: the patch (texts for a client user, everything for the admin), then each
 * image the form changed. `appearanceId` is bound by the page and only an id: the core answers an
 * unknown, malformed or another client's one with NotFoundError. Every part is tried, so the
 * errors of the patch and of the images come back together.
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

  await attempt(() => updateAppearance(scope, id, appearancePatch(scope.kind, formData)));
  for (const kind of ["logo", "avatar"] as const) {
    await attempt(async () => {
      const image = await readImage(formData, kind);
      if (image !== undefined) await setAppearanceImage(scope, id, kind, image);
    });
  }
  // What was saved shows even when something else was refused (image versions, thumbnails).
  refresh();
  if (errors.length > 0) return failure(m, errors);
  return { notice: { tone: "success", text: m.appearances.saved } };
}
