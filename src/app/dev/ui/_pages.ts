// Gallery pages, rendered as the index on /dev/ui. Templates are added by a
// later writer: flip `ready` when the page exists.
export type GalleryPage = { href: string; title: { es: string; en: string }; ready: boolean };

export const galleryPages: GalleryPage[] = [
  { href: "/dev/ui", title: { es: "Componentes y estados", en: "Components and states" }, ready: true },
  { href: "/dev/ui/shell", title: { es: "Shell de la aplicación", en: "Application shell" }, ready: true },
  { href: "/dev/ui/templates/login", title: { es: "Plantilla · acceso", en: "Template · sign in" }, ready: false },
  { href: "/dev/ui/templates/password", title: { es: "Plantilla · contraseña", en: "Template · password" }, ready: false },
  { href: "/dev/ui/templates/clients", title: { es: "Plantilla · clientes", en: "Template · clients" }, ready: false },
  { href: "/dev/ui/templates/client", title: { es: "Plantilla · cliente", en: "Template · client" }, ready: false },
  { href: "/dev/ui/templates/bots", title: { es: "Plantilla · bots", en: "Template · bots" }, ready: false },
  { href: "/dev/ui/templates/bot", title: { es: "Plantilla · bot", en: "Template · bot" }, ready: false },
  { href: "/dev/ui/templates/appearance", title: { es: "Plantilla · apariencia", en: "Template · appearance" }, ready: false },
  {
    href: "/dev/ui/templates/conversations",
    title: { es: "Plantilla · conversaciones", en: "Template · conversations" },
    ready: false,
  },
  { href: "/dev/ui/templates/transcript", title: { es: "Plantilla · transcripción", en: "Template · transcript" }, ready: false },
];
