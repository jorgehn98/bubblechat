// Gallery texts for the webhook editor page: the state switcher and the refusals the states show. The
// editor's own texts come from the product dictionary (tools.editor).
import type { Lang } from "../../_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    new: "Nuevo",
    saved: "Guardado",
    "test-ok": "Prueba correcta",
    "test-error": "Prueba fallida",
    "test-issues": "Entrada fuera del esquema",
    "schema-error": "Esquema no válido",
    reentry: "Host cambiado",
    errors: "Con errores",
  },
  errors: {
    name: "Usa minúsculas, números y guiones bajos, hasta 48 caracteres, empezando por una letra.",
    description: "Escribe una descripción de 1 a 2.000 caracteres.",
    url: "La URL tiene que empezar por https://. Solo los hosts internos que permite la instancia admiten http.",
    timeout: "Usa un tiempo de 1 a 20 segundos.",
    headerName: "El nombre de la cabecera no es válido.",
    contextKey: "Usa minúsculas, números y guiones bajos.",
    schema: "El esquema no es válido: una propiedad no puede ser un objeto anidado.",
    reentry: "Has cambiado el host de la URL: escribe el valor del secreto otra vez.",
  },
  failedCode: "El webhook respondió con un error del servidor (502).",
  duration: { ok: "312 ms", failed: "1,8 s", issues: "0 ms" },
  issues: { reference: "falta", quantity: "demasiado largo o grande" },
};

const en: typeof es = {
  states: {
    label: "Template states",
    new: "New",
    saved: "Saved",
    "test-ok": "Test passed",
    "test-error": "Test failed",
    "test-issues": "Input outside the schema",
    "schema-error": "Invalid schema",
    reentry: "Host changed",
    errors: "With errors",
  },
  errors: {
    name: "Use lowercase letters, numbers and underscores, up to 48 characters, starting with a letter.",
    description: "Write a description of 1 to 2,000 characters.",
    url: "The URL has to start with https://. Only the internal hosts the instance allows accept http.",
    timeout: "Use a time of 1 to 20 seconds.",
    headerName: "The header name is not valid.",
    contextKey: "Use lowercase letters, numbers and underscores.",
    schema: "The schema is not valid: a property cannot be a nested object.",
    reentry: "You changed the URL's host: type the secret's value again.",
  },
  failedCode: "The webhook answered with a server error (502).",
  duration: { ok: "312 ms", failed: "1.8 s", issues: "0 ms" },
  issues: { reference: "missing", quantity: "too long or too big" },
};

export const copy: Record<Lang, typeof es> = { es, en };
