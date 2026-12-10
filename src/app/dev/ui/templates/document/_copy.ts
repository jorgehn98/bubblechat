import type { DocumentDetailTexts } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import type { Lang } from "../../_copy";
import { documentTextsEn, documentTextsEs } from "../knowledge/_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    ready: "Listo",
    warnings: "Con avisos",
    failed: "Con error",
    stuck: "Atascado",
    replacing: "Reemplazando",
    client: "Cliente",
  },
  texts: {
    document: documentTextsEs,
    back: "Documentos",
    uploaded: "Subido por {name}, {date}",
    uploadedOn: "Subido el {date}",
    embedding: "Embedding {model}",
    warnings: {
      tables_lost: "Tenía tablas: su contenido se ha extraído como texto suelto y puede haber perdido el orden de filas y columnas.",
      images_lost: "Tenía imágenes: se han descartado, y el texto que hubiera dentro de ellas no está.",
      truncated: "El texto era más largo que el límite y se ha recortado: lo que queda al final no se usa.",
    },
    replacing:
      "Hay una versión nueva con este nombre procesándose. Hasta que esté lista, el asistente sigue usando esta; si la nueva falla, esta se queda.",
    outdated: "Se indexó con otro modelo de embeddings, así que el asistente no lo consulta. Avisa a quien administra la instancia: se arregla con el comando reindex-knowledge, desde los mismos textos, sin volver a subir nada.",
    stuck: {
      label: "Atascado",
      text: "Lleva horas procesándose y su tarea se ha perdido (también si es la nueva versión de este documento). Reintentar lo vuelve a poner en cola.",
    },
    failed: {
      label: "No se ha podido procesar",
      codes: {
        "models.call_failed": "El servicio de embeddings no respondió. Suele ser pasajero: reinténtalo en unos minutos.",
        "models.missing_key": "Este bot no tiene una clave de OpenRouter configurada, así que no se pueden calcular los embeddings. Avisa al admin y reinténtalo.",
        too_many_chunks: "Con este documento el bot pasaría de 20.000 trozos, el máximo. Borra documentos que no uses y reinténtalo.",
        ingest_not_queued: "El documento no ha podido ponerse en cola para procesarse. Reinténtalo; si vuelve a fallar, avisa al admin.",
        ingest_failed: "Un fallo interno impidió guardar el documento, y no es del servicio de embeddings. Reinténtalo en unos minutos; si vuelve a fallar, avisa al admin.",
        stuck: "Se han agotado los intentos de procesarlo sin que ninguno terminara. Reinténtalo; si vuelve a fallar, avisa al admin.",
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
    stuck: "Stuck",
    replacing: "Replacing",
    client: "Client",
  },
  texts: {
    document: documentTextsEn,
    back: "Documents",
    uploaded: "Uploaded by {name}, {date}",
    uploadedOn: "Uploaded on {date}",
    embedding: "Embedding {model}",
    warnings: {
      tables_lost: "It had tables: their content was extracted as loose text and may have lost the order of rows and columns.",
      images_lost: "It had images: they were dropped, and any text inside them is missing.",
      truncated: "The text was longer than the limit and was cut: what remains at the end is not used.",
    },
    replacing:
      "A new version with this name is processing. Until it is ready the assistant keeps using this one; if the new one fails, this one stays.",
    outdated: "It was indexed with another embedding model, so the assistant does not consult it. Tell whoever administers the instance: the reindex-knowledge command fixes it from the stored text, with nothing to upload again.",
    stuck: {
      label: "Stuck",
      text: "It has been processing for hours and its job was lost (this includes the new version of this document). Retrying puts it back in the queue.",
    },
    failed: {
      label: "Could not be processed",
      codes: {
        "models.call_failed": "The embeddings service did not answer. It is usually temporary: retry in a few minutes.",
        "models.missing_key": "This bot has no OpenRouter key configured, so the embeddings cannot be computed. Tell the admin and retry.",
        too_many_chunks: "With this document the bot would pass 20,000 chunks, the maximum. Delete documents you do not use and retry.",
        ingest_not_queued: "The document could not be queued for processing. Retry; if it fails again, tell the admin.",
        ingest_failed: "An internal failure stopped the document from being saved; it is not the embeddings service. Retry in a few minutes; if it fails again, tell the admin.",
        stuck: "Every attempt to process it was used up without one finishing. Retry; if it fails again, tell the admin.",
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