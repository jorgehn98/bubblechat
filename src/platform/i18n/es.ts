import type { Messages } from "./en";

export const es: Messages = {
  app: {
    name: "BubbleChat",
  },
  actions: {
    save: "Guardar",
    cancel: "Cancelar",
    delete: "Eliminar",
    retry: "Reintentar",
  },
  errors: {
    generic: "Algo ha fallado. Vuelve a intentarlo.",
    notFound: "No encontrado.",
    forbidden: "No tienes acceso a esto.",
    invalidInput: "Revisa los campos marcados.",
    tooLong: "Usa como máximo {max} caracteres.",
  },
  source: {
    title: "Código fuente",
    version: "BubbleChat, versión {version}.",
    description: "Esta instancia ejecuta software libre bajo la GNU AGPL v3. Su código fuente está disponible en",
  },
};