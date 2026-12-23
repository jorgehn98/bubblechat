import type { DocumentTexts } from "@/ui/templates/knowledge/DocumentStatus";
import type { KnowledgeDocumentsTexts } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

import type { Lang } from "../../_copy";

export const documentTextsEs: DocumentTexts = {
  status: { queued: "En cola", processing: "Procesando", ready: "Listo", failed: "Con error", replacing: "Reemplazando" },
  outdated: "Reindexar",
  types: { text: "Texto", txt: "TXT", md: "MD", pdf: "PDF", docx: "DOCX" },
};

export const documentTextsEn: DocumentTexts = {
  status: { queued: "Queued", processing: "Processing", ready: "Ready", failed: "Failed", replacing: "Replacing" },
  outdated: "Needs reindex",
  types: { text: "Text", txt: "TXT", md: "MD", pdf: "PDF", docx: "DOCX" },
};

const es = {
  states: {
    label: "Estados de la plantilla",
    ready: "Listos",
    empty: "Vacío",
    queued: "En cola",
    processing: "Procesando",
    failed: "Con error",
    stuck: "Atascado",
    replacing: "Reemplazando",
    add: "Añadir",
    "add-error": "Añadir · error",
    "add-question": "Añadir · desde una pregunta",
    "client-add-question": "Cliente · desde una pregunta",
    client: "Cliente",
    loading: "Cargando",
  },
  title: { admin: "Faro", client: "Conocimiento" },
  subtitle: {
    admin: "Conocimiento: lo que Faro consulta para responder",
    client: "Lo que tu asistente consulta para responder",
  },
  bots: { label: "Bot", submit: "Ver" },
  usage: (docs: string, chunks: string) => `${docs} documentos · ${chunks} trozos`,
  failed: "«Ficha CASC-URB-M.pdf» no se ha podido procesar: el servicio de embeddings no respondió.",
  texts: {
    document: documentTextsEs,
    sectionsLabel: "Secciones del conocimiento",
    sections: { documents: "Documentos", catalogue: "Catálogo" },
    listTitle: "Documentos",
    columns: {
      name: "Nombre",
      type: "Tipo",
      size: "Tamaño",
      chunks: "Trozos",
      status: "Estado",
      updated: "Actualizado",
      actions: "Acciones",
    },
    missing: "Sin dato",
    empty:
      "Todavía no hay documentos. Sube manuales, fichas o preguntas frecuentes y el asistente los consultará para responder.",
    finding: { label: "Documentos con error", action: "Ver el documento", actionMany: "Ver el primero" },
    outdatedLabel: "Hay que reindexar",
    retry: "Reintentar",
    remove: {
      trigger: "Borrar",
      title: "¿Borrar «{name}»?",
      description: "El asistente dejará de usarlo al momento y se borran su texto y sus trozos. No se puede deshacer.",
      confirm: "Borrar",
      cancel: "Cancelar",
    },
    add: {
      trigger: "Añadir documento",
      title: "Añadir un documento",
      close: "Cerrar",
      note: "Solo se extrae el texto: las tablas y las imágenes se pierden. El fichero original solo se guarda mientras espera su turno para leerse, y se borra al terminar.",
      modesLabel: "Qué añadir",
      modes: { file: "Fichero", text: "Texto pegado" },
      file: {
        label: "Fichero",
        help: "TXT y MD hasta 2 MB; PDF hasta 20 MB y 300 páginas; DOCX hasta 10 MB. Si ya hay un documento con el mismo nombre, se reemplaza cuando el nuevo esté listo.",
        picker: { choose: "Elegir archivo", none: "Ningún archivo elegido" },
      },
      name: { label: "Nombre", help: "Si ya hay un documento con este nombre, se reemplaza cuando el nuevo esté listo." },
      text: { label: "Texto", help: "Hasta 200.000 caracteres." },
      submit: "Añadir",
      submitting: "Subiendo el fichero…",
      errors: {
        too_large:
          "Pasa del límite: 2 MB en TXT y MD, 20 MB en PDF, 10 MB en DOCX y 200.000 caracteres de texto pegado. Divídelo en partes.",
        too_many_pages: "El PDF tiene más de 300 páginas. Divídelo en partes y súbelas por separado.",
        encrypted: "El PDF está protegido con contraseña. Guárdalo sin protección y vuelve a subirlo.",
        no_text: "Tiene menos de 100 caracteres de texto. Si es un documento escaneado, sube una versión con texto: no hacemos OCR. Si es un texto corto, añádelo como «Texto pegado».",
        too_much_text: "El texto extraído pasa de 1.000.000 de caracteres. Divídelo en partes.",
        unsupported_type: "Ese tipo de fichero no se admite. Sube TXT, MD, PDF o DOCX, o pega el texto.",
        docx_rejected:
          "El DOCX está demasiado comprimido o tiene demasiados ficheros dentro para leerlo con seguridad. Guárdalo de nuevo desde Word o pega el texto.",
        extraction_failed: "No se ha podido leer el texto del fichero. Puede estar dañado: ábrelo, guárdalo de nuevo y vuelve a subirlo.",
        extraction_timeout: "Leer el fichero tardaba demasiado y se ha cortado. Divídelo en partes o pega el texto.",
        extraction_busy: "Ya hay un fichero tuyo subiéndose. Inténtalo en unos segundos.",
        too_many_queued: "Ya tienes 20 ficheros esperando su turno para leerse. Espera a que se procesen algunos y vuelve a intentarlo.",
      },
    },
    agent: {
      title: "Agente",
      meta: "Solo lo cambia el admin",
      label: "Usar en el agente",
      description: "El agente busca en estos documentos para responder. Necesita al menos un documento procesado.",
      save: "Guardar",
      state: { on: "En uso", waiting: "Sin documentos procesados", off: "Desactivado" },
    },
  } satisfies KnowledgeDocumentsTexts,
};

const en: typeof es = {
  states: {
    label: "Template states",
    ready: "Ready",
    empty: "Empty",
    queued: "Queued",
    processing: "Processing",
    failed: "Failed",
    stuck: "Stuck",
    replacing: "Replacing",
    add: "Add",
    "add-error": "Add · error",
    "add-question": "Add · from a question",
    "client-add-question": "Client · from a question",
    client: "Client",
    loading: "Loading",
  },
  title: { admin: "Faro", client: "Knowledge" },
  subtitle: {
    admin: "Knowledge: what Faro looks up to answer",
    client: "What your assistant looks up to answer",
  },
  bots: { label: "Bot", submit: "Show" },
  usage: (docs: string, chunks: string) => `${docs} documents · ${chunks} chunks`,
  failed: "“Ficha CASC-URB-M.pdf” could not be processed: the embeddings service did not answer.",
  texts: {
    document: documentTextsEn,
    sectionsLabel: "Knowledge sections",
    sections: { documents: "Documents", catalogue: "Catalogue" },
    listTitle: "Documents",
    columns: {
      name: "Name",
      type: "Type",
      size: "Size",
      chunks: "Chunks",
      status: "Status",
      updated: "Updated",
      actions: "Actions",
    },
    missing: "No data",
    empty: "No documents yet. Upload manuals, data sheets or FAQs and the assistant will look them up to answer.",
    finding: { label: "Documents that failed", action: "See the document", actionMany: "See the first one" },
    outdatedLabel: "A reindex is needed",
    retry: "Retry",
    remove: {
      trigger: "Delete",
      title: "Delete “{name}”?",
      description: "The assistant stops using it at once, and its text and chunks are deleted. This cannot be undone.",
      confirm: "Delete",
      cancel: "Cancel",
    },
    add: {
      trigger: "Add document",
      title: "Add a document",
      close: "Close",
      note: "Only the text is extracted: tables and images are lost. The original file is kept only while it waits for its turn to be read, and is deleted when that is done.",
      modesLabel: "What to add",
      modes: { file: "File", text: "Pasted text" },
      file: {
        label: "File",
        help: "TXT and MD up to 2 MB; PDF up to 20 MB and 300 pages; DOCX up to 10 MB. A document with the same name is replaced once the new one is ready.",
        picker: { choose: "Choose file", none: "No file chosen" },
      },
      name: { label: "Name", help: "A document with this name is replaced once the new one is ready." },
      text: { label: "Text", help: "Up to 200,000 characters." },
      submit: "Add",
      submitting: "Uploading the file…",
      errors: {
        too_large:
          "Over the limit: 2 MB for TXT and MD, 20 MB for PDF, 10 MB for DOCX and 200,000 characters of pasted text. Split it into parts.",
        too_many_pages: "The PDF has more than 300 pages. Split it and upload the parts separately.",
        encrypted: "The PDF is password-protected. Save it without protection and upload it again.",
        no_text: "It has fewer than 100 characters of text. If it is a scanned document, upload a version with text: there is no OCR. If it is a short text, add it as “Pasted text”.",
        too_much_text: "The extracted text is over 1,000,000 characters. Split it into parts.",
        unsupported_type: "That file type is not supported. Upload TXT, MD, PDF or DOCX, or paste the text.",
        docx_rejected:
          "The DOCX is too compressed or holds too many files inside to read it safely. Save it again from Word or paste the text.",
        extraction_failed: "The text of the file could not be read. It may be damaged: open it, save it again and upload it again.",
        extraction_timeout: "Reading the file took too long and was stopped. Split it into parts or paste the text.",
        extraction_busy: "You already have a file uploading. Try again in a few seconds.",
        too_many_queued: "You already have 20 files waiting for their turn to be read. Wait for some to be processed and try again.",
      },
    },
    agent: {
      title: "Agent",
      meta: "Only the admin changes it",
      label: "Use in the agent",
      description: "The agent searches these documents to answer. It needs at least one processed document.",
      save: "Save",
      state: { on: "In use", waiting: "No processed documents", off: "Off" },
    },
  },
};

export const copy: Record<Lang, typeof es> = { es, en };