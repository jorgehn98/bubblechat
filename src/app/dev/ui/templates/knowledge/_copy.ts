import type { DocumentTexts } from "@/ui/templates/knowledge/DocumentStatus";
import type { KnowledgeDocumentsTexts } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

import type { Lang } from "../../_copy";

export const documentTextsEs: DocumentTexts = {
  status: { processing: "Procesando", ready: "Listo", failed: "Con error", replacing: "Reemplazando" },
  outdated: "Reindexar",
  types: { text: "Texto", txt: "TXT", md: "MD", pdf: "PDF", docx: "DOCX" },
};

export const documentTextsEn: DocumentTexts = {
  status: { processing: "Processing", ready: "Ready", failed: "Failed", replacing: "Replacing" },
  outdated: "Needs reindex",
  types: { text: "Text", txt: "TXT", md: "MD", pdf: "PDF", docx: "DOCX" },
};

const es = {
  states: {
    label: "Estados de la plantilla",
    ready: "Listos",
    empty: "Vacío",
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
  usage: (docs: string, chunks: string) => `${docs} de 200 documentos · ${chunks} de 20.000 trozos`,
  failed: "«Ficha BOMB-E27-RGB-9W.pdf» no se ha podido procesar: el servicio de embeddings no respondió.",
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
      note: "Solo se extrae el texto: las tablas y las imágenes se pierden. El fichero original no se guarda.",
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
      submitting: "Extrayendo el texto…",
      errors: {
        too_large:
          "Pasa del límite: 2 MB en TXT y MD, 20 MB en PDF, 10 MB en DOCX y 200.000 caracteres de texto pegado. Divídelo en partes.",
        too_many_pages: "El PDF tiene más de 300 páginas. Divídelo en partes y súbelas por separado.",
        encrypted: "El PDF está protegido con contraseña. Guárdalo sin protección y vuelve a subirlo.",
        no_text: "No hay texto que leer: parece un documento escaneado y no hacemos OCR. Sube una versión con texto.",
        too_much_text: "El texto extraído pasa de 1.000.000 de caracteres. Divídelo en partes.",
        unsupported_type: "Ese tipo de fichero no se admite. Sube TXT, MD, PDF o DOCX, o pega el texto.",
        too_many_documents: "Este bot ya tiene 200 documentos, el máximo. Borra los que no uses o reemplaza uno con el mismo nombre.",
        too_many_chunks: "Con este documento el bot pasaría de 20.000 trozos, el máximo. Borra documentos que no uses o súbelo más corto.",
        docx_rejected:
          "El DOCX está demasiado comprimido o tiene demasiados ficheros dentro para leerlo con seguridad. Guárdalo de nuevo desde Word o pega el texto.",
        extraction_failed: "No se ha podido leer el texto del fichero. Puede estar dañado: ábrelo, guárdalo de nuevo y vuelve a subirlo.",
        extraction_timeout: "Leer el fichero tardaba demasiado y se ha cortado. Divídelo en partes o pega el texto.",
        extraction_busy: "Hay otra extracción en curso. Inténtalo en unos segundos.",
      },
    },
    agent: {
      title: "Agente",
      meta: "Solo lo cambia el admin",
      label: "Usar en el agente",
      description: "El agente busca en estos documentos para responder. Necesita al menos un documento listo.",
      save: "Guardar",
      state: { on: "En uso", waiting: "Sin documentos listos", off: "Desactivado" },
    },
  } satisfies KnowledgeDocumentsTexts,
};

const en: typeof es = {
  states: {
    label: "Template states",
    ready: "Ready",
    empty: "Empty",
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
  usage: (docs: string, chunks: string) => `${docs} of 200 documents · ${chunks} of 20,000 chunks`,
  failed: "“Ficha BOMB-E27-RGB-9W.pdf” could not be processed: the embeddings service did not answer.",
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
      note: "Only the text is extracted: tables and images are lost. The original file is not kept.",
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
      submitting: "Extracting the text…",
      errors: {
        too_large:
          "Over the limit: 2 MB for TXT and MD, 20 MB for PDF, 10 MB for DOCX and 200,000 characters of pasted text. Split it into parts.",
        too_many_pages: "The PDF has more than 300 pages. Split it and upload the parts separately.",
        encrypted: "The PDF is password-protected. Save it without protection and upload it again.",
        no_text: "There is no text to read: it looks like a scanned document and there is no OCR. Upload a version with text.",
        too_much_text: "The extracted text is over 1,000,000 characters. Split it into parts.",
        unsupported_type: "That file type is not supported. Upload TXT, MD, PDF or DOCX, or paste the text.",
        too_many_documents: "This bot already has 200 documents, the maximum. Delete the ones you do not use or replace one with the same name.",
        too_many_chunks: "With this document the bot would pass 20,000 chunks, the maximum. Delete documents you do not use or upload a shorter one.",
        docx_rejected:
          "The DOCX is too compressed or holds too many files inside to read it safely. Save it again from Word or paste the text.",
        extraction_failed: "The text of the file could not be read. It may be damaged: open it, save it again and upload it again.",
        extraction_timeout: "Reading the file took too long and was stopped. Split it into parts or paste the text.",
        extraction_busy: "Another extraction is running. Try again in a few seconds.",
      },
    },
    agent: {
      title: "Agent",
      meta: "Only the admin changes it",
      label: "Use in the agent",
      description: "The agent searches these documents to answer. It needs at least one ready document.",
      save: "Save",
      state: { on: "In use", waiting: "No ready documents", off: "Off" },
    },
  },
};

export const copy: Record<Lang, typeof es> = { es, en };