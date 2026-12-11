"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { addProjectToken, connectRailway, disconnectRailway, MEASUREMENTS, refreshProjects, removeProjectToken, replaceProjectToken, setPrice, syncNow } from "@/cores/infra";
import { DomainError, InvalidInputError, NotFoundError } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";
import type { RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";

import { requireAdmin } from "../../_auth/access";
import { decimalInput, monthStart, own, utcDay } from "../../_billing/format";
import { projectTokenErrorText, railwayErrorText } from "../../_billing/railway-errors";
import { describeError } from "../../_errors";

export type RailwayIntent = "connect" | "disconnect" | "sync" | "refresh" | "token" | "removeToken" | "price";

export type RailwaySettingsState = {
  notice?: { tone: "success" | "danger"; text: string };
  /** After a refused connection: the workspace typed and the errors. The token is never here nor anywhere in a response. */
  connectForm?: RailwaySettingsTemplateProps["connectForm"];
  /** After a refused project token: the project chosen and the errors. The token is never here either. */
  projectTokenForm?: RailwaySettingsTemplateProps["projectTokenForm"];
  priceErrors?: RailwaySettingsTemplateProps["priceErrors"];
  priceValues?: RailwaySettingsTemplateProps["priceValues"];
};

const success = (text: string): RailwaySettingsState => ({ notice: { tone: "success", text } });
const danger = (text: string): RailwaySettingsState => ({ notice: { tone: "danger", text } });

/** `connectRailway` refuses with a code on `token` or `workspaceId`: of the field's own shape, or of what Railway said. */
function connectErrors(m: Messages, error: InvalidInputError): NonNullable<RailwaySettingsTemplateProps["connectForm"]>["errors"] {
  const field = (name: "token" | "workspaceId") => {
    const code = error.fields[name];
    if (code === undefined) return undefined;
    return own<string>(m.railwaySettings.fields[name], code) ?? railwayErrorText(m, code);
  };
  const errors = { token: field("token"), workspaceId: field("workspaceId") };
  return errors.token === undefined && errors.workspaceId === undefined ? { form: m.errors.invalidInput } : errors;
}

export async function railwaySettingsAction(_previous: RailwaySettingsState, formData: FormData): Promise<RailwaySettingsState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const t = m.railwaySettings;
  let state: RailwaySettingsState;
  try {
    switch (formData.get("intent")) {
      case "connect": {
        const workspaceId = String(formData.get("workspaceId") ?? "");
        try {
          await connectRailway(scope, { token: String(formData.get("token") ?? ""), workspaceId });
        } catch (error) {
          if (!(error instanceof InvalidInputError)) throw error;
          return { connectForm: { workspaceId, errors: connectErrors(m, error) } };
        }
        state = success(t.notices.connected);
        break;
      }
      case "token": {
        const projectId = String(formData.get("projectId") ?? "");
        const token = String(formData.get("token") ?? "");
        try {
          // A project chosen is a replacement: the token must be of that project.
          await (projectId === "" ? addProjectToken(scope, { token }) : replaceProjectToken(scope, { projectId, token }));
        } catch (error) {
          // Its token was removed from another session meanwhile: the list on screen is old.
          if (error instanceof NotFoundError) {
            state = danger(t.projectTokens.errors.not_found);
            break;
          }
          if (!(error instanceof InvalidInputError)) throw error;
          const code = error.fields.token;
          const text = code === undefined ? undefined : (own<string>(t.projectTokens.fields.token, code) ?? projectTokenErrorText(m, code));
          return { projectTokenForm: { projectId, errors: text === undefined ? { form: m.errors.invalidInput } : { token: text } } };
        }
        state = success(t.notices.tokenSaved);
        break;
      }
      case "removeToken":
        try {
          await removeProjectToken(scope, { projectId: String(formData.get("projectId") ?? "") });
        } catch (error) {
          if (!(error instanceof InvalidInputError)) throw error;
          // Only `project_linked` is a refusal to explain; a malformed id comes from a page that is not the current one.
          return danger(error.fields.projectId === "project_linked" ? railwayErrorText(m, "project_linked") : t.projectTokens.errors.not_found);
        }
        state = success(t.notices.tokenRemoved);
        break;
      case "disconnect":
        await disconnectRailway(scope);
        state = success(t.notices.disconnected);
        break;
      case "sync":
        await syncNow(scope);
        state = success(t.notices.syncQueued);
        break;
      case "refresh":
        await refreshProjects(scope);
        state = success(t.notices.refreshed);
        break;
      case "price": {
        const measurement = MEASUREMENTS.find((known) => known === formData.get("measurement"));
        if (measurement === undefined) return danger(m.errors.invalidInput);
        try {
          await setPrice(scope, {
            measurement,
            usdPerUnit: decimalInput(formData.get("usdPerUnit")),
            // A new price applies from the first day of the current month: closed months do not change.
            effectiveFrom: monthStart(utcDay()),
          });
        } catch (error) {
          const described = describeError(m, error, ["usdPerUnit"]);
          if (described === null) throw error;
          return {
            priceValues: { measurement, usdPerUnit: String(formData.get("usdPerUnit") ?? "") },
            priceErrors: { price: described.fields.usdPerUnit },
            ...(described.form === undefined ? {} : danger(described.form)),
          };
        }
        state = success(t.notices.priceSaved);
        break;
      }
      default:
        return {};
    }
  } catch (error) {
    // Only codes travel: a Railway answer or the token never reach the message.
    if (!(error instanceof DomainError)) throw error;
    state = danger(railwayErrorText(m, error.code));
  }
  refresh();
  return state;
}
