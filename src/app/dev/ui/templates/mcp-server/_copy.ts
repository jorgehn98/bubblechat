// Gallery texts for the MCP server template that are the gallery's own: the state switcher, the invented errors and
// the titles of the sample. The template's texts are the product dictionary's (tools.mcp.editor.screen).
import type { Lang } from "../../_copy";

export type McpGalleryCopy = {
  states: Record<
    "label" | "new" | "never" | "listed" | "changed" | "removed" | "failed" | "down" | "legacy" | "reentry" | "errors" | "test-ok" | "test-error" | "cap",
    string
  >;
  newTitle: string;
  /** `{bot}`. */
  newSubtitle: string;
  subtitle: string;
  notices: { formError: string; cap: string };
  errors: { prefix: string; url: string; timeout: string; headerName: string; reentry: string };
  reasons: { schema_too_large: string; name_conflict: string };
  connection: { unauthorized: string; unreachable: string };
  test: { failedCode: string; duration: string; failedDuration: string };
};

const es: McpGalleryCopy = {
  states: {
    label: "Estados de la plantilla",
    new: "Nuevo",
    never: "Sin listar",
    listed: "Listado",
    changed: "Herramienta cambiada",
    removed: "Herramientas retiradas",
    failed: "Falló la actualización",
    down: "Servidor caído",
    legacy: "Protocolo antiguo",
    reentry: "Host cambiado",
    errors: "Con errores",
    "test-ok": "Prueba correcta",
    "test-error": "Prueba fallida",
    cap: "Tope de herramientas",
  },
  newTitle: "Nuevo servidor MCP",
  newSubtitle: "{bot} · herramientas de un servidor externo",
  subtitle: "Faro · servidor MCP del agente",
  notices: {
    formError: "No se ha guardado: revisa los campos marcados en rojo.",
    cap: "No se ha activado: el bot ya tiene 20 herramientas activas entre webhooks y servidores MCP. Desactiva alguna para activar esta.",
  },
  errors: {
    prefix: "Usa minúsculas y números, empezando por una letra, hasta 12 caracteres.",
    url: "La URL tiene que empezar por https://. Solo los hosts internos que permite la instancia admiten http.",
    timeout: "Usa un tiempo de 1 a 20 segundos.",
    headerName: "El nombre de la cabecera no es válido.",
    reentry: "Has cambiado el host de la URL: escribe el valor del secreto otra vez.",
  },
  reasons: {
    schema_too_large: "El esquema de entrada pasa de 16 KB o de 6 niveles de profundidad.",
    name_conflict: "Su nombre choca con el de otra herramienta del bot.",
  },
  connection: { unauthorized: "El servidor rechazó las credenciales (401).", unreachable: "No se pudo conectar con el servidor." },
  test: { failedCode: "El servidor MCP respondió con un error del servidor (502).", duration: "428 ms", failedDuration: "1,8 s" },
};

const en: McpGalleryCopy = {
  states: {
    label: "Template states",
    new: "New",
    never: "Not listed",
    listed: "Listed",
    changed: "Changed tool",
    removed: "Removed tools",
    failed: "Refresh failed",
    down: "Server down",
    legacy: "Old protocol",
    reentry: "Host changed",
    errors: "With errors",
    "test-ok": "Test passed",
    "test-error": "Test failed",
    cap: "Tool cap",
  },
  newTitle: "New MCP server",
  newSubtitle: "{bot} · tools from an external server",
  subtitle: "Faro · the agent's MCP server",
  notices: {
    formError: "Not saved: check the fields marked in red.",
    cap: "Not switched on: the bot already has 20 active tools between webhooks and MCP servers. Switch one off to switch this one on.",
  },
  errors: {
    prefix: "Use lowercase letters and numbers, starting with a letter, up to 12 characters.",
    url: "The URL has to start with https://. Only the internal hosts the instance allows accept http.",
    timeout: "Use a time of 1 to 20 seconds.",
    headerName: "The header name is not valid.",
    reentry: "You changed the URL's host: type the secret's value again.",
  },
  reasons: {
    schema_too_large: "Its input schema is over 16 KB or 6 levels deep.",
    name_conflict: "Its name clashes with another tool of the bot.",
  },
  connection: { unauthorized: "The server rejected the credentials (401).", unreachable: "Could not connect to the server." },
  test: { failedCode: "The MCP server answered with a server error (502).", duration: "428 ms", failedDuration: "1.8 s" },
};

export const copy: Record<Lang, McpGalleryCopy> = { es, en };
