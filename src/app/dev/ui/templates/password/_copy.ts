// Texts of the password change template page (es/en). Gallery only.
import type { PasswordChangeTexts } from "@/ui/templates/password/PasswordChangeTemplate";

import type { Lang } from "../../_copy";

type PasswordCopy = {
  statesLabel: string;
  states: Record<"default" | "errors" | "same", string>;
  texts: PasswordChangeTexts;
  errors: { tooShort: string; same: string; mismatch: string };
  theme: string;
  language: string;
  source: string;
};

const es: PasswordCopy = {
  statesLabel: "Estados de la plantilla",
  states: { default: "Normal", errors: "Errores", same: "Igual que la temporal" },
  texts: {
    title: "Cambia tu contraseña",
    lead: "Has entrado con una contraseña temporal. Elige una nueva para seguir: la temporal dejará de valer.",
    account: "Cuenta:",
    current: "Contraseña temporal",
    next: "Nueva contraseña",
    rules: "Al menos 12 caracteres y distinta de la temporal.",
    confirm: "Repite la nueva contraseña",
    submit: "Guardar y entrar",
    submitting: "Guardando…",
    signOut: "Salir sin cambiarla",
  },
  errors: {
    tooShort: "Tiene 8 caracteres: necesita al menos 12.",
    same: "Es igual que la temporal: elige otra distinta.",
    mismatch: "No coincide con la nueva contraseña: escríbela otra vez.",
  },
  theme: "Tema",
  language: "Idioma",
  source: "Código fuente (AGPL-3.0)",
};

const en: PasswordCopy = {
  statesLabel: "Template states",
  states: { default: "Default", errors: "Errors", same: "Same as temporary" },
  texts: {
    title: "Change your password",
    lead: "You signed in with a temporary password. Choose a new one to continue: the temporary one will stop working.",
    account: "Account:",
    current: "Temporary password",
    next: "New password",
    rules: "At least 12 characters and different from the temporary one.",
    confirm: "Repeat the new password",
    submit: "Save and continue",
    submitting: "Saving…",
    signOut: "Sign out without changing it",
  },
  errors: {
    tooShort: "It has 8 characters: it needs at least 12.",
    same: "It is the same as the temporary one: choose a different one.",
    mismatch: "It does not match the new password: type it again.",
  },
  theme: "Theme",
  language: "Language",
  source: "Source code (AGPL-3.0)",
};

export const copy: Record<Lang, PasswordCopy> = { es, en };
