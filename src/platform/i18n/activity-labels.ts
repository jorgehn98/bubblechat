// Labels of the codes the platform records, for the admin's activity panel (/activity). They live here and not in
// es.ts and en.ts because the keys are codes with dots, and t() splits its keys by dots.
//
// Every code of an event (`record` of @/platform/events, such as "knowledge.ingest_failed") and every action of the
// change log (`record` of @/platform/audit, such as "bot.pause") needs an entry in both languages, and so does every
// type of subject (the `type` of an audit subject and the `subjectType` of an event). The test next to this file
// searches src/ for them and fails by name when one is missing: a task that records a new code adds its entry here.

/**
 * The same text in each language of the panel. It does not import `Locale` from the dictionary's index, which
 * re-exports this module: adding a language there fails to compile where a label is looked up with it.
 */
export type Label = Readonly<Record<"es" | "en", string>>;
type Locale = keyof Label;

const own = (table: Readonly<Record<string, Label>>, key: string): Label | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** Event codes: the core's name, a dot and what happened. */
export const eventLabels: Readonly<Record<string, Label>> = {
  "access.sign_in_rate_limited": { es: "Inicio de sesión bloqueado por demasiados intentos", en: "Sign-in blocked after too many attempts" },
  "agent.answer_incomplete": { es: "Respuesta del agente cortada o vacía", en: "Agent answer cut short or empty" },
  "agent.answer_not_stored": { es: "Respuesta del agente sin guardar", en: "Agent answer not stored" },
  "agent.contact_notice_fallback": { es: "Aviso de contacto con el texto de respaldo", en: "Contact notice with the fallback text" },
  "agent.contact_notice_not_marked": { es: "Aviso de contacto sin marcar como mostrado", en: "Contact notice not marked as shown" },
  "agent.tool_name_conflict": { es: "Herramienta externa descartada por repetir un nombre", en: "External tool dropped for repeating a name" },
  "agent.tool_call_not_recorded": { es: "Llamada a herramienta sin registrar", en: "Tool call not recorded" },
  "agent.tool_status_failed": { es: "Herramienta fuera del turno por un fallo", en: "Tool left out of the turn after a failure" },
  "agent.url_repaired": { es: "Enlaces de una respuesta corregidos", en: "Links of an answer repaired" },
  "alerts.rate_limited": { es: "Alertas rechazadas por exceso de envíos", en: "Alerts refused: too many sent" },
  "alerts.received": { es: "Alerta de una automatización", en: "Automation alert" },
  "ingest.rate_limited": { es: "Peticiones de ingesta rechazadas por exceso de envíos", en: "Ingest requests refused: too many sent" },
  "analytics.analysis_error": { es: "Error al analizar una conversación", en: "Error while analysing a conversation" },
  "analytics.analysis_failed": { es: "Análisis de una conversación fallido", en: "Conversation analysis failed" },
  "analytics.orphans_purged": { es: "Análisis de conversaciones borradas eliminados", en: "Analyses of deleted conversations removed" },
  "analytics.purge_failed": { es: "Fallo al limpiar análisis de conversaciones borradas", en: "Cleaning analyses of deleted conversations failed" },
  "billing.close_failed": { es: "No se pudo cerrar el mes de un cliente", en: "A client's month could not be closed" },
  "billing.close_run_failed": { es: "El cierre de mes no pudo leer sus datos", en: "The month close could not read its data" },
  "billing.fx_failed": { es: "No se pudieron obtener los tipos de cambio del BCE", en: "ECB exchange rates could not be fetched" },
  "catalogue.import_applied": { es: "Importación de catálogo aplicada", en: "Catalogue import applied" },
  "catalogue.search_failed": { es: "Búsqueda del catálogo fallida", en: "Catalogue search failed" },
  "conversations.rate_limited": { es: "Límite de uso alcanzado", en: "Usage limit reached" },
  "conversations.tool_rate_limited": { es: "Límite de llamadas a herramientas alcanzado", en: "Tool call limit reached" },
  "infra.sync_failed": { es: "Fallo al leer el uso de Railway", en: "Reading Railway usage failed" },
  "infra.unknown_measurement": { es: "Medida de uso de Railway desconocida", en: "Unknown Railway usage measurement" },
  "knowledge.extraction_failed": { es: "No se pudo extraer el texto de un documento", en: "Document text could not be extracted" },
  "knowledge.ingest_failed": { es: "Fallo al procesar un documento", en: "Document processing failed" },
  "knowledge.reindex_queued": { es: "Reindexado del conocimiento encolado", en: "Knowledge reindex queued" },
  "knowledge.rerank_degraded": { es: "Reordenación del conocimiento fallida: se usó el orden de la búsqueda", en: "Knowledge rerank failed: the search's own order was used" },
  "knowledge.search_degraded": { es: "Búsqueda de conocimiento degradada", en: "Knowledge search degraded" },
  "knowledge.vacuum_skipped": { es: "Sin permiso para limpiar el índice de búsqueda del conocimiento", en: "No permission to clean up the knowledge search index" },
  "leads.delivery_failed": { es: "Entrega de un contacto al webhook fallida", en: "Contact delivery to the webhook failed" },
  "leads.delivery_slow": { es: "Entrega de un contacto lenta", en: "Slow contact delivery" },
  "models.account_key_toggle_failed": { es: "No se pudo activar o retirar la clave del cliente", en: "The client's key could not be turned on or retired" },
  "models.account_provision_failed": { es: "Fallo al preparar la cuenta de OpenRouter del cliente", en: "Setting up the client's OpenRouter account failed" },
  "models.account_provisioned": { es: "Cuenta de OpenRouter del cliente preparada", en: "Client's OpenRouter account set up" },
  "models.call_failed": { es: "Llamada al modelo fallida", en: "Model call failed" },
  "models.cost_unavailable": { es: "Coste de una llamada al modelo no disponible", en: "Model call cost unavailable" },
  "models.reconcile_drift": { es: "El coste real de un día se desvía de la estimación", en: "A day's real cost differs from the estimate" },
  "models.reconcile_failed": { es: "No se pudo cuadrar el coste de un día", en: "A day's cost could not be reconciled" },
  "models.reconcile_stale": { es: "Un día lleva demasiado sin cuadrar", en: "A day has been unreconciled for too long" },
  "models.record_failed": { es: "Llamada al modelo sin registrar", en: "Model call not recorded" },
  "models.spend_anomaly": { es: "Gasto anómalo de un bot", en: "Unusual spend by a bot" },
  "models.spend_cap_near": { es: "Un bot se acerca a su tope de gasto", en: "A bot is close to its spend cap" },
  "models.spend_cap_reached": { es: "Un bot ha llegado a su tope de gasto", en: "A bot has reached its spend cap" },
  "models.tool_call_rejected": { es: "Llamada a herramienta del modelo rechazada", en: "Model tool call rejected" },
  "privacy.forget_failed": { es: "Fallo al borrar una conversación", en: "Conversation erasure failed" },
  "privacy.purge_failed": { es: "Fallo en la purga por retención", en: "Retention purge failed" },
  "privacy.purged": { es: "Purga por retención completada", en: "Retention purge completed" },
  "tools.call_failed": { es: "Llamada a herramienta fallida", en: "Tool call failed" },
  "tools.call_slow": { es: "Llamada a herramienta lenta", en: "Slow tool call" },
  "tools.mcp_down": { es: "Servidor MCP caído", en: "MCP server down" },
  "tools.mcp_refresh_failed": { es: "No se pudo listar un servidor MCP", en: "MCP server listing failed" },
  "tools.mcp_tool_changed": { es: "Herramienta MCP cambiada y desactivada", en: "MCP tool changed and switched off" },
  "tools.mcp_tool_removed": { es: "Herramienta MCP retirada por el servidor", en: "MCP tool removed by the server" },
};

/** Actions of the change log. */
export const auditActionLabels: Readonly<Record<string, Label>> = {
  "access.admin_create": { es: "Admin creado", en: "Admin created" },
  "access.admin_reset": { es: "Contraseña del admin restablecida", en: "Admin password reset" },
  "access.client_sessions_revoke": { es: "Sesiones del cliente cerradas", en: "Client sessions ended" },
  "access.mcp_token_create": { es: "Token de MCP creado", en: "MCP token created" },
  "access.mcp_token_revoke": { es: "Token de MCP revocado", en: "MCP token revoked" },
  "access.password_change": { es: "Contraseña cambiada", en: "Password changed" },
  "access.sessions_revoke_password_failures": { es: "Sesiones cerradas por contraseñas erróneas", en: "Sessions ended after wrong passwords" },
  "access.user_create": { es: "Usuario creado", en: "User created" },
  "access.user_disable": { es: "Usuario bloqueado", en: "User blocked" },
  "access.user_enable": { es: "Usuario desbloqueado", en: "User unblocked" },
  "access.user_password_reset": { es: "Contraseña temporal de usuario emitida", en: "User temporary password issued" },
  "alerts.delete": { es: "Alerta borrada", en: "Alert deleted" },
  "alerts.key_create": { es: "Clave de alertas creada", en: "Alerts key created" },
  "alerts.key_regenerate": { es: "Clave de alertas regenerada", en: "Alerts key regenerated" },
  "alerts.key_revoke": { es: "Clave de alertas revocada", en: "Alerts key revoked" },
  "ingest.key_create": { es: "Clave de ingesta creada", en: "Ingest key created" },
  "ingest.key_regenerate": { es: "Clave de ingesta regenerada", en: "Ingest key regenerated" },
  "ingest.key_revoke": { es: "Clave de ingesta revocada", en: "Ingest key revoked" },
  "analytics.set_settings": { es: "Ajustes de analítica cambiados", en: "Analytics settings changed" },
  "appearance.create": { es: "Apariencia creada", en: "Appearance created" },
  "appearance.image_remove": { es: "Imagen de apariencia quitada", en: "Appearance image removed" },
  "appearance.image_set": { es: "Imagen de apariencia cambiada", en: "Appearance image changed" },
  "appearance.update": { es: "Apariencia editada", en: "Appearance edited" },
  "appearances.default_branding": { es: "«Powered by» por defecto cambiado", en: "Default “Powered by” changed" },
  "billing.month_close": { es: "Mes de un cliente cerrado", en: "Client's month closed" },
  "billing.month_reclose": { es: "Mes de un cliente cerrado de nuevo", en: "Client's month closed again" },
  "billing.pricing_update": { es: "Cuota y margen del cliente cambiados", en: "Client's fee and margin changed" },
  "billing.settings_update": { es: "Ajustes de facturación cambiados", en: "Billing settings changed" },
  "bot.create": { es: "Bot creado", en: "Bot created" },
  "bot.pause": { es: "Bot pausado", en: "Bot paused" },
  "bot.restore_agent": { es: "Versión de la configuración del agente restaurada", en: "Agent configuration version restored" },
  "bot.resume": { es: "Bot reactivado", en: "Bot resumed" },
  "bot.update_agent": { es: "Agente del bot editado", en: "Bot agent edited" },
  "bot.update_languages": { es: "Idiomas del bot editados", en: "Bot languages edited" },
  "bot.update_feedback": { es: "Valoración de respuestas del bot editada", en: "Bot answer feedback edited" },
  "catalogue.agent_disable": { es: "Catálogo desactivado para el agente", en: "Catalogue turned off for the agent" },
  "catalogue.agent_enable": { es: "Catálogo activado para el agente", en: "Catalogue turned on for the agent" },
  "catalogue.columns_update": { es: "Columnas del catálogo editadas", en: "Catalogue columns edited" },
  "catalogue.import_apply": { es: "Importación de catálogo aplicada", en: "Catalogue import applied" },
  "catalogue.row_create": { es: "Fila de catálogo creada", en: "Catalogue row created" },
  "catalogue.row_delete": { es: "Fila de catálogo borrada", en: "Catalogue row deleted" },
  "catalogue.row_update": { es: "Fila de catálogo editada", en: "Catalogue row edited" },
  "client.archive": { es: "Cliente archivado", en: "Client archived" },
  "client.create": { es: "Cliente creado", en: "Client created" },
  "client.rename": { es: "Cliente renombrado", en: "Client renamed" },
  "client.restore": { es: "Cliente restaurado", en: "Client restored" },
  "conversation.delete": { es: "Conversación borrada", en: "Conversation deleted" },
  "conversations.set_retention": { es: "Retención de conversaciones cambiada", en: "Conversation retention changed" },
  "infra.add_project_token": { es: "Token de proyecto de Railway añadido", en: "Railway project token added" },
  "infra.connect_railway": { es: "Railway conectado", en: "Railway connected" },
  "infra.disconnect_railway": { es: "Railway desconectado", en: "Railway disconnected" },
  "infra.link_client": { es: "Proyectos de Railway del cliente cambiados", en: "Client's Railway projects changed" },
  "infra.remove_project_token": { es: "Token de proyecto de Railway quitado", en: "Railway project token removed" },
  "infra.replace_project_token": { es: "Token de proyecto de Railway sustituido", en: "Railway project token replaced" },
  "infra.set_client_source": { es: "Fuente del coste de infraestructura del cliente cambiada", en: "Client's infrastructure cost source changed" },
  "infra.set_price": { es: "Precio de uso de Railway cambiado", en: "Railway usage price changed" },
  "instance.logo_remove": { es: "Logo del panel quitado", en: "Panel logo removed" },
  "instance.logo_set": { es: "Logo del panel cambiado", en: "Panel logo changed" },
  "instance.settings_update": { es: "Ajustes de la instancia cambiados", en: "Instance settings changed" },
  "knowledge.add_document": { es: "Documento añadido", en: "Document added" },
  "knowledge.delete_document": { es: "Documento borrado", en: "Document deleted" },
  "knowledge.replace_document": { es: "Documento reemplazado", en: "Document replaced" },
  "knowledge.retry_document": { es: "Documento reintentado", en: "Document retried" },
  "knowledge.set_agent_enabled": { es: "Uso del conocimiento por el agente cambiado", en: "Agent use of the knowledge changed" },
  "knowledge.set_embedding": { es: "Modelo de embeddings del conocimiento cambiado", en: "Knowledge embedding model changed" },
  "knowledge.set_rerank": { es: "Reordenador del conocimiento cambiado", en: "Knowledge reranker changed" },
  "leads.capture": { es: "Contacto recogido", en: "Contact captured" },
  "leads.define_form": { es: "Formulario de contacto editado", en: "Contact form edited" },
  "leads.delete": { es: "Contacto borrado", en: "Contact deleted" },
  "leads.export": { es: "Contactos exportados", en: "Contacts exported" },
  "leads.resend": { es: "Contacto reenviado", en: "Contact resent" },
  "leads.set_retention": { es: "Retención de contactos cambiada", en: "Contact retention changed" },
  "leads.set_webhook": { es: "Webhook de contactos editado", en: "Contacts webhook edited" },
  "leads.test_webhook": { es: "Webhook de contactos probado", en: "Contacts webhook tested" },
  "leads.update": { es: "Contacto actualizado", en: "Contact updated" },
  "mcp.tool_called": { es: "Herramienta usada por MCP", en: "Tool used over MCP" },
  "models.provision_account": { es: "Cuenta de OpenRouter del cliente creada", en: "Client's OpenRouter account created" },
  "models.set_bot_spend_cap": { es: "Tope de gasto del bot cambiado", en: "Bot spend cap changed" },
  "models.set_client_key_enabled": { es: "Clave de OpenRouter del cliente activada o desactivada", en: "Client's OpenRouter key turned on or off" },
  "models.set_manual_key": { es: "Clave de OpenRouter del cliente pegada a mano", en: "Client's OpenRouter key pasted by hand" },
  "privacy.erase": { es: "Datos de una persona borrados", en: "Person's data erased" },
  "privacy.export": { es: "Datos de una persona exportados", en: "Person's data exported" },
  "privacy.search": { es: "Datos de una persona buscados", en: "Person's data searched" },
  "tools.create_http_tool": { es: "Herramienta webhook creada", en: "Webhook tool created" },
  "tools.create_mcp_server": { es: "Servidor MCP creado", en: "MCP server created" },
  "tools.delete_http_tool": { es: "Herramienta webhook borrada", en: "Webhook tool deleted" },
  "tools.delete_mcp_server": { es: "Servidor MCP borrado", en: "MCP server deleted" },
  "tools.refresh_mcp_server": { es: "Servidor MCP listado", en: "MCP server listed" },
  "tools.set_mcp_tool_options": { es: "Opciones de herramienta MCP cambiadas", en: "MCP tool options changed" },
  "tools.test_http_tool": { es: "Herramienta webhook probada", en: "Webhook tool tested" },
  "tools.test_mcp_tool": { es: "Herramienta MCP probada", en: "MCP tool tested" },
  "tools.update_http_tool": { es: "Herramienta webhook editada", en: "Webhook tool edited" },
  "tools.update_mcp_server": { es: "Servidor MCP editado", en: "MCP server edited" },
};

/** What a change or an event is about: the `type` of an audit subject and the `subjectType` of an event. */
export const subjectTypeLabels: Readonly<Record<string, Label>> = {
  alert: { es: "Alerta", en: "Alert" },
  alert_key: { es: "Clave de alertas", en: "Alerts key" },
  ingest_key: { es: "Clave de ingesta", en: "Ingest key" },
  "analytics.settings": { es: "Ajustes de analítica", en: "Analytics settings" },
  appearance: { es: "Apariencia", en: "Appearance" },
  "appearances.defaults": { es: "«Powered by» por defecto", en: "Default “Powered by”" },
  "billing.client_pricing": { es: "Cuota y margen del cliente", en: "Client's fee and margin" },
  "billing.month_close": { es: "Cierre de mes del cliente", en: "Client's month close" },
  "billing.settings": { es: "Ajustes de facturación", en: "Billing settings" },
  bot: { es: "Bot", en: "Bot" },
  bot_spend_cap: { es: "Tope de gasto del bot", en: "Bot spend cap" },
  catalogue: { es: "Catálogo", en: "Catalogue" },
  client_account: { es: "Cuenta de OpenRouter del cliente", en: "Client's OpenRouter account" },
  client: { es: "Cliente", en: "Client" },
  conversation: { es: "Conversación", en: "Conversation" },
  infra_client: { es: "Coste de infraestructura del cliente", en: "Client's infrastructure cost" },
  infra_price: { es: "Precio de uso de Railway", en: "Railway usage price" },
  "instance.settings": { es: "Ajustes de la instancia", en: "Instance settings" },
  knowledge_document: { es: "Documento", en: "Document" },
  lead: { es: "Contacto", en: "Contact" },
  leads: { es: "Exportación de contactos", en: "Contacts export" },
  mcp_server: { es: "Servidor MCP", en: "MCP server" },
  mcp_token: { es: "Token de MCP", en: "MCP token" },
  model_call: { es: "Llamada al modelo", en: "Model call" },
  privacy_request: { es: "Solicitud de privacidad", en: "Privacy request" },
  railway_connection: { es: "Conexión con Railway", en: "Railway connection" },
  railway_project_token: { es: "Token de proyecto de Railway", en: "Railway project token" },
  tool: { es: "Herramienta", en: "Tool" },
  user: { es: "Usuario", en: "User" },
};

/**
 * The core's name, the part of a code before its first dot, for the events' filter. Every prefix of an event code
 * needs one.
 */
export const coreLabels: Readonly<Record<string, Label>> = {
  access: { es: "Acceso", en: "Access" },
  agent: { es: "Agente", en: "Agent" },
  alerts: { es: "Alertas", en: "Alerts" },
  analytics: { es: "Analítica", en: "Analytics" },
  billing: { es: "Facturación", en: "Billing" },
  catalogue: { es: "Catálogo", en: "Catalogue" },
  conversations: { es: "Conversaciones", en: "Conversations" },
  infra: { es: "Infraestructura", en: "Infrastructure" },
  ingest: { es: "Ingesta", en: "Ingest" },
  knowledge: { es: "Conocimiento", en: "Knowledge" },
  leads: { es: "Contactos", en: "Contacts" },
  models: { es: "Modelos", en: "Models" },
  privacy: { es: "Privacidad", en: "Privacy" },
  tools: { es: "Herramientas", en: "Tools" },
};

/** The label of an event code, or null when it has none (show the raw code). */
export const eventLabel = (locale: Locale, code: string): string | null => own(eventLabels, code)?.[locale] ?? null;

/** The label of an action of the change log, or null when it has none. */
export const auditActionLabel = (locale: Locale, action: string): string | null => own(auditActionLabels, action)?.[locale] ?? null;

/** The label of a type of subject, or null when it has none. */
export const subjectTypeLabel = (locale: Locale, type: string): string | null => own(subjectTypeLabels, type)?.[locale] ?? null;

/** The label of a core's name, or null when it has none. */
export const coreLabel = (locale: Locale, core: string): string | null => own(coreLabels, core)?.[locale] ?? null;

/** The cores that have events, by their labels in `locale`: the options of the events' filter. */
export function eventCores(locale: Locale): Array<{ value: string; label: string }> {
  const cores = new Set(Object.keys(eventLabels).map((code) => code.slice(0, code.indexOf("."))));
  return [...cores].map((value) => ({ value, label: coreLabel(locale, value) ?? value })).toSorted((a, b) => a.label.localeCompare(b.label, locale));
}

/** The types of subject of the change log, by their labels in `locale`: the options of its filter. */
export function subjectTypes(locale: Locale): Array<{ value: string; label: string }> {
  return Object.keys(subjectTypeLabels)
    .map((value) => ({ value, label: subjectTypeLabel(locale, value) ?? value }))
    .toSorted((a, b) => a.label.localeCompare(b.label, locale));
}
