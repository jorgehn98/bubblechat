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
      content_lost: "Tenía ecuaciones, ciertos campos de Word o texto con la dirección forzada que no se pueden leer: su contenido no está. Si hace falta, escríbelo como texto normal en el documento y vuelve a subirlo.",
      hidden_text: "Tiene texto marcado como oculto en Word: se ha extraído como el resto y el asistente puede usarlo al responder. Si no debe conocerse, bórralo del documento y vuelve a subirlo.",
      truncated: "El texto era más largo que el límite y se ha recortado: lo que queda al final no se usa.",
    },
    queued: "Está en cola: espera su turno para leer el texto del fichero, de dos en dos. Esta página se actualiza sola; si el fichero no se puede leer, aquí se dirá el motivo.",
    replacing:
      "Hay una versión nueva con este nombre procesándose. Hasta que esté lista, el asistente sigue usando esta; si la nueva falla, esta se queda.",
    outdated: "Se indexó con otro modelo de embeddings: hasta que se reindexe, el asistente lo encuentra por palabras clave, no por significado. Avisa a quien administra la instancia: se arregla con el comando reindex-knowledge, desde los mismos textos, sin volver a subir nada.",
    stuck: {
      label: "Atascado",
      text: "Lleva horas procesándose y su tarea se ha perdido (también si es la nueva versión de este documento). Reintentar lo vuelve a poner en cola.",
    },
    failed: {
      label: "No se ha podido procesar",
      codes: {
        "models.call_failed": "El servicio de embeddings no respondió. Suele ser pasajero: reinténtalo en unos minutos.",
        "models.missing_key": "Este bot no tiene una clave de OpenRouter configurada, así que no se pueden calcular los embeddings. Avisa al admin y reinténtalo.",
        ingest_not_queued: "El documento no ha podido ponerse en cola para procesarse. Reinténtalo; si vuelve a fallar, avisa al admin.",
        ingest_failed: "Un fallo interno impidió guardar el documento, y no es del servicio de embeddings. Reinténtalo en unos minutos; si vuelve a fallar, avisa al admin.",
        stuck: "Se han agotado los intentos de procesarlo sin que ninguno terminara. Reinténtalo; si vuelve a fallar, avisa al admin.",
        too_large: "Pasa del límite: 20 MB en PDF y 10 MB en DOCX. Divídelo en partes y vuelve a subirlo.",
        too_many_pages: "El PDF tiene más de 300 páginas. Divídelo en partes y súbelas por separado.",
        encrypted: "El PDF está protegido con contraseña. Guárdalo sin protección y vuelve a subirlo.",
        no_text: "Tiene menos de 100 caracteres de texto. Si es un documento escaneado, sube una versión con texto: no hacemos OCR. Si es un texto corto, añádelo como «Texto pegado».",
        too_much_text: "El texto extraído pasa de 1.000.000 de caracteres. Divídelo en partes y vuelve a subirlo.",
        unsupported_type: "El fichero no es de un tipo que se pueda leer. Sube un PDF o un DOCX, o pega el texto.",
        docx_rejected:
          "El DOCX está demasiado comprimido o tiene demasiados ficheros dentro para leerlo con seguridad. Guárdalo de nuevo desde Word o pega el texto.",
        extraction_failed: "No se ha podido leer el texto del fichero. Puede estar dañado: ábrelo, guárdalo de nuevo y vuelve a subirlo.",
        extraction_timeout: "Leer el fichero tardaba demasiado y se ha cortado. Divídelo en partes o pega el texto, y vuelve a subirlo.",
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
      content_lost: "It had equations, certain Word fields or text with a forced direction that cannot be read: their content is missing. If you need it, write it as plain text in the document and upload it again.",
      hidden_text: "It has text marked as hidden in Word: it was extracted like the rest and the assistant can use it to answer. If nobody should know it, delete it from the document and upload it again.",
      truncated: "The text was longer than the limit and was cut: what remains at the end is not used.",
    },
    queued: "It is queued: it waits for its turn to have the text of the file read, two at a time. This page updates itself; if the file cannot be read, the reason will be shown here.",
    replacing:
      "A new version with this name is processing. Until it is ready the assistant keeps using this one; if the new one fails, this one stays.",
    outdated: "It was indexed with another embedding model: until it is reindexed, the assistant finds it by keywords, not by meaning. Tell whoever administers the instance: the reindex-knowledge command fixes it from the stored text, with nothing to upload again.",
    stuck: {
      label: "Stuck",
      text: "It has been processing for hours and its job was lost (this includes the new version of this document). Retrying puts it back in the queue.",
    },
    failed: {
      label: "Could not be processed",
      codes: {
        "models.call_failed": "The embeddings service did not answer. It is usually temporary: retry in a few minutes.",
        "models.missing_key": "This bot has no OpenRouter key configured, so the embeddings cannot be computed. Tell the admin and retry.",
        ingest_not_queued: "The document could not be queued for processing. Retry; if it fails again, tell the admin.",
        ingest_failed: "An internal failure stopped the document from being saved; it is not the embeddings service. Retry in a few minutes; if it fails again, tell the admin.",
        stuck: "Every attempt to process it was used up without one finishing. Retry; if it fails again, tell the admin.",
        too_large: "It is over the limit: 20 MB for a PDF and 10 MB for a DOCX. Split it into parts and upload it again.",
        too_many_pages: "The PDF has more than 300 pages. Split it into parts and upload them separately.",
        encrypted: "The PDF is password protected. Save it without protection and upload it again.",
        no_text: "It has fewer than 100 characters of text. If it is a scanned document, upload a version with text: there is no OCR. If it is a short text, add it as “Pasted text”.",
        too_much_text: "The extracted text is over 1,000,000 characters. Split it into parts and upload it again.",
        unsupported_type: "The file is not of a type that can be read. Upload a PDF or a DOCX, or paste the text.",
        docx_rejected:
          "The DOCX is too compressed or holds too many files inside to read it safely. Save it again from Word or paste the text.",
        extraction_failed: "The text of the file could not be read. It may be damaged: open it, save it again and upload it again.",
        extraction_timeout: "Reading the file took too long and was stopped. Split it into parts or paste the text, and upload it again.",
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