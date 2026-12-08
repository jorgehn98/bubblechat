// Texts of the login template page (es/en). Gallery only: the product
// dictionary belongs to the platform i18n.
import type { LoginTexts } from "@/ui/templates/login/LoginTemplate";

import type { Lang } from "../../_copy";

type LoginCopy = {
  statesLabel: string;
  states: Record<"default" | "error" | "loading" | "limited" | "whitelabel", string>;
  texts: LoginTexts;
  error: string;
  notice: string;
  theme: string;
  language: string;
  source: string;
};

const es: LoginCopy = {
  statesLabel: "Estados de la plantilla",
  states: {
    default: "Normal",
    error: "Error",
    loading: "Entrando",
    limited: "Demasiados intentos",
    whitelabel: "Marca blanca",
  },
  texts: {
    title: "Iniciar sesión",
    lead: "Con el email y la contraseña que te dio tu administrador.",
    email: "Email",
    password: "Contraseña",
    submit: "Entrar",
    submitting: "Entrando…",
    noRecovery:
      "¿Has olvidado la contraseña? No hay recuperación por email: pide a tu administrador una contraseña temporal.",
  },
  error: "No se ha podido entrar con esos datos. Revisa el email y la contraseña, o inténtalo de nuevo en unos minutos.",
  notice: "Por seguridad, espera unos minutos antes de volver a intentarlo.",
  theme: "Tema",
  language: "Idioma",
  source: "Código fuente (AGPL-3.0)",
};

const en: LoginCopy = {
  statesLabel: "Template states",
  states: {
    default: "Default",
    error: "Error",
    loading: "Signing in",
    limited: "Too many attempts",
    whitelabel: "White label",
  },
  texts: {
    title: "Sign in",
    lead: "With the email and password your administrator gave you.",
    email: "Email",
    password: "Password",
    submit: "Sign in",
    submitting: "Signing in…",
    noRecovery: "Forgot your password? There is no recovery by email: ask your administrator for a temporary one.",
  },
  error: "Could not sign in with those details. Check the email and password, or try again in a few minutes.",
  notice: "For security, wait a few minutes before trying again.",
  theme: "Theme",
  language: "Language",
  source: "Source code (AGPL-3.0)",
};

export const copy: Record<Lang, LoginCopy> = { es, en };
