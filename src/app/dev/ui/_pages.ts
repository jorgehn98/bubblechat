// Gallery pages, rendered as the index on /dev/ui. Templates are added by a
// later writer: flip `ready` when the page exists.
export type GalleryPage = { href: string; title: { es: string; en: string }; ready: boolean };

export const galleryPages: GalleryPage[] = [
  { href: "/dev/ui", title: { es: "Componentes y estados", en: "Components and states" }, ready: true },
  { href: "/dev/ui/shell", title: { es: "Shell de la aplicación", en: "Application shell" }, ready: true },
  { href: "/dev/ui/templates/login", title: { es: "Plantilla · acceso", en: "Template · sign in" }, ready: true },
  { href: "/dev/ui/templates/password", title: { es: "Plantilla · contraseña", en: "Template · password" }, ready: true },
  { href: "/dev/ui/templates/clients", title: { es: "Plantilla · clientes", en: "Template · clients" }, ready: true },
  { href: "/dev/ui/templates/client", title: { es: "Plantilla · cliente", en: "Template · client" }, ready: true },
  { href: "/dev/ui/templates/bots", title: { es: "Plantilla · bots", en: "Template · bots" }, ready: true },
  { href: "/dev/ui/templates/bot", title: { es: "Plantilla · bot", en: "Template · bot" }, ready: true },
  { href: "/dev/ui/templates/bot-form", title: { es: "Plantilla · nuevo bot", en: "Template · new bot" }, ready: true },
  { href: "/dev/ui/templates/appearance", title: { es: "Plantilla · apariencia", en: "Template · appearance" }, ready: true },
  {
    href: "/dev/ui/templates/conversations",
    title: { es: "Plantilla · conversaciones", en: "Template · conversations" },
    ready: true,
  },
  { href: "/dev/ui/templates/transcript", title: { es: "Plantilla · transcripción", en: "Template · transcript" }, ready: true },
  { href: "/dev/ui/templates/knowledge", title: { es: "Plantilla · conocimiento", en: "Template · knowledge" }, ready: true },
  { href: "/dev/ui/templates/document", title: { es: "Plantilla · documento", en: "Template · document" }, ready: true },
  { href: "/dev/ui/templates/catalogue", title: { es: "Plantilla · catálogo", en: "Template · catalogue" }, ready: true },
  { href: "/dev/ui/templates/catalogue-import", title: { es: "Plantilla · importar catálogo", en: "Template · catalogue import" }, ready: true },
  { href: "/dev/ui/templates/contacts", title: { es: "Plantilla · contactos", en: "Template · contacts" }, ready: true },
  { href: "/dev/ui/templates/contact", title: { es: "Plantilla · contacto", en: "Template · contact" }, ready: true },
  { href: "/dev/ui/templates/lead-form", title: { es: "Plantilla · formulario y webhook", en: "Template · form and webhook" }, ready: true },
  { href: "/dev/ui/templates/tools", title: { es: "Plantilla · agente y herramientas", en: "Template · agent and tools" }, ready: true },
  { href: "/dev/ui/templates/webhook", title: { es: "Plantilla · editor de webhook", en: "Template · webhook editor" }, ready: true },
  { href: "/dev/ui/templates/mcp-server", title: { es: "Plantilla · servidor MCP", en: "Template · MCP server" }, ready: true },
  { href: "/dev/ui/templates/privacy", title: { es: "Plantilla · privacidad", en: "Template · privacy" }, ready: true },
  { href: "/dev/ui/templates/activity", title: { es: "Plantilla · actividad", en: "Template · activity" }, ready: true },
  { href: "/dev/ui/templates/alert", title: { es: "Plantilla · alerta", en: "Template · alert" }, ready: true },
  { href: "/dev/ui/templates/home", title: { es: "Plantilla · inicio del cliente", en: "Template · client home" }, ready: true },
  { href: "/dev/ui/templates/unanswered", title: { es: "Plantilla · sin respuesta", en: "Template · unanswered" }, ready: true },
  { href: "/dev/ui/templates/settings", title: { es: "Plantilla · ajustes", en: "Template · settings" }, ready: true },
];
