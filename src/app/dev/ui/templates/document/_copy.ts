import type { DocumentDetailTexts } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import type { Lang } from "../../_copy";
import { documentTextsEn, documentTextsEs } from "../knowledge/_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    ready: "Listo",
    warnings: "Con avisos",
    failed: "Con error",
    replacing: "Reemplazando",
    client: "Cliente",
  },
  texts: {
    document: documentTextsEs,
    back: "Documentos",
    uploaded: "Subido por {name}, {date}",
    embedding: "Embedding {model}",
    warnings: {
      tables_lost: "Tenía tablas: su contenido se ha extraído como texto suelto y puede haber perdido el orden de filas y columnas.",
      images_lost: "Tenía imágenes: se han descartado, y el texto que hubiera dentro de ellas no está.",
      truncated: "El texto era más largo que el límite y se ha recortado: lo que queda al final no se usa.",
    },
    replacing:
      "Hay una versión nueva con este nombre procesándose. Hasta que esté lista, el asistente sigue usando esta; si la nueva falla, esta se queda.",
    failed: {
      label: "No se ha podido procesar",
      codes: {
        "models.call_failed": "El servicio de embeddings no respondió. Suele ser pasajero: reinténtalo en unos minutos.",
        chunk_limit: "El bot ya tiene 20.000 trozos, el máximo. Borra documentos que no uses y reinténtalo.",
      },
      unknown: "Algo falló al trocear el texto o al calcular sus embeddings. Reinténtalo; si vuelve a fallar, avisa al admin.",
      retry: "Reintentar",
      retrying: "Reintentando…",
    },
    preview: {
      title: "Texto extraído",
      meta: "Mostrando los primeros {shown} caracteres de {total}",
      label: "Vista previa del texto extraído",
    },
    remove: {
      trigger: "Borrar",
      title: "¿Borrar «{name}»?",
      description: "El asistente dejará de usarlo al momento y se borran su texto y sus trozos. No se puede deshacer.",
      confirm: "Borrar",
      cancel: "Cancelar",
    },
  } satisfies DocumentDetailTexts,
};

const en: typeof es = {
  states: {
    label: "Template states",
    ready: "Ready",
    warnings: "With warnings",
    failed: "Failed",
    replacing: "Replacing",
    client: "Client",
  },
  texts: {
    document: documentTextsEn,
    back: "Documents",
    uploaded: "Uploaded by {name}, {date}",
    embedding: "Embedding {model}",
    warnings: {
      tables_lost: "It had tables: their content was extracted as loose text and may have lost the order of rows and columns.",
      images_lost: "It had images: they were dropped, and any text inside them is missing.",
      truncated: "The text was longer than the limit and was cut: what remains at the end is not used.",
    },
    replacing:
      "A new version with this name is processing. Until it is ready the assistant keeps using this one; if the new one fails, this one stays.",
    failed: {
      label: "Could not be processed",
      codes: {
        "models.call_failed": "The embeddings service did not answer. It is usually temporary: retry in a few minutes.",
        chunk_limit: "The bot already has 20,000 chunks, the maximum. Delete documents you do not use and retry.",
      },
      unknown: "Something failed while splitting the text or computing its embeddings. Retry; if it fails again, tell the admin.",
      retry: "Retry",
      retrying: "Retrying…",
    },
    preview: {
      title: "Extracted text",
      meta: "Showing the first {shown} of {total} characters",
      label: "Preview of the extracted text",
    },
    remove: {
      trigger: "Delete",
      title: "Delete “{name}”?",
      description: "The assistant stops using it at once, and its text and chunks are deleted. This cannot be undone.",
      confirm: "Delete",
      cancel: "Cancel",
    },
  },
};

export const copy: Record<Lang, typeof es> = { es, en };